import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { TeammateId, WorkItem, WorkItemId } from '../types.js';
import { detectOutOfScope, findOutOfScopePath, parseScope } from './conflictDetectors.js';
import { conflictTypeDef } from './conflictTypes.js';

const t = (s: string) => s as TeammateId;
const w = (s: string) => s as WorkItemId;
function it1(id: string, area: string, extra: Partial<WorkItem> = {}): WorkItem {
  return {
    id: w(id), title: `Item ${id}`, description: '', status: 'in_progress', assigneeId: t('ana'),
    dependencies: [], keywords: [], codebaseArea: area, lastModifiedAt: new Date(),
    lastModifiedBy: t('ana'), resourceKey: `${area}/f.ts`, ...extra,
  };
}
const snap = (...items: WorkItem[]) => new Map(items.map((i) => [i.id, i]));
const scope = ['src/payments', 'src/auth'];

describe('parseScope', () => {
  it('splits, trims and drops empty entries', () => {
    expect(parseScope(' src/a/, ./src/b ,, .')).toEqual(['src/a', 'src/b']);
    expect(parseScope(undefined)).toEqual([]);
  });
});

describe('detectOutOfScope', () => {
  it('flags an area outside the scope', () => {
    const found = detectOutOfScope(snap(it1('1', 'src/ledger')), new Map(), 1000, new Date(), scope);
    expect(found).toHaveLength(1);
    expect(found[0]!.type).toBe('scope');
  });
  it('does not flag areas inside the scope, including sub-folders, but not look-alike prefixes', () => {
    expect(detectOutOfScope(snap(it1('1', 'src/payments'), it1('2', 'src/auth/session')), new Map(), 1000, new Date(), scope)).toEqual([]);
    expect(detectOutOfScope(snap(it1('3', 'src/payments-old')), new Map(), 1000, new Date(), scope)).toHaveLength(1);
  });
  it('flags a changed file outside the scope even when the area is inside', () => {
    const item = it1('1', 'src/payments', { changedFiles: [{ filename: 'infra/deploy.yml', ranges: [] }] });
    expect(findOutOfScopePath(item, scope)).toBe('infra/deploy.yml');
    expect(detectOutOfScope(snap(item), new Map(), 1000, new Date(), scope)).toHaveLength(1);
  });
  it('does nothing without a scope, for closed items, or missing data', () => {
    expect(detectOutOfScope(snap(it1('1', 'src/ledger')), new Map(), 1000, new Date(), [])).toEqual([]);
    expect(detectOutOfScope(snap(it1('1', 'src/ledger', { status: 'closed' })), new Map(), 1000, new Date(), scope)).toEqual([]);
    expect(detectOutOfScope(snap(it1('1', '')), new Map(), 1000, new Date(), scope)).toEqual([]);
  });
  it('does not report a conflict that is already registered', () => {
    const s = snap(it1('1', 'src/ledger'));
    const first = detectOutOfScope(s, new Map(), 1000, new Date(), scope);
    expect(detectOutOfScope(s, new Map(first.map((c) => [c.id, c])), 1000, new Date(), scope)).toEqual([]);
  });
  it('explains itself and proposes a Resolve action', () => {
    const item = it1('7', 'src/ledger');
    const c = detectOutOfScope(snap(item), new Map(), 1000, new Date(), scope)[0]!;
    const ctx = { name: (id: string) => id.toUpperCase(), item: (id: string) => (id === '7' ? item : undefined) };
    const def = conflictTypeDef('scope');
    expect(def.proposeAction(c).startsWith('Resolve')).toBe(true);
    expect(def.finding({ ...c, affectedWorkItems: [w('9')] }, ctx)).toContain('outside the project scope');
    expect(def.headline(c, ctx)).toBeTruthy();
  });
});

describe('detectOutOfScope properties', () => {
  const seg = fc.constantFrom('a', 'b', 'c', 'd');
  const path = fc.array(seg, { minLength: 1, maxLength: 3 }).map((p) => p.join('/'));
  it('flags exactly when the area is outside every scope path, whatever the order', () => {
    fc.assert(
      fc.property(fc.array(path, { minLength: 1, maxLength: 3 }), fc.array(path, { minLength: 1, maxLength: 5 }), (sc, areas) => {
        const items = areas.map((a, i) => it1(String(i), a));
        const expected = items.filter((i) => !sc.some((s) => i.codebaseArea === s || i.codebaseArea.startsWith(`${s}/`))).map((i) => i.id).sort();
        const run = (list: WorkItem[]) =>
          detectOutOfScope(snap(...list), new Map(), 1000, new Date(), sc).flatMap((c) => c.affectedWorkItems).sort();
        expect(run(items)).toEqual(expected);
        expect(run([...items].reverse())).toEqual(expected);
      }),
    );
  });
});
