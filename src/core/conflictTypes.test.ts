import { describe, expect, it } from 'vitest';
import type { Conflict, TeammateId, WorkItem, WorkItemId } from '../types.js';
import { CONFLICT_TYPE_LIST, CONFLICT_TYPES, conflictTypeDef, describeConflictTypes } from './conflictTypes.js';
import { createConflictEngine } from './conflictEngine.js';

const t = (s: string) => s as TeammateId;
const w = (s: string) => s as WorkItemId;
function item(id: string, by: string, resourceKey: string, extra: Partial<WorkItem> = {}): WorkItem {
  return {
    id: w(id),
    title: `Item ${id}`,
    description: '',
    status: 'in_progress',
    assigneeId: t(by),
    dependencies: [],
    keywords: [],
    codebaseArea: 'src/x',
    lastModifiedAt: new Date(),
    lastModifiedBy: t(by),
    resourceKey,
    ...extra,
  };
}

describe('conflict type registry', () => {
  it('has one definition per type, with a matching id', () => {
    for (const [id, def] of Object.entries(CONFLICT_TYPES)) expect(def.id).toBe(id);
    expect(CONFLICT_TYPE_LIST.map((d) => d.id).sort()).toEqual(Object.keys(CONFLICT_TYPES).sort());
  });

  it('describes every type without functions, so it can be sent as JSON', () => {
    const info = describeConflictTypes();
    expect(info).toHaveLength(CONFLICT_TYPE_LIST.length);
    for (const i of info) {
      expect(Object.values(i).every((v) => typeof v === 'string')).toBe(true);
      expect(i.summary.length).toBeGreaterThan(0);
    }
  });

  it('engine output uses only registered types', () => {
    const snapshot = new Map<WorkItemId, WorkItem>([
      [w('1'), item('1', 'ana', 'a.ts')],
      [w('2'), item('2', 'ben', 'a.ts')],
    ]);
    const found = createConflictEngine(60_000).evaluate(snapshot, new Map());
    expect(found.length).toBeGreaterThan(0);
    for (const c of found) expect(CONFLICT_TYPES[c.type]).toBeDefined();
  });

  it('explains a resource conflict with the file and both people', () => {
    const a = item('1', 'ana', 'src/auth/session.ts');
    const b = item('2', 'ben', 'src/auth/session.ts');
    const items = new Map([[a.id, a], [b.id, b]]);
    const ctx = { name: (id: string) => id.toUpperCase(), item: (id: string) => items.get(id as WorkItemId) };
    const c = { type: 'resource', affectedWorkItems: [a.id, b.id] } as unknown as Conflict;
    const def = conflictTypeDef('resource');
    expect(def.headline(c, ctx)).toBe('Both editing src/auth/session.ts');
    expect(def.finding(c, ctx)).toContain('ANA');
    expect(def.finding(c, ctx)).toContain('BEN');
    expect(def.proposeAction(c)).toContain('[1, 2]');
  });
});
