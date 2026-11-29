import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { LineRange, TeammateId, WorkItem, WorkItemId } from '../types.js';
import { detectLineOverlaps, findLineOverlap } from './conflictDetectors.js';
import { createConflictEngine } from './conflictEngine.js';
import { parsePatchRanges } from '../shell/githubConnector.js';

const t = (s: string) => s as TeammateId;
const w = (s: string) => s as WorkItemId;
function pr(id: string, by: string, ranges: LineRange[], file = 'src/a.ts', status: WorkItem['status'] = 'in_progress'): WorkItem {
  return {
    id: w(id),
    title: `PR ${id}`,
    description: '',
    status,
    assigneeId: t(by),
    dependencies: [],
    keywords: [],
    codebaseArea: 'src',
    lastModifiedAt: new Date(),
    lastModifiedBy: t(by),
    resourceKey: file,
    changedFiles: [{ filename: file, ranges }],
  };
}
const snap = (...items: WorkItem[]) => new Map(items.map((i) => [i.id, i]));

describe('parsePatchRanges', () => {
  it('reads the base-side range of each hunk', () => {
    const patch = '@@ -10,5 +10,7 @@ fn\n a\n@@ -40,3 +42,0 @@\n-x\n';
    expect(parsePatchRanges(patch)).toEqual([[10, 14], [40, 42]]);
  });
  it('treats a hunk without a length as one line, and a pure insertion as one line', () => {
    expect(parsePatchRanges('@@ -7 +7,2 @@\n')).toEqual([[7, 7]]);
    expect(parsePatchRanges('@@ -20,0 +21,4 @@\n')).toEqual([[20, 20]]);
  });
  it('returns nothing for a missing patch', () => {
    expect(parsePatchRanges(undefined)).toEqual([]);
    expect(parsePatchRanges('')).toEqual([]);
  });
});

describe('detectLineOverlaps', () => {
  it('flags different people editing overlapping lines of one file', () => {
    const found = detectLineOverlaps(snap(pr('1', 'ana', [[10, 20]]), pr('2', 'ben', [[18, 30]])), new Map(), 1000);
    expect(found).toHaveLength(1);
    expect(found[0]!.type).toBe('overlap');
    expect(found[0]!.severity).not.toBe('low');
  });
  it('does not flag the same file with different lines', () => {
    expect(detectLineOverlaps(snap(pr('1', 'ana', [[10, 20]]), pr('2', 'ben', [[21, 30]])), new Map(), 1000)).toEqual([]);
  });
  it('does not flag different files, one person, closed items or items without ranges', () => {
    expect(detectLineOverlaps(snap(pr('1', 'ana', [[1, 9]], 'a.ts'), pr('2', 'ben', [[1, 9]], 'b.ts')), new Map(), 1000)).toEqual([]);
    expect(detectLineOverlaps(snap(pr('1', 'ana', [[1, 9]]), pr('2', 'ana', [[1, 9]])), new Map(), 1000)).toEqual([]);
    expect(detectLineOverlaps(snap(pr('1', 'ana', [[1, 9]]), pr('2', 'ben', [[1, 9]], 'src/a.ts', 'closed')), new Map(), 1000)).toEqual([]);
    expect(detectLineOverlaps(snap(pr('1', 'ana', []), pr('2', 'ben', [[1, 9]])), new Map(), 1000)).toEqual([]);
  });
  it('does not report a conflict that is already registered', () => {
    const s = snap(pr('1', 'ana', [[1, 9]]), pr('2', 'ben', [[5, 6]]));
    const first = detectLineOverlaps(s, new Map(), 1000);
    expect(detectLineOverlaps(s, new Map(first.map((c) => [c.id, c])), 1000)).toEqual([]);
  });
  it('is part of the engine', () => {
    const found = createConflictEngine(1000).evaluate(snap(pr('1', 'ana', [[1, 9]]), pr('2', 'ben', [[5, 6]])), new Map());
    expect(found.some((c) => c.type === 'overlap')).toBe(true);
  });
});

describe('findLineOverlap properties', () => {
  const range = fc.tuple(fc.integer({ min: 1, max: 200 }), fc.integer({ min: 0, max: 40 })).map(([s, l]): LineRange => [s, s + l]);
  it('is symmetric about which item is first', () => {
    fc.assert(
      fc.property(fc.array(range, { maxLength: 4 }), fc.array(range, { maxLength: 4 }), (ra, rb) => {
        const a = pr('1', 'ana', ra);
        const b = pr('2', 'ben', rb);
        expect(findLineOverlap(a, b) !== undefined).toBe(findLineOverlap(b, a) !== undefined);
      }),
    );
  });
  it('reports an overlap exactly when some pair of ranges intersects', () => {
    fc.assert(
      fc.property(fc.array(range, { maxLength: 4 }), fc.array(range, { maxLength: 4 }), (ra, rb) => {
        const expected = ra.some((x) => rb.some((y) => x[0] <= y[1] && y[0] <= x[1]));
        expect(findLineOverlap(pr('1', 'ana', ra), pr('2', 'ben', rb)) !== undefined).toBe(expected);
      }),
    );
  });
});
