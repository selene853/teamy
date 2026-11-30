/**
 * GitHubConnector: a WorkspaceConnector backed by the GitHub REST API.
 *
 * Read-only. Issues and pull requests in one repository become Work_Items:
 *
 *   status        closed -> closed; "blocked" label -> blocked;
 *                 pull request or in-progress label -> in_progress; else open
 *   assignee      first assignee, else the author
 *   dependencies  "depends on #12", "blocked by #12", "requires #12" in the body
 *   keywords      labels plus significant words from the title
 *   area          an "area:..." label, else the top two folders of the PR's
 *                 largest changed file, else the repository name
 *   resourceKey   the PR's most-changed file, else "<repo>#<number>"
 *   figmaRefs     Figma file and frame links found in the body
 *
 * The issues API does not say who last edited an item, so lastModifiedBy is
 * the assignee. There are no webhooks here: changes arrive through polling.
 */
import type { ChangedFile, LineRange, TeammateId, WorkItem, WorkItemId } from '../types.js';
import { parseFigmaRefs } from './figmaConnector.js';
import type { WorkspaceConnector } from './workspaceSync.js';

export interface GitHubConnectorOptions {
  owner: string;
  repo: string;
  /** Personal access token. Optional for public repositories (lower rate limit). */
  token?: string;
  /** Injectable for tests. Defaults to the global fetch. */
  fetchImpl?: typeof fetch;
  apiUrl?: string;
  /** Pages of 100 issues to read per state. Default 5 with a token, 1 without. */
  maxPages?: number;
  /** Closed items are only read if updated within this many days. Default 30. */
  closedWithinDays?: number;
  /** Read changed files for open pull requests to find shared files. Default: true with a token, false without. */
  includePullRequestFiles?: boolean;
  /** Cap on pull requests whose files are read per poll. Default 30. */
  maxPullRequestFiles?: number;
  now?: () => Date;
}

interface GhLabel {
  name?: string;
}
interface GhUser {
  login?: string;
}
interface GhIssue {
  number: number;
  title: string;
  body?: string | null;
  state: 'open' | 'closed';
  labels?: (GhLabel | string)[];
  assignee?: GhUser | null;
  assignees?: GhUser[] | null;
  user?: GhUser | null;
  updated_at: string;
  pull_request?: unknown;
}
interface GhFile {
  filename: string;
  changes?: number;
  status?: string;
  patch?: string;
}

/**
 * Reads the lines a diff edits, in the base version of the file, from the
 * `@@ -a,b +c,d @@` hunk headers of a GitHub `patch`. A pure insertion (b = 0)
 * counts as the single line it is inserted after. Only line numbers are kept.
 */
export function parsePatchRanges(patch: string | undefined): LineRange[] {
  if (!patch) return [];
  const out: LineRange[] = [];
  for (const m of patch.matchAll(/^@@ -(\d+)(?:,(\d+))? \+\d+(?:,\d+)? @@/gm)) {
    const start = Number(m[1]);
    const len = m[2] === undefined ? 1 : Number(m[2]);
    out.push([start, start + Math.max(len, 1) - 1]);
  }
  return out;
}
export class GitHubError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = 'GitHubError';
  }
}

export const REPO_PATTERN = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/;

export function parseRepo(input: string): { owner: string; repo: string } | undefined {
  const m = REPO_PATTERN.exec(input.trim());
  return m ? { owner: m[1]!, repo: m[2]! } : undefined;
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'into', 'this', 'that', 'add', 'fix', 'update', 'use', 'make', 'when', 'not', 'are', 'was',
]);

function labelNames(issue: GhIssue): string[] {
  return (issue.labels ?? [])
    .map((l) => (typeof l === 'string' ? l : (l.name ?? '')))
    .map((l) => l.trim().toLowerCase())
    .filter(Boolean);
}

function dependenciesOf(issue: GhIssue): WorkItemId[] {
  const out = new Set<string>();
  for (const m of (issue.body ?? '').matchAll(/\b(?:depends on|blocked by|requires)\s+#(\d+)/gi)) {
    if (Number(m[1]) !== issue.number) out.add(m[1]!);
  }
  return [...out] as WorkItemId[];
}

function statusOf(issue: GhIssue, labels: string[]): WorkItem['status'] {
  if (issue.state === 'closed') return 'closed';
  if (labels.some((l) => /^(status[:/ -]*)?blocked\b/.test(l))) return 'blocked';
  if (issue.pull_request || labels.some((l) => /(in[ -]progress|wip)/.test(l))) return 'in_progress';
  return 'open';
}

function keywordsOf(issue: GhIssue, labels: string[]): string[] {
  const words = (issue.title.toLowerCase().match(/[a-z0-9][a-z0-9.-]{2,}/g) ?? []).filter((w) => !STOP_WORDS.has(w));
  return [...new Set([...labels, ...words])].slice(0, 14);
}

function areaFromLabels(labels: string[]): string | undefined {
  for (const l of labels) {
    const m = /^area[:/ -]+(.+)$/.exec(l);
    if (m) return m[1]!.trim().replace(/\s+/g, '-');
  }
  return undefined;
}

function areaFromFile(path: string): string {
  const dirs = path.split('/').slice(0, -1).slice(0, 2);
  return dirs.length ? dirs.join('/') : 'root';
}

export function createGitHubConnector(opts: GitHubConnectorOptions): WorkspaceConnector {
  const { owner, repo, token } = opts;
  const doFetch = opts.fetchImpl ?? fetch;
  const api = (opts.apiUrl ?? 'https://api.github.com').replace(/\/$/, '');
  // Unauthenticated calls are limited to 60 an hour, so stay cheap without a token.
  const maxPages = opts.maxPages ?? (token ? 5 : 1);
  const closedDays = opts.closedWithinDays ?? 30;
  const withFiles = opts.includePullRequestFiles ?? !!token;
  const maxFiles = opts.maxPullRequestFiles ?? 30;
  const now = opts.now ?? (() => new Date());

  async function get(url: string): Promise<{ json: unknown; next: string | undefined }> {
    let res: Response;
    try {
      res = await doFetch(url, {
        headers: {
          accept: 'application/vnd.github+json',
          'x-github-api-version': '2022-11-28',
          'user-agent': 'teamy-agent',
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
      });
    } catch {
      throw new GitHubError('Could not reach GitHub. Check the network connection.');
    }
    if (!res.ok) {
      if (res.status === 401) throw new GitHubError('GitHub rejected the token (401). It may be expired or mistyped.', 401);
      if (res.status === 404) {
        throw new GitHubError(`Repository ${owner}/${repo} was not found, or the token cannot see it (404).`, 404);
      }
      if ((res.status === 403 || res.status === 429) && res.headers.get('x-ratelimit-remaining') === '0') {
        const reset = Number(res.headers.get('x-ratelimit-reset'));
        const when = Number.isFinite(reset) && reset > 0 ? ` Resets at ${new Date(reset * 1000).toISOString()}.` : '';
        throw new GitHubError(`GitHub rate limit reached.${when} A token raises the limit.`, res.status);
      }
      throw new GitHubError(`GitHub request failed (${res.status}).`, res.status);
    }
    const link = res.headers.get('link') ?? '';
    const next = /<([^>]+)>;\s*rel="next"/.exec(link)?.[1];
    return { json: await res.json(), next };
  }

  async function listIssues(state: 'open' | 'closed'): Promise<GhIssue[]> {
    const params = new URLSearchParams({ state, per_page: '100', sort: 'updated', direction: 'desc' });
    if (state === 'closed') {
      params.set('since', new Date(now().getTime() - closedDays * 86_400_000).toISOString());
    }
    let url: string | undefined = `${api}/repos/${owner}/${repo}/issues?${params}`;
    const out: GhIssue[] = [];
    for (let page = 0; url && page < maxPages; page++) {
      const { json, next } = await get(url);
      if (!Array.isArray(json)) throw new GitHubError('GitHub returned an unexpected response.');
      out.push(...(json as GhIssue[]));
      url = next;
    }
    return out;
  }

  /** One request per pull request gives both the largest file and the changed line ranges. */
  async function pullRequestFiles(number: number): Promise<{ largest: string; changed: ChangedFile[] } | undefined> {
    const { json } = await get(`${api}/repos/${owner}/${repo}/pulls/${number}/files?per_page=100`);
    if (!Array.isArray(json) || json.length === 0) return undefined;
    const files = json as GhFile[];
    const largest = files.reduce((a, b) => ((b.changes ?? 0) > (a.changes ?? 0) ? b : a)).filename;
    // Added files have no base lines to overlap with, so they carry no ranges.
    const changed = files.map((f): ChangedFile => ({
      filename: f.filename,
      ranges: f.status === 'added' ? [] : parsePatchRanges(f.patch),
    }));
    return { largest, changed };
  }

  return {
    // GitHub is polled; there is no push channel.
    subscribe: () => () => undefined,

    async fetchAll(): Promise<WorkItem[]> {
      const issues = [...(await listIssues('open')), ...(await listIssues('closed'))];
      const files = new Map<number, { largest: string; changed: ChangedFile[] }>();
      if (withFiles) {
        const prs = issues.filter((i) => i.pull_request && i.state === 'open').slice(0, maxFiles);
        // Sequential on purpose: stays well inside GitHub's secondary rate limits.
        for (const pr of prs) {
          const f = await pullRequestFiles(pr.number);
          if (f) files.set(pr.number, f);
        }
      }
      return issues.map((issue): WorkItem => {
        const labels = labelNames(issue);
        const login = (issue.assignees?.[0]?.login ?? issue.assignee?.login ?? issue.user?.login ?? 'unknown').toLowerCase();
        const found = files.get(issue.number);
        const file = found?.largest;
        const figmaRefs = parseFigmaRefs(issue.body);
        return {
          id: String(issue.number) as WorkItemId,
          title: issue.title,
          description: (issue.body ?? '').slice(0, 1000),
          status: statusOf(issue, labels),
          assigneeId: login as TeammateId,
          dependencies: dependenciesOf(issue),
          keywords: keywordsOf(issue, labels),
          codebaseArea: areaFromLabels(labels) ?? (file ? areaFromFile(file) : repo.toLowerCase()),
          lastModifiedAt: new Date(issue.updated_at),
          lastModifiedBy: login as TeammateId,
          resourceKey: file ?? `${repo}#${issue.number}`,
          ...(found ? { changedFiles: found.changed } : {}),
          ...(figmaRefs.length > 0 ? { figmaRefs } : {}),
        };
      });
    },
  };
}
