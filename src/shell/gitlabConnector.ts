/**
 * GitLabConnector: a WorkspaceConnector backed by the GitLab REST API (v4).
 *
 * Read-only. Issues and merge requests in one project become Work_Items:
 *
 *   id            issue "12", merge request "!12" (GitLab numbers them separately)
 *   status        closed or merged -> closed; "blocked" label -> blocked;
 *                 merge request or in-progress/doing/wip label -> in_progress; else open
 *   assignee      first assignee, else the author (username)
 *   dependencies  "depends on #12", "blocked by !7", "requires #12" in the description
 *   keywords      labels plus significant words from the title
 *   area          an "area::..." (scoped) or "area:..." label, else the top two
 *                 folders of the merge request's largest changed file, else the project path
 *   resourceKey   the merge request's largest changed file, else "<project>#12" or "<project>!12"
 *   changedFiles  with a token, the line ranges of each open merge request's diff
 *                 (line numbers only, never the code)
 *   figmaRefs     Figma file and frame links found in the description
 *
 * GitLab's list endpoints do not say who last edited an item, so lastModifiedBy
 * is the assignee. There are no webhooks here: changes arrive through polling.
 * Endpoints: GET /projects/:id/issues, /projects/:id/merge_requests,
 * /projects/:id/merge_requests/:iid/diffs. Auth: PRIVATE-TOKEN header.
 */
import type { ChangedFile, TeammateId, WorkItem, WorkItemId } from '../types.js';
import { parseFigmaRefs } from './figmaConnector.js';
import { parsePatchRanges } from './githubConnector.js';
import type { WorkspaceConnector } from './workspaceSync.js';

export const GITLAB_DEFAULT_URL = 'https://gitlab.com';

export class GitLabError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = 'GitLabError';
  }
}

const SEGMENT = /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/;

/**
 * Pure: reads a project path such as "group/sub/project" from the short form or
 * from a project URL on `baseUrl` (default gitlab.com), for example
 * https://gitlab.com/group/project/-/issues. URLs on any other host are
 * rejected, so a user cannot point the server at an arbitrary host.
 */
export function parseGitLabSource(input: string, baseUrl: string = GITLAB_DEFAULT_URL): { path: string } | undefined {
  let raw = input.trim();
  if (!raw) return undefined;
  if (/^[a-z]+:\/\//i.test(raw)) {
    let url: URL;
    let base: URL;
    try {
      url = new URL(raw);
      base = new URL(baseUrl);
    } catch {
      return undefined;
    }
    if (url.protocol !== 'https:' || url.host.toLowerCase() !== base.host.toLowerCase()) return undefined;
    raw = url.pathname;
  }
  const path = raw.split('/-/')[0]!.replace(/\.git$/i, '').replace(/^\/+|\/+$/g, '');
  const segments = path.split('/');
  if (segments.length < 2 || !segments.every((s) => SEGMENT.test(s))) return undefined;
  return { path };
}

export interface GitLabConnectorOptions {
  /** Project path, for example "group/sub/project". */
  path: string;
  /** Personal, project or group access token with read_api. Optional for public projects. */
  token?: string;
  /** Injectable for tests. Defaults to the global fetch. */
  fetchImpl?: typeof fetch;
  /** The GitLab instance, for example https://gitlab.example.com. Default https://gitlab.com. */
  apiUrl?: string;
  /** Pages of 100 items to read per list. Default 5 with a token, 1 without. */
  maxPages?: number;
  /** Closed items are only read if updated within this many days. Default 30. */
  closedWithinDays?: number;
  /** Read diffs of open merge requests. Default: true with a token, false without. */
  includeMergeRequestFiles?: boolean;
  /** Cap on merge requests whose diffs are read per poll. Default 30. */
  maxMergeRequestFiles?: number;
  now?: () => Date;
}

interface GlUser {
  username?: string;
}
interface GlItem {
  iid: number;
  title: string;
  description?: string | null;
  state: 'opened' | 'closed' | 'merged' | 'locked';
  labels?: string[];
  assignee?: GlUser | null;
  assignees?: GlUser[] | null;
  author?: GlUser | null;
  updated_at: string;
  draft?: boolean;
}
interface GlDiff {
  new_path: string;
  diff?: string;
  new_file?: boolean;
  too_large?: boolean;
  collapsed?: boolean;
}

const STOP_WORDS = new Set(['the', 'and', 'for', 'with', 'from', 'into', 'add', 'fix', 'update', 'use', 'when', 'not', 'draft', 'wip']);

function idOf(kind: 'issue' | 'mr', iid: number): WorkItemId {
  return (kind === 'mr' ? `!${iid}` : String(iid)) as WorkItemId;
}

function dependenciesOf(item: GlItem, self: WorkItemId): WorkItemId[] {
  const out = new Set<string>();
  for (const m of (item.description ?? '').matchAll(/\b(?:depends on|blocked by|requires)\s+([#!])(\d+)/gi)) {
    const id = m[1] === '!' ? `!${m[2]}` : m[2]!;
    if (id !== self) out.add(id);
  }
  return [...out] as WorkItemId[];
}

function statusOf(item: GlItem, kind: 'issue' | 'mr', labels: string[]): WorkItem['status'] {
  if (item.state === 'closed' || item.state === 'merged') return 'closed';
  if (labels.some((l) => /^(status[:/ -]*)?blocked\b/.test(l))) return 'blocked';
  if (kind === 'mr' || labels.some((l) => /(in[ -]progress|doing|wip)/.test(l))) return 'in_progress';
  return 'open';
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

export function createGitLabConnector(opts: GitLabConnectorOptions): WorkspaceConnector {
  const { path, token } = opts;
  const doFetch = opts.fetchImpl ?? fetch;
  const base = (opts.apiUrl ?? GITLAB_DEFAULT_URL).replace(/\/$/, '');
  const project = `${base}/api/v4/projects/${encodeURIComponent(path)}`;
  const maxPages = opts.maxPages ?? (token ? 5 : 1);
  const closedDays = opts.closedWithinDays ?? 30;
  const withFiles = opts.includeMergeRequestFiles ?? !!token;
  const maxFiles = opts.maxMergeRequestFiles ?? 30;
  const now = opts.now ?? (() => new Date());

  async function get(url: string): Promise<{ json: unknown; next: string | undefined }> {
    let res: Response;
    try {
      res = await doFetch(url, {
        headers: { accept: 'application/json', 'user-agent': 'teamy-agent', ...(token ? { 'private-token': token } : {}) },
      });
    } catch {
      throw new GitLabError('Could not reach GitLab. Check the network connection.');
    }
    if (!res.ok) {
      if (res.status === 401) throw new GitLabError('GitLab rejected the token (401). It may be expired or mistyped.', 401);
      if (res.status === 403) throw new GitLabError('GitLab refused access (403). The token may be missing the read_api scope.', 403);
      if (res.status === 404) throw new GitLabError(`Project ${path} was not found, or the token cannot see it (404).`, 404);
      if (res.status === 429) {
        const reset = Number(res.headers.get('ratelimit-reset'));
        const when = Number.isFinite(reset) && reset > 0 ? ` Resets at ${new Date(reset * 1000).toISOString()}.` : '';
        throw new GitLabError(`GitLab rate limit reached.${when} A token raises the limit.`, 429);
      }
      throw new GitLabError(`GitLab request failed (${res.status}).`, res.status);
    }
    const nextPage = res.headers.get('x-next-page');
    const link = /<([^>]+)>;\s*rel="next"/.exec(res.headers.get('link') ?? '')?.[1];
    let next: string | undefined;
    if (nextPage) {
      const u = new URL(url);
      u.searchParams.set('page', nextPage);
      next = u.toString();
    } else if (link && link.startsWith(base)) {
      next = link;
    }
    return { json: await res.json(), next };
  }

  async function list(kind: 'issues' | 'merge_requests', state: 'opened' | 'closed'): Promise<GlItem[]> {
    const params = new URLSearchParams({ state, per_page: '100', order_by: 'updated_at', sort: 'desc' });
    if (state === 'closed') params.set('updated_after', new Date(now().getTime() - closedDays * 86_400_000).toISOString());
    // A closed merge request may be "closed" or "merged"; read both.
    const states = kind === 'merge_requests' && state === 'closed' ? ['closed', 'merged'] : [state];
    const out: GlItem[] = [];
    for (const s of states) {
      params.set('state', s);
      let url: string | undefined = `${project}/${kind}?${params}`;
      for (let page = 0; url && page < maxPages; page++) {
        const { json, next } = await get(url);
        if (!Array.isArray(json)) throw new GitLabError('GitLab returned an unexpected response.');
        out.push(...(json as GlItem[]));
        url = next;
      }
    }
    return out;
  }

  /** One request per merge request gives both the largest file and the changed line ranges. */
  async function mergeRequestFiles(iid: number): Promise<{ largest: string; changed: ChangedFile[] } | undefined> {
    const { json } = await get(`${project}/merge_requests/${iid}/diffs?per_page=100`);
    if (!Array.isArray(json) || json.length === 0) return undefined;
    const diffs = json as GlDiff[];
    const largest = diffs.reduce((a, b) => ((b.diff?.length ?? 0) > (a.diff?.length ?? 0) ? b : a)).new_path;
    // New files have no base lines to overlap with; too-large diffs fall back to the shared-file check.
    const changed = diffs.map((d): ChangedFile => ({
      filename: d.new_path,
      ranges: d.new_file || d.too_large || d.collapsed ? [] : parsePatchRanges(d.diff),
    }));
    return { largest, changed };
  }

  return {
    // GitLab is polled; there is no push channel.
    subscribe: () => () => undefined,
    async fetchAll(): Promise<WorkItem[]> {
      const issues = [...(await list('issues', 'opened')), ...(await list('issues', 'closed'))];
      const mrs = [...(await list('merge_requests', 'opened')), ...(await list('merge_requests', 'closed'))];
      const files = new Map<number, { largest: string; changed: ChangedFile[] }>();
      if (withFiles) {
        // Sequential on purpose: the diffs endpoint has its own rate limit.
        for (const mr of mrs.filter((m) => m.state === 'opened').slice(0, maxFiles)) {
          const f = await mergeRequestFiles(mr.iid);
          if (f) files.set(mr.iid, f);
        }
      }
      const toItem = (item: GlItem, kind: 'issue' | 'mr'): WorkItem => {
        const id = idOf(kind, item.iid);
        const labels = (item.labels ?? []).map((l) => l.trim().toLowerCase()).filter(Boolean);
        const login = (item.assignees?.[0]?.username ?? item.assignee?.username ?? item.author?.username ?? 'unknown').toLowerCase();
        const found = kind === 'mr' ? files.get(item.iid) : undefined;
        const file = found?.largest;
        const words = (item.title.toLowerCase().match(/[a-z0-9][a-z0-9.-]{2,}/g) ?? []).filter((w) => !STOP_WORDS.has(w));
        const figmaRefs = parseFigmaRefs(item.description);
        return {
          id,
          title: item.title,
          description: (item.description ?? '').slice(0, 1000),
          status: statusOf(item, kind, labels),
          assigneeId: login as TeammateId,
          dependencies: dependenciesOf(item, id),
          keywords: [...new Set([...labels, ...words])].slice(0, 14),
          codebaseArea: areaFromLabels(labels) ?? (file ? areaFromFile(file) : path.toLowerCase()),
          lastModifiedAt: new Date(item.updated_at),
          lastModifiedBy: login as TeammateId,
          resourceKey: file ?? `${path}${kind === 'mr' ? '!' : '#'}${item.iid}`,
          ...(found ? { changedFiles: found.changed } : {}),
          ...(figmaRefs.length > 0 ? { figmaRefs } : {}),
        };
      };
      return [...issues.map((i) => toItem(i, 'issue')), ...mrs.map((m) => toItem(m, 'mr'))];
    },
  };
}
