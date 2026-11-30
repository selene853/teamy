import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { FigmaRef, TeammateId, WorkItem, WorkItemId } from '../types.js';
import { detectDesignClashes, findSharedDesign } from './conflictDetectors.js';
import { createConflictEngine } from './conflictEngine.js';
import { conflictTypeDef } from './conflictTypes.js';

const t = (s: string) => s as TeammateId;
const w = (s: string) => s as WorkItemId;
function it1(id: string, by: string, refs?: FigmaRef[], status: WorkItem['status'] = 'open'): WorkItem {
  return {
    id: w(id), title: `Item ${id}`, description: '', status, assigneeId: t(by), dependencies: [], keywords: [],
    codebaseArea: `area-${id}`, lastModifiedAt: new Date(), lastModifiedBy: t(by), resourceKey: `res-${id}`,
    ...(refs ? { figmaRefs: refs } : {}),
  };
}
const snap = (...items: WorkItem[]) => new Map(items.map((i) => [i.id, i]));
const run = (s: Map<WorkItemId, WorkItem>, existing = new Map()) => detectDesignClashes(s, existing, 1000, new Date());

describe('detectDesignClashes', () => {
  it('flags two people linking to the same frame, or one to the whole file', () => {
    expect(run(snap(it1('1', 'ana', [{ fileKey: 'F', nodeId: '1:2' }]), it1('2', 'ben', [{ fileKey: 'F', nodeId: '1:2' }])))).toHaveLength(1);
    expect(run(snap(it1('1', 'ana', [{ fileKey: 'F' }]), it1('2', 'ben', [{ fileKey: 'F', nodeId: '1:2' }])))).toHaveLength(1);
    expect(run(snap(it1('1', 'ana', [{ fileKey: 'F' }]), it1('2', 'ben', [{ fileKey: 'F' }])))[0]!.type).toBe('design');
  });
  it('does not flag different files, different frames, one person, closed items or missing links', () => {
    expect(run(snap(it1('1', 'ana', [{ fileKey: 'F' }]), it1('2', 'ben', [{ fileKey: 'G' }])))).toEqual([]);
    expect(run(snap(it1('1', 'ana', [{ fileKey: 'F', nodeId: '1:2' }]), it1('2', 'ben', [{ fileKey: 'F', nodeId: '3:4' }])))).toEqual([]);
    expect(run(snap(it1('1', 'ana', [{ fileKey: 'F' }]), it1('2', 'ana', [{ fileKey: 'F' }])))).toEqual([]);
    expect(run(snap(it1('1', 'ana', [{ fileKey: 'F' }]), it1('2', 'ben', [{ fileKey: 'F' }], 'closed')))).toEqual([]);
    expect(run(snap(it1('1', 'ana'), it1('2', 'ben')))).toEqual([]);
  });
  it('does not report a conflict that is already registered', () => {
    const s = snap(it1('1', 'ana', [{ fileKey: 'F' }]), it1('2', 'ben', [{ fileKey: 'F' }]));
    const first = run(s);
    expect(run(s, new Map(first.map((c) => [c.id, c])))).toEqual([]);
  });
  it('is part of the engine and explains itself with the people and the file', () => {
    const a = it1('1', 'ana', [{ fileKey: 'F', nodeId: '1:2', fileName: 'Checkout' }]);
    const b = it1('2', 'ben', [{ fileKey: 'F', nodeId: '1:2' }]);
    const found = createConflictEngine(1000).evaluate(snap(a, b), new Map());
    const c = found.find((x) => x.type === 'design')!;
    expect(c).toBeDefined();
    const items = snap(a, b);
    const ctx = { name: (id: string) => id.toUpperCase(), item: (id: string) => items.get(id as WorkItemId) };
    const def = conflictTypeDef('design');
    expect(def.origin).toBe('custom');
    expect(def.finding(c, ctx)).toMatch(/ANA.*BEN.*Checkout.*1:2/);
    expect(def.proposeAction(c).startsWith('Resolve')).toBe(true);
    expect(def.headline({ ...c, affectedWorkItems: [w('9')] }, ctx)).toBeTruthy();
  });
});

describe('findSharedDesign properties', () => {
  const ref = fc.record({ fileKey: fc.constantFrom('A', 'B'), nodeId: fc.option(fc.constantFrom('1:1', '2:2'), { nil: undefined }) })
    .map((r): FigmaRef => ({ fileKey: r.fileKey, ...(r.nodeId ? { nodeId: r.nodeId } : {}) }));
  const clash = (x: FigmaRef, y: FigmaRef) => x.fileKey === y.fileKey && (!x.nodeId || !y.nodeId || x.nodeId === y.nodeId);
  it('finds a shared design exactly when some pair of links clashes, in either order', () => {
    fc.assert(
      fc.property(fc.array(ref, { maxLength: 4 }), fc.array(ref, { maxLength: 4 }), (ra, rb) => {
        const expected = ra.some((x) => rb.some((y) => clash(x, y)));
        const a = it1('1', 'ana', ra);
        const b = it1('2', 'ben', rb);
        expect(findSharedDesign(a, b) !== undefined).toBe(expected);
        expect(findSharedDesign(b, a) !== undefined).toBe(expected);
      }),
    );
  });
});
