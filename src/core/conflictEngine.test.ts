/**
 * Unit tests for ConflictEngine.
 *
 * Tests concrete workspace snapshots for each detector sub-function and
 * boundary inputs for scoreSeverity.
 *
 * Requirements: 3.1, 3.2, 3.3, 3.4
 */

import { describe, it, expect } from 'vitest';
import type {
  WorkItem,
  WorkItemId,
  TeammateId,
  ConflictId,
  Conflict,
  ConflictRegistry,
} from '../types.js';
import {
  scoreSeverity,
  detectConcurrentEdits,
  detectDecisionConflicts,
  detectDependencyConflicts,
  createConflictEngine,
} from './conflictEngine.js';

// ---------------------------------------------------------------------------
// Test helpers
// ---------------------------------------------------------------------------

const ESCALATION_MS = 48 * 3_600_000;
const NOW = new Date('2024-06-01T12:00:00Z');

function id(s: string): WorkItemId {
  return s as WorkItemId;
}
function tm(s: string): TeammateId {
  return s as TeammateId;
}

/** Build a minimal valid WorkItem; callers override specific fields. */
function item(
  overrides: Omit<Partial<WorkItem>, 'id' | 'assigneeId' | 'lastModifiedBy'> & {
    id: string;
    assigneeId: string;
    lastModifiedBy: string;
  },
): WorkItem {
  return {
    title: 'Test',
    description: '',
    status: 'open',
    dependencies: [],
    keywords: [],
    codebaseArea: 'src/core',
    lastModifiedAt: NOW,
    resourceKey: overrides.id,
    ...overrides,
    id: id(overrides.id),
    assigneeId: tm(overrides.assigneeId),
    lastModifiedBy: tm(overrides.lastModifiedBy),
  };
}

function emptyRegistry(): ConflictRegistry {
  return new Map<ConflictId, Conflict>() as ConflictRegistry;
}

function snapshot(items: WorkItem[]): ReadonlyMap<WorkItemId, WorkItem> {
  return new Map(items.map((i) => [i.id, i]));
}

// ---------------------------------------------------------------------------
// scoreSeverity
// ---------------------------------------------------------------------------

describe('scoreSeverity', () => {
  it('returns low for a single teammate and no critical items', () => {
    const items = [item({ id: 'wi-1', assigneeId: 'tm-1', lastModifiedBy: 'tm-1', status: 'open' })];
    expect(scoreSeverity([tm('tm-1')], items)).toBe('low');
  });

  it('returns medium for 2 teammates', () => {
    const items = [
      item({ id: 'wi-1', assigneeId: 'tm-1', lastModifiedBy: 'tm-1' }),
      item({ id: 'wi-2', assigneeId: 'tm-2', lastModifiedBy: 'tm-2' }),
    ];
    expect(scoreSeverity([tm('tm-1'), tm('tm-2')], items)).toBe('medium');
  });

  it('returns medium for 1 teammate but a critical (in_progress) item', () => {
    const items = [item({ id: 'wi-1', assigneeId: 'tm-1', lastModifiedBy: 'tm-1', status: 'in_progress' })];
    expect(scoreSeverity([tm('tm-1')], items)).toBe('medium');
  });

  it('returns high for 3+ teammates', () => {
    const items = [
      item({ id: 'wi-1', assigneeId: 'tm-1', lastModifiedBy: 'tm-1' }),
      item({ id: 'wi-2', assigneeId: 'tm-2', lastModifiedBy: 'tm-2' }),
      item({ id: 'wi-3', assigneeId: 'tm-3', lastModifiedBy: 'tm-3' }),
    ];
    expect(scoreSeverity([tm('tm-1'), tm('tm-2'), tm('tm-3')], items)).toBe('high');
  });

  it('returns high for critical + blocked delivery', () => {
    const items = [
      item({ id: 'wi-1', assigneeId: 'tm-1', lastModifiedBy: 'tm-1', status: 'in_progress' }),
      item({ id: 'wi-2', assigneeId: 'tm-2', lastModifiedBy: 'tm-2', status: 'blocked' }),
    ];
    expect(scoreSeverity([tm('tm-1'), tm('tm-2')], items)).toBe('high');
  });

  it('severity is monotonically non-decreasing: more teammates never lowers severity', () => {
    const openItem = item({ id: 'wi-x', assigneeId: 'tm-1', lastModifiedBy: 'tm-1', status: 'open' });
    const sev1 = scoreSeverity([tm('tm-1')], [openItem]);
    const sev2 = scoreSeverity([tm('tm-1'), tm('tm-2')], [openItem]);
    const sev3 = scoreSeverity([tm('tm-1'), tm('tm-2'), tm('tm-3')], [openItem]);

    const rank = { low: 0, medium: 1, high: 2 } as const;
    expect(rank[sev2]).toBeGreaterThanOrEqual(rank[sev1]);
    expect(rank[sev3]).toBeGreaterThanOrEqual(rank[sev2]);
  });
});

// ---------------------------------------------------------------------------
// detectConcurrentEdits (resource conflicts)
// ---------------------------------------------------------------------------

describe('detectConcurrentEdits', () => {
  it('detects a resource conflict when two items share a resourceKey with different modifiers', () => {
    const items = [
      item({ id: 'wi-1', assigneeId: 'tm-1', lastModifiedBy: 'tm-1', resourceKey: 'src/api/routes.ts' }),
      item({ id: 'wi-2', assigneeId: 'tm-2', lastModifiedBy: 'tm-2', resourceKey: 'src/api/routes.ts' }),
    ];
    const conflicts = detectConcurrentEdits(snapshot(items), emptyRegistry(), ESCALATION_MS, NOW);

    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]!.type).toBe('resource');
    expect(conflicts[0]!.status).toBe('open');
    expect(conflicts[0]!.affectedWorkItems).toContain(id('wi-1'));
    expect(conflicts[0]!.affectedWorkItems).toContain(id('wi-2'));
  });

  it('does not detect a conflict when items share a resourceKey but the same modifier', () => {
    const items = [
      item({ id: 'wi-1', assigneeId: 'tm-1', lastModifiedBy: 'tm-1', resourceKey: 'src/api/routes.ts' }),
      item({ id: 'wi-2', assigneeId: 'tm-1', lastModifiedBy: 'tm-1', resourceKey: 'src/api/routes.ts' }),
    ];
    const conflicts = detectConcurrentEdits(snapshot(items), emptyRegistry(), ESCALATION_MS, NOW);

    expect(conflicts).toHaveLength(0);
  });

  it('does not re-detect a conflict already in the existing registry', () => {
    const wi1 = item({ id: 'wi-1', assigneeId: 'tm-1', lastModifiedBy: 'tm-1', resourceKey: 'shared/key' });
    const wi2 = item({ id: 'wi-2', assigneeId: 'tm-2', lastModifiedBy: 'tm-2', resourceKey: 'shared/key' });

    // Build an existing registry that contains this conflict
    const existingConflict: Conflict = {
      id: 'cf-existing' as ConflictId,
      type: 'resource',
      severity: 'medium',
      status: 'open',
      affectedWorkItems: [id('wi-1'), id('wi-2')],
      affectedTeammates: [tm('tm-1'), tm('tm-2')],
      detectedAt: NOW,
      escalationDeadline: new Date(NOW.getTime() + ESCALATION_MS),
    };
    const existing = new Map([[existingConflict.id, existingConflict]]) as ConflictRegistry;

    const conflicts = detectConcurrentEdits(snapshot([wi1, wi2]), existing, ESCALATION_MS, NOW);
    expect(conflicts).toHaveLength(0);
  });

  it('ignores closed items', () => {
    const items = [
      item({ id: 'wi-1', assigneeId: 'tm-1', lastModifiedBy: 'tm-1', resourceKey: 'shared', status: 'closed' }),
      item({ id: 'wi-2', assigneeId: 'tm-2', lastModifiedBy: 'tm-2', resourceKey: 'shared' }),
    ];
    const conflicts = detectConcurrentEdits(snapshot(items), emptyRegistry(), ESCALATION_MS, NOW);
    expect(conflicts).toHaveLength(0);
  });

  it('detects multiple resource conflicts when three items share the same resourceKey', () => {
    const items = [
      item({ id: 'wi-1', assigneeId: 'tm-1', lastModifiedBy: 'tm-1', resourceKey: 'shared' }),
      item({ id: 'wi-2', assigneeId: 'tm-2', lastModifiedBy: 'tm-2', resourceKey: 'shared' }),
      item({ id: 'wi-3', assigneeId: 'tm-3', lastModifiedBy: 'tm-3', resourceKey: 'shared' }),
    ];
    const conflicts = detectConcurrentEdits(snapshot(items), emptyRegistry(), ESCALATION_MS, NOW);
    // Pairs: (1,2), (1,3), (2,3) = 3 conflicts
    expect(conflicts).toHaveLength(3);
    expect(conflicts.every((c) => c.type === 'resource')).toBe(true);
  });

  it('sets escalationDeadline to detectedAt + escalationThresholdMs', () => {
    const items = [
      item({ id: 'wi-1', assigneeId: 'tm-1', lastModifiedBy: 'tm-1', resourceKey: 'x' }),
      item({ id: 'wi-2', assigneeId: 'tm-2', lastModifiedBy: 'tm-2', resourceKey: 'x' }),
    ];
    const [conflict] = detectConcurrentEdits(snapshot(items), emptyRegistry(), ESCALATION_MS, NOW);
    expect(conflict!.escalationDeadline.getTime()).toBe(NOW.getTime() + ESCALATION_MS);
  });
});

// ---------------------------------------------------------------------------
// detectDecisionConflicts (decision conflicts)
// ---------------------------------------------------------------------------

describe('detectDecisionConflicts', () => {
  it('detects a decision conflict for items in the same area with different api versions', () => {
    const items = [
      item({ id: 'wi-1', assigneeId: 'tm-1', lastModifiedBy: 'tm-1', codebaseArea: 'src/api', keywords: ['api-v2'] }),
      item({ id: 'wi-2', assigneeId: 'tm-2', lastModifiedBy: 'tm-2', codebaseArea: 'src/api', keywords: ['api-v3'] }),
    ];
    const conflicts = detectDecisionConflicts(snapshot(items), emptyRegistry(), ESCALATION_MS, NOW);

    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]!.type).toBe('decision');
    expect(conflicts[0]!.affectedWorkItems).toContain(id('wi-1'));
    expect(conflicts[0]!.affectedWorkItems).toContain(id('wi-2'));
  });

  it('detects a decision conflict for items with different schema versions', () => {
    const items = [
      item({ id: 'wi-1', assigneeId: 'tm-1', lastModifiedBy: 'tm-1', codebaseArea: 'src/db', keywords: ['schema-v1'] }),
      item({ id: 'wi-2', assigneeId: 'tm-2', lastModifiedBy: 'tm-2', codebaseArea: 'src/db', keywords: ['schema-v2'] }),
    ];
    const conflicts = detectDecisionConflicts(snapshot(items), emptyRegistry(), ESCALATION_MS, NOW);

    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]!.type).toBe('decision');
  });

  it('does not detect a conflict when items agree on the api version', () => {
    const items = [
      item({ id: 'wi-1', assigneeId: 'tm-1', lastModifiedBy: 'tm-1', codebaseArea: 'src/api', keywords: ['api-v2'] }),
      item({ id: 'wi-2', assigneeId: 'tm-2', lastModifiedBy: 'tm-2', codebaseArea: 'src/api', keywords: ['api-v2'] }),
    ];
    const conflicts = detectDecisionConflicts(snapshot(items), emptyRegistry(), ESCALATION_MS, NOW);

    expect(conflicts).toHaveLength(0);
  });

  it('does not detect a conflict when items are in different codebase areas', () => {
    const items = [
      item({ id: 'wi-1', assigneeId: 'tm-1', lastModifiedBy: 'tm-1', codebaseArea: 'src/api', keywords: ['api-v2'] }),
      item({ id: 'wi-2', assigneeId: 'tm-2', lastModifiedBy: 'tm-2', codebaseArea: 'src/worker', keywords: ['api-v3'] }),
    ];
    const conflicts = detectDecisionConflicts(snapshot(items), emptyRegistry(), ESCALATION_MS, NOW);

    expect(conflicts).toHaveLength(0);
  });

  it('does not detect a conflict for items with no versioned keywords', () => {
    const items = [
      item({ id: 'wi-1', assigneeId: 'tm-1', lastModifiedBy: 'tm-1', codebaseArea: 'src/api', keywords: ['auth', 'jwt'] }),
      item({ id: 'wi-2', assigneeId: 'tm-2', lastModifiedBy: 'tm-2', codebaseArea: 'src/api', keywords: ['oauth'] }),
    ];
    const conflicts = detectDecisionConflicts(snapshot(items), emptyRegistry(), ESCALATION_MS, NOW);

    expect(conflicts).toHaveLength(0);
  });

  it('does not re-detect a conflict already present in the registry', () => {
    const wi1 = item({ id: 'wi-1', assigneeId: 'tm-1', lastModifiedBy: 'tm-1', codebaseArea: 'src/api', keywords: ['api-v2'] });
    const wi2 = item({ id: 'wi-2', assigneeId: 'tm-2', lastModifiedBy: 'tm-2', codebaseArea: 'src/api', keywords: ['api-v3'] });

    const existingConflict: Conflict = {
      id: 'cf-dec-existing' as ConflictId,
      type: 'decision',
      severity: 'medium',
      status: 'open',
      affectedWorkItems: [id('wi-1'), id('wi-2')],
      affectedTeammates: [tm('tm-1'), tm('tm-2')],
      detectedAt: NOW,
      escalationDeadline: new Date(NOW.getTime() + ESCALATION_MS),
    };
    const existing = new Map([[existingConflict.id, existingConflict]]) as ConflictRegistry;

    const conflicts = detectDecisionConflicts(snapshot([wi1, wi2]), existing, ESCALATION_MS, NOW);
    expect(conflicts).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// detectDependencyConflicts (dependency conflicts)
// ---------------------------------------------------------------------------

describe('detectDependencyConflicts', () => {
  it('detects a dependency conflict when a depended-upon item is closed', () => {
    const dep = item({ id: 'dep-1', assigneeId: 'tm-2', lastModifiedBy: 'tm-2', status: 'closed' });
    const depender = item({ id: 'wi-1', assigneeId: 'tm-1', lastModifiedBy: 'tm-1', dependencies: [id('dep-1')] });

    const conflicts = detectDependencyConflicts(snapshot([dep, depender]), emptyRegistry(), ESCALATION_MS, NOW);

    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]!.type).toBe('dependency');
    expect(conflicts[0]!.affectedWorkItems).toContain(id('wi-1'));
    expect(conflicts[0]!.affectedWorkItems).toContain(id('dep-1'));
  });

  it('detects a dependency conflict when a depended-upon item is blocked', () => {
    const dep = item({ id: 'dep-1', assigneeId: 'tm-2', lastModifiedBy: 'tm-2', status: 'blocked' });
    const depender = item({ id: 'wi-1', assigneeId: 'tm-1', lastModifiedBy: 'tm-1', dependencies: [id('dep-1')] });

    const conflicts = detectDependencyConflicts(snapshot([dep, depender]), emptyRegistry(), ESCALATION_MS, NOW);

    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]!.type).toBe('dependency');
  });

  it('detects a dependency conflict when the dep was reassigned without notifying the depender', () => {
    // dep was reassigned to tm-3 and last modified by tm-3; depender is tm-1
    const dep = item({ id: 'dep-1', assigneeId: 'tm-3', lastModifiedBy: 'tm-3', status: 'in_progress' });
    const depender = item({ id: 'wi-1', assigneeId: 'tm-1', lastModifiedBy: 'tm-1', dependencies: [id('dep-1')] });

    const conflicts = detectDependencyConflicts(snapshot([dep, depender]), emptyRegistry(), ESCALATION_MS, NOW);

    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]!.type).toBe('dependency');
  });

  it('does not flag a dependency when the depender owns the dep item too', () => {
    const dep = item({ id: 'dep-1', assigneeId: 'tm-1', lastModifiedBy: 'tm-1', status: 'open' });
    const depender = item({ id: 'wi-1', assigneeId: 'tm-1', lastModifiedBy: 'tm-1', dependencies: [id('dep-1')] });

    const conflicts = detectDependencyConflicts(snapshot([dep, depender]), emptyRegistry(), ESCALATION_MS, NOW);

    expect(conflicts).toHaveLength(0);
  });

  it('does not flag a dependency not present in the snapshot', () => {
    const depender = item({ id: 'wi-1', assigneeId: 'tm-1', lastModifiedBy: 'tm-1', dependencies: [id('missing-dep')] });

    const conflicts = detectDependencyConflicts(snapshot([depender]), emptyRegistry(), ESCALATION_MS, NOW);

    expect(conflicts).toHaveLength(0);
  });

  it('does not re-detect a conflict already in the registry', () => {
    const dep = item({ id: 'dep-1', assigneeId: 'tm-2', lastModifiedBy: 'tm-2', status: 'closed' });
    const depender = item({ id: 'wi-1', assigneeId: 'tm-1', lastModifiedBy: 'tm-1', dependencies: [id('dep-1')] });

    const existingConflict: Conflict = {
      id: 'cf-dep-existing' as ConflictId,
      type: 'dependency',
      severity: 'medium',
      status: 'open',
      affectedWorkItems: [id('wi-1'), id('dep-1')],
      affectedTeammates: [tm('tm-1'), tm('tm-2')],
      detectedAt: NOW,
      escalationDeadline: new Date(NOW.getTime() + ESCALATION_MS),
    };
    const existing = new Map([[existingConflict.id, existingConflict]]) as ConflictRegistry;

    const conflicts = detectDependencyConflicts(snapshot([dep, depender]), existing, ESCALATION_MS, NOW);
    expect(conflicts).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// ConflictEngine.evaluate — composition
// ---------------------------------------------------------------------------

describe('createConflictEngine', () => {
  it('returns new conflicts of all three types when present in a single snapshot', () => {
    const engine = createConflictEngine(ESCALATION_MS);

    // Resource conflict: wi-r1 and wi-r2 share resourceKey
    const r1 = item({ id: 'wi-r1', assigneeId: 'tm-1', lastModifiedBy: 'tm-1', resourceKey: 'shared.ts' });
    const r2 = item({ id: 'wi-r2', assigneeId: 'tm-2', lastModifiedBy: 'tm-2', resourceKey: 'shared.ts' });

    // Decision conflict: wi-d1 and wi-d2 share area but different api versions
    const d1 = item({ id: 'wi-d1', assigneeId: 'tm-3', lastModifiedBy: 'tm-3', codebaseArea: 'src/svc', keywords: ['api-v1'] });
    const d2 = item({ id: 'wi-d2', assigneeId: 'tm-4', lastModifiedBy: 'tm-4', codebaseArea: 'src/svc', keywords: ['api-v2'] });

    // Dependency conflict: wi-dep depends on wi-dep-src which is closed
    const depSrc = item({ id: 'wi-dep-src', assigneeId: 'tm-5', lastModifiedBy: 'tm-5', status: 'closed' });
    const depender = item({ id: 'wi-dep', assigneeId: 'tm-6', lastModifiedBy: 'tm-6', dependencies: [id('wi-dep-src')] });

    const conflicts = engine.evaluate(
      snapshot([r1, r2, d1, d2, depSrc, depender]),
      emptyRegistry(),
    );

    const types = conflicts.map((c) => c.type);
    expect(types).toContain('resource');
    expect(types).toContain('decision');
    expect(types).toContain('dependency');
  });

  it('returns an empty array when no conflicts exist', () => {
    const engine = createConflictEngine(ESCALATION_MS);
    const items = [
      item({ id: 'wi-1', assigneeId: 'tm-1', lastModifiedBy: 'tm-1', resourceKey: 'a' }),
      item({ id: 'wi-2', assigneeId: 'tm-2', lastModifiedBy: 'tm-2', resourceKey: 'b' }),
    ];
    const conflicts = engine.evaluate(snapshot(items), emptyRegistry());
    expect(conflicts).toHaveLength(0);
  });

  it('filters out already-known conflicts', () => {
    const engine = createConflictEngine(ESCALATION_MS);

    const r1 = item({ id: 'wi-r1', assigneeId: 'tm-1', lastModifiedBy: 'tm-1', resourceKey: 'shared.ts' });
    const r2 = item({ id: 'wi-r2', assigneeId: 'tm-2', lastModifiedBy: 'tm-2', resourceKey: 'shared.ts' });

    const existingConflict: Conflict = {
      id: 'cf-r-existing' as ConflictId,
      type: 'resource',
      severity: 'medium',
      status: 'open',
      affectedWorkItems: [id('wi-r1'), id('wi-r2')],
      affectedTeammates: [tm('tm-1'), tm('tm-2')],
      detectedAt: NOW,
      escalationDeadline: new Date(NOW.getTime() + ESCALATION_MS),
    };
    const existing = new Map([[existingConflict.id, existingConflict]]) as ConflictRegistry;

    const conflicts = engine.evaluate(snapshot([r1, r2]), existing);
    expect(conflicts).toHaveLength(0);
  });
});
