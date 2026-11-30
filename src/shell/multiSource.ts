/**
 * MultiSource: reads several WorkspaceConnectors at once and merges their items
 * into one workspace.
 *
 * With one source the items pass through unchanged, so single-source behaviour
 * is exactly what each connector produces. With two or more, every item is
 * namespaced by its source tag so ids and resources from different platforms
 * can never collide:
 *
 *   id, dependencies   "<tag>:<id>"            e.g. "gh:12", "gl:!12"
 *   resourceKey        "<tag>:<resourceKey>"   two repos with the same file path are not one resource
 *   source             "<tag>"                 line overlaps are only compared within one source
 *
 * Assignee handles, areas, changed file names and Figma links are left as they
 * are, so the same handle on two platforms is one teammate, PROJECT_SCOPE still
 * matches paths, and a GitHub issue linking a Figma frame can clash with a
 * Figma comment on that frame.
 *
 * A source that fails keeps its last good items and reports its error; the
 * poll only fails when every source fails.
 */
import type { WorkItem, WorkItemId } from '../types.js';
import type { WorkspaceConnector } from './workspaceSync.js';

export interface NamedSource {
  /** Short stable tag used in ids, for example "gh", "fg", "gl". */
  tag: string;
  /** Platform name shown in errors, for example "GitHub". */
  name: string;
  connector: WorkspaceConnector;
}

export interface SourceStatus {
  tag: string;
  ok: boolean;
  /** Plain-language error from the last failed poll. Never contains a token. */
  error?: string;
  lastSyncAt?: Date;
}

/** Pure: namespaces one source's items. */
export function namespaceItems(tag: string, items: WorkItem[]): WorkItem[] {
  const ns = (id: string) => `${tag}:${id}` as WorkItemId;
  return items.map((i) => ({
    ...i,
    id: ns(i.id),
    dependencies: i.dependencies.map(ns),
    resourceKey: `${tag}:${i.resourceKey}`,
    source: tag,
  }));
}

export interface MultiConnector extends WorkspaceConnector {
  status(): SourceStatus[];
}

export function createMultiConnector(sources: NamedSource[], now: () => Date = () => new Date()): MultiConnector {
  const tags = new Set(sources.map((s) => s.tag));
  if (tags.size !== sources.length) throw new Error('Each source needs a unique tag.');
  const multi = sources.length > 1;
  const last = new Map<string, WorkItem[]>();
  const statuses = new Map<string, SourceStatus>(sources.map((s) => [s.tag, { tag: s.tag, ok: true }]));

  return {
    subscribe(handler) {
      const offs = sources.map((s) =>
        s.connector.subscribe((e) => {
          if (!multi) return handler(e);
          if (e.type === 'deleted') return handler({ type: 'deleted', id: `${s.tag}:${e.id}` as WorkItemId });
          return handler({ type: e.type, item: namespaceItems(s.tag, [e.item])[0]! });
        }),
      );
      return () => offs.forEach((off) => off());
    },
    async fetchAll() {
      const results = await Promise.allSettled(sources.map((s) => s.connector.fetchAll()));
      let failures = 0;
      results.forEach((r, i) => {
        const s = sources[i]!;
        if (r.status === 'fulfilled') {
          last.set(s.tag, multi ? namespaceItems(s.tag, r.value) : r.value);
          statuses.set(s.tag, { tag: s.tag, ok: true, lastSyncAt: now() });
        } else {
          failures++;
          const msg = r.reason instanceof Error ? r.reason.message : `Could not read ${s.name}.`;
          const prev = statuses.get(s.tag);
          statuses.set(s.tag, { tag: s.tag, ok: false, error: msg, ...(prev?.lastSyncAt ? { lastSyncAt: prev.lastSyncAt } : {}) });
        }
      });
      if (failures === sources.length && sources.length > 0) {
        const first = results.find((r): r is PromiseRejectedResult => r.status === 'rejected')!;
        throw first.reason instanceof Error ? first.reason : new Error('Could not read any source.');
      }
      return sources.flatMap((s) => last.get(s.tag) ?? []);
    },
    status: () => sources.map((s) => statuses.get(s.tag)!),
  };
}
