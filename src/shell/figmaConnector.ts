/**
 * FigmaConnector: a WorkspaceConnector backed by the Figma REST API.
 *
 * Read-only. Files in one Figma team or project become Work_Items, one per
 * person who changed a file recently:
 *
 *   id            "<fileKey>/<handle>"
 *   title         "<handle>'s changes to <file name>"
 *   status        in_progress (only recently edited files are read)
 *   assignee      the person who saved the versions (their Figma handle)
 *   area          "figma/<project name>"
 *   resourceKey   "figma:<fileKey>", so two people in one file is a resource conflict
 *   figmaRefs     the frames that person left open comments on, so two people on
 *                 one frame is a design clash. Only the frame ids are kept.
 *   keywords      significant words from the file name
 *
 * Version labels, comment text and design content are never read into Teamy.
 * Figma always needs a personal access token (scopes: file_content:read,
 * file_versions:read, file_comments:read, projects:read).
 *
 * parseFigmaRefs (pure) also finds Figma links in text, for other sources.
 */
import type { FigmaRef, TeammateId, WorkItem, WorkItemId } from '../types.js';
import type { WorkspaceConnector } from './workspaceSync.js';

const FIGMA_URL = /https?:\/\/(?:www\.)?figma\.com\/(?:file|design|proto|board)\/([A-Za-z0-9]{10,64})[^\s)>\]"']*/gi;

/** "1-2", "1%3A2" and "1:2" all mean the frame 1:2. */
function normalizeNodeId(raw: string | null): string | undefined {
  if (!raw) return undefined;
  const id = decodeURIComponent(raw).replace('-', ':').trim();
  return /^\d+:\d+$/.test(id) ? id : undefined;
}

/** Pure: the distinct Figma files (and frames) linked in a text. */
export function parseFigmaRefs(text: string | null | undefined): FigmaRef[] {
  const seen = new Set<string>();
  const out: FigmaRef[] = [];
  for (const m of (text ?? '').matchAll(FIGMA_URL)) {
    const fileKey = m[1]!;
    let nodeId: string | undefined;
    try {
      nodeId = normalizeNodeId(new URL(m[0]).searchParams.get('node-id'));
    } catch {
      nodeId = undefined;
    }
    const key = `${fileKey}|${nodeId ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ fileKey, ...(nodeId ? { nodeId } : {}) });
  }
  return out;
}

export class FigmaError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = 'FigmaError';
  }
}

/** Where to read files from. A team lists all its projects; a project lists its files. */
export type FigmaScope = { kind: 'team'; id: string } | { kind: 'project'; id: string };

/**
 * Pure: reads a Figma team or project from "team/123", "project/456", or a
 * figma.com URL such as https://www.figma.com/files/team/123/... or
 * https://www.figma.com/files/project/456/... Returns undefined otherwise.
 */
export function parseFigmaScope(input: string): FigmaScope | undefined {
  const m = /(?:^|\/)(team|project)s?\/(\d{1,30})(?:[/?#]|$)/i.exec(input.trim());
  if (!m) return undefined;
  return { kind: m[1]!.toLowerCase() as FigmaScope['kind'], id: m[2]! };
}

export interface FigmaConnectorOptions {
  scope: FigmaScope;
  /** Figma personal access token. Required. Held in memory only. */
  token: string;
  /** Injectable for tests. Defaults to the global fetch. */
  fetchImpl?: typeof fetch;
  apiUrl?: string;
  /** Only files changed within this many days are read. Default 30. */
  activeWithinDays?: number;
  /** Cap on files read per poll, newest first. Default 30. */
  maxFiles?: number;
  /** Read open comments to find the frames each person works on. Default true. */
  includeComments?: boolean;
  now?: () => Date;
}

interface FgUser {
  handle?: string;
  id?: string;
}
interface FgFile {
  key: string;
  name: string;
  last_modified: string;
}
interface FgVersion {
  created_at: string;
  user?: FgUser;
}
interface FgComment {
  user?: FgUser;
  resolved_at?: string | null;
  client_meta?: { node_id?: string } | null;
}

const STOP = new Set(['the', 'and', 'for', 'with', 'copy', 'draft', 'new', 'v1', 'v2', 'final']);

function handleOf(u: FgUser | undefined): string | undefined {
  const h = (u?.handle ?? u?.id ?? '').trim().toLowerCase();
  return h || undefined;
}

export function createFigmaConnector(opts: FigmaConnectorOptions): WorkspaceConnector {
  const doFetch = opts.fetchImpl ?? fetch;
  const api = (opts.apiUrl ?? 'https://api.figma.com').replace(/\/$/, '');
  const activeDays = opts.activeWithinDays ?? 30;
  const maxFiles = opts.maxFiles ?? 30;
  const withComments = opts.includeComments ?? true;
  const now = opts.now ?? (() => new Date());

  async function get<T>(path: string): Promise<T> {
    let res: Response;
    try {
      res = await doFetch(`${api}${path}`, { headers: { 'x-figma-token': opts.token, 'user-agent': 'teamy-agent' } });
    } catch {
      throw new FigmaError('Could not reach Figma. Check the network connection.');
    }
    if (!res.ok) {
      if (res.status === 401 || res.status === 403) {
        throw new FigmaError(`Figma rejected the token (${res.status}). It may be expired, mistyped, or missing a read scope.`, res.status);
      }
      if (res.status === 404) throw new FigmaError(`Figma ${opts.scope.kind} ${opts.scope.id} was not found, or the token cannot see it (404).`, 404);
      if (res.status === 429) throw new FigmaError('Figma rate limit reached. Try again in a minute.', 429);
      throw new FigmaError(`Figma request failed (${res.status}).`, res.status);
    }
    return (await res.json()) as T;
  }

  async function projects(): Promise<{ id: string; name: string }[]> {
    if (opts.scope.kind === 'project') {
      const r = await get<{ name?: string }>(`/v1/projects/${opts.scope.id}/files`);
      return [{ id: opts.scope.id, name: r.name ?? `project ${opts.scope.id}` }];
    }
    const r = await get<{ projects?: { id: string | number; name: string }[] }>(`/v1/teams/${opts.scope.id}/projects`);
    return (r.projects ?? []).map((p) => ({ id: String(p.id), name: p.name }));
  }

  return {
    subscribe: () => () => undefined,
    async fetchAll(): Promise<WorkItem[]> {
      const cutoff = now().getTime() - activeDays * 86_400_000;
      const files: (FgFile & { project: string })[] = [];
      for (const p of await projects()) {
        const r = await get<{ files?: FgFile[] }>(`/v1/projects/${p.id}/files`);
        for (const f of r.files ?? []) files.push({ ...f, project: p.name });
      }
      const recent = files
        .filter((f) => new Date(f.last_modified).getTime() >= cutoff)
        .sort((a, b) => b.last_modified.localeCompare(a.last_modified))
        .slice(0, maxFiles);

      const items: WorkItem[] = [];
      for (const f of recent) {
        const v = await get<{ versions?: FgVersion[] }>(`/v1/files/${encodeURIComponent(f.key)}/versions`);
        const lastBy = new Map<string, Date>();
        for (const ver of v.versions ?? []) {
          const h = handleOf(ver.user);
          const at = new Date(ver.created_at);
          if (!h || Number.isNaN(at.getTime()) || at.getTime() < cutoff) continue;
          if (!lastBy.has(h) || lastBy.get(h)! < at) lastBy.set(h, at);
        }
        if (lastBy.size === 0) continue;
        const frames = new Map<string, Set<string>>();
        if (withComments) {
          const c = await get<{ comments?: FgComment[] }>(`/v1/files/${encodeURIComponent(f.key)}/comments`);
          for (const cm of c.comments ?? []) {
            const h = handleOf(cm.user);
            const node = normalizeNodeId(cm.client_meta?.node_id ?? null);
            if (!h || !node || cm.resolved_at) continue;
            if (!frames.has(h)) frames.set(h, new Set());
            frames.get(h)!.add(node);
          }
        }
        const keywords = [...new Set(f.name.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !STOP.has(w)))];
        for (const [handle, at] of [...lastBy].sort(([a], [b]) => a.localeCompare(b))) {
          const nodes = [...(frames.get(handle) ?? [])].sort();
          const figmaRefs: FigmaRef[] = nodes.map((nodeId) => ({ fileKey: f.key, nodeId, fileName: f.name }));
          items.push({
            id: `${f.key}/${handle}` as WorkItemId,
            title: `${handle}'s changes to ${f.name}`,
            description: `Figma file "${f.name}" in ${f.project}.`,
            status: 'in_progress',
            assigneeId: handle as TeammateId,
            dependencies: [],
            keywords,
            codebaseArea: `figma/${f.project.toLowerCase().replace(/\s+/g, '-')}`,
            lastModifiedAt: at,
            lastModifiedBy: handle as TeammateId,
            resourceKey: `figma:${f.key}`,
            ...(figmaRefs.length > 0 ? { figmaRefs } : {}),
          });
        }
      }
      return items;
    },
  };
}
