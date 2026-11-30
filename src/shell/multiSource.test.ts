import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { TeammateId, WorkItem, WorkItemId } from '../types.js';
import { createConflictEngine } from '../core/conflictEngine.js';
import { createMultiConnector, namespaceItems, type NamedSource } from './multiSource.js';
import type { WorkspaceConnector } from './workspaceSync.js';

function it1(id: string, by: string, extra: Partial<WorkItem> = {}): WorkItem {
  return {
    id: id as WorkItemId, title: `Item ${id}`, description: '', status: 'in_progress', assigneeId: by as TeammateId,
    dependencies: [], keywords: [], codebaseArea: 'src/a', lastModifiedAt: new Date('2026-11-29T00:00:00Z'),
    lastModifiedBy: by as TeammateId, resourceKey: 'src/a/file.ts', ...extra,
  };
}
const fixed = (items: WorkItem[]): WorkspaceConnector => ({ subscribe: () => () => undefined, fetchAll: async () => items });
const failing = (msg: string): WorkspaceConnector => ({ subscribe: () => () => undefined, fetchAll: async () => { throw new Error(msg); } });
const src = (tag: string, connector: WorkspaceConnector): NamedSource => ({ tag, name: tag.toUpperCase(), connector });

describe('namespaceItems', () => {
  it('prefixes ids, dependencies and resources, and sets the source', () => {
    const [x] = namespaceItems('gh', [it1('12', 'ana', { dependencies: ['7' as WorkItemId] })]);
    expect(x!.id).toBe('gh:12');
    expect(x!.dependencies).toEqual(['gh:7']);
    expect(x!.resourceKey).toBe('gh:src/a/file.ts');
    expect(x!.source).toBe('gh');
    expect(x!.assigneeId).toBe('ana');
    expect(x!.codebaseArea).toBe('src/a');
  });
});

describe('multi connector', () => {
  it('passes one source through unchanged', async () => {
    const items = [it1('12', 'ana')];
    expect(await createMultiConnector([src('gh', fixed(items))]).fetchAll()).toEqual(items);
  });
  it('merges several sources without id clashes', async () => {
    const out = await createMultiConnector([src('gh', fixed([it1('12', 'ana')])), src('gl', fixed([it1('12', 'ben')]))]).fetchAll();
    expect(out.map((i) => i.id)).toEqual(['gh:12', 'gl:12']);
  });
  it('keeps the last good items of a failed source and reports its error', async () => {
    let fail = false;
    const flaky: WorkspaceConnector = { subscribe: () => () => undefined, fetchAll: async () => { if (fail) throw new Error('GitLab rate limit reached.'); return [it1('1', 'ben')]; } };
    const m = createMultiConnector([src('gh', fixed([it1('12', 'ana')])), src('gl', flaky)]);
    await m.fetchAll();
    fail = true;
    const out = await m.fetchAll();
    expect(out.map((i) => i.id)).toEqual(['gh:12', 'gl:1']);
    expect(m.status()).toEqual([
      expect.objectContaining({ tag: 'gh', ok: true }),
      expect.objectContaining({ tag: 'gl', ok: false, error: 'GitLab rate limit reached.' }),
    ]);
  });
  it('fails the poll only when every source fails', async () => {
    await expect(createMultiConnector([src('gh', failing('a')), src('gl', failing('b'))]).fetchAll()).rejects.toThrow('a');
  });
  it('rejects duplicate tags', () => {
    expect(() => createMultiConnector([src('gh', fixed([])), src('gh', fixed([]))])).toThrow();
  });
  it('namespaces subscribed events too', () => {
    const seen: string[] = [];
    let push: ((e: Parameters<Parameters<WorkspaceConnector['subscribe']>[0]>[0]) => void) | undefined;
    const live: WorkspaceConnector = { subscribe: (h) => { push = h; return () => undefined; }, fetchAll: async () => [] };
    createMultiConnector([src('gh', live), src('gl', fixed([]))]).subscribe((e) => seen.push(e.type === 'deleted' ? e.id : e.item.id));
    push!({ type: 'created', item: it1('5', 'ana') });
    push!({ type: 'deleted', id: '5' as WorkItemId });
    expect(seen).toEqual(['gh:5', 'gh:5']);
  });
});

describe('conflicts across sources', () => {
  const run = async (a: WorkItem[], b: WorkItem[]) => {
    const items = await createMultiConnector([src('gh', fixed(a)), src('gl', fixed(b))]).fetchAll();
    return createConflictEngine(1000).evaluate(new Map(items.map((i) => [i.id, i])), new Map());
  };
  it('does not treat the same file path in two sources as one file', async () => {
    const lines = { changedFiles: [{ filename: 'src/a/file.ts', ranges: [[1, 10]] as [number, number][] }] };
    const found = await run([it1('1', 'ana', lines)], [it1('1', 'ben', lines)]);
    expect(found.filter((c) => c.type === 'resource' || c.type === 'overlap')).toEqual([]);
  });
  it('still finds conflicts inside one source', async () => {
    const found = await run([it1('1', 'ana'), it1('2', 'ben')], []);
    expect(found.some((c) => c.type === 'resource')).toBe(true);
  });
  it('finds a design clash between a GitHub link and a Figma comment on the same frame', async () => {
    const ref = { figmaRefs: [{ fileKey: 'F', nodeId: '1:2' }] };
    const found = await run([it1('1', 'ana', ref)], [it1('k/ben', 'ben', ref)]);
    expect(found.filter((c) => c.type === 'design').map((c) => c.affectedWorkItems)).toEqual([['gh:1', 'gl:k/ben']]);
  });
  it('never produces duplicate ids, whatever the sources return', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(fc.constantFrom('1', '2', '!1', 'x/y'), { maxLength: 5 }), fc.array(fc.constantFrom('1', '2', '!1', 'x/y'), { maxLength: 5 }), async (a, b) => {
        const ua = [...new Set(a)].map((id) => it1(id, 'ana'));
        const ub = [...new Set(b)].map((id) => it1(id, 'ben'));
        const out = await createMultiConnector([src('gh', fixed(ua)), src('gl', fixed(ub))]).fetchAll();
        expect(new Set(out.map((i) => i.id)).size).toBe(out.length);
      }),
    );
  });
});
