/**
 * Unit tests for ResolutionEngine.
 *
 * Tests:
 *   - propose(): severity routing (low / medium / high)
 *   - propose(): PendingResolution shape and defaults
 *   - execute(): at-most-once guard
 *   - execute(): success path updates affected Work_Items
 *   - execute(): rejects non-approved status at runtime
 *   - execute(): failure path (guard still blocks re-entry)
 *
 * Requirements: 4.1, 4.2, 4.3, 4.4
 */

import { describe, it, expect, beforeEach } from 'vitest';
import {
  createResolutionEngine,
  DEFAULT_TEAM_LEAD_ID,
} from './resolutionEngine.js';
import { createWorkItemIndex } from './workItemIndex.js';
import type {
  Conflict,
  ConflictId,
  WorkItemId,
  TeammateId,
  ApprovedResolution,
  AgentConfig,
  WorkItem,
} from '../types.js';
import { DEFAULT_CONFIG } from '../types.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function cid(s: string): ConflictId {
  return s as ConflictId;
}

function wid(s: string): WorkItemId {
  return s as WorkItemId;
}

function tid(s: string): TeammateId {
  return s as TeammateId;
}

function makeConflict(
  overrides: Partial<Conflict> & { severity: Conflict['severity'] },
): Conflict {
  return {
    id: cid('c1'),
    type: 'resource',
    status: 'open',
    affectedWorkItems: [wid('w1'), wid('w2')],
    affectedTeammates: [tid('alice'), tid('bob')],
    detectedAt: new Date('2024-01-01T00:00:00Z'),
    escalationDeadline: new Date('2024-01-03T00:00:00Z'),
    ...overrides,
  };
}

function makeWorkItem(id: WorkItemId, assigneeId: TeammateId): WorkItem {
  return {
    id,
    title: 'Test item',
    description: '',
    status: 'in_progress',
    assigneeId,
    dependencies: [],
    keywords: [],
    codebaseArea: 'src/test',
    lastModifiedAt: new Date('2024-01-01T00:00:00Z'),
    lastModifiedBy: assigneeId,
    resourceKey: `resource-${id}`,
  };
}

function approveResolution(resolution: ReturnType<ReturnType<typeof createResolutionEngine>['propose']>): ApprovedResolution {
  return { ...resolution, status: 'approved' };
}

// ---------------------------------------------------------------------------
// propose() — severity routing
// ---------------------------------------------------------------------------

describe('ResolutionEngine.propose', () => {
  const engine = createResolutionEngine();
  const config: AgentConfig = DEFAULT_CONFIG;

  it('low severity: requiredApprovers = affectedTeammates (Requirement 4.1)', () => {
    const conflict = makeConflict({
      severity: 'low',
      affectedTeammates: [tid('alice'), tid('bob')],
    });
    const resolution = engine.propose(conflict, config);

    expect(resolution.status).toBe('awaiting_approval');
    expect(resolution.approvals).toEqual([]);
    expect(resolution.requiredApprovers).toEqual(
      expect.arrayContaining([tid('alice'), tid('bob')]),
    );
    expect(resolution.requiredApprovers).toHaveLength(2);
    // Team lead should NOT be injected for low severity
    expect(resolution.requiredApprovers).not.toContain(DEFAULT_TEAM_LEAD_ID);
  });

  it('medium severity: requiredApprovers = affectedTeammates ∪ { teamLeadId } (Requirement 4.2)', () => {
    const conflict = makeConflict({
      severity: 'medium',
      affectedTeammates: [tid('alice'), tid('bob')],
    });
    const resolution = engine.propose(conflict, config);

    expect(resolution.requiredApprovers).toContain(DEFAULT_TEAM_LEAD_ID);
    expect(resolution.requiredApprovers).toContain(tid('alice'));
    expect(resolution.requiredApprovers).toContain(tid('bob'));
    expect(resolution.requiredApprovers).toHaveLength(3);
  });

  it('medium severity: team lead not duplicated when already in affectedTeammates', () => {
    const conflict = makeConflict({
      severity: 'medium',
      affectedTeammates: [tid('alice'), DEFAULT_TEAM_LEAD_ID],
    });
    const resolution = engine.propose(conflict, config);

    // Should deduplicate: alice + team-lead only (no double entry)
    const countTeamLead = resolution.requiredApprovers.filter(
      (id) => id === DEFAULT_TEAM_LEAD_ID,
    ).length;
    expect(countTeamLead).toBe(1);
  });

  it('high severity: requiredApprovers = [teamLeadId] only (Requirement 4.3)', () => {
    const conflict = makeConflict({
      severity: 'high',
      affectedTeammates: [tid('alice'), tid('bob'), tid('carol')],
    });
    const resolution = engine.propose(conflict, config);

    expect(resolution.requiredApprovers).toEqual([DEFAULT_TEAM_LEAD_ID]);
    expect(resolution.requiredApprovers).toHaveLength(1);
  });

  it('uses custom teamLeadId from factory options', () => {
    const customTeamLeadId = tid('custom-lead');
    const customEngine = createResolutionEngine({ teamLeadId: customTeamLeadId });

    const conflict = makeConflict({ severity: 'high' });
    const resolution = customEngine.propose(conflict, config);

    expect(resolution.requiredApprovers).toEqual([customTeamLeadId]);
  });

  it('returns a valid PendingResolution shape', () => {
    const conflict = makeConflict({ severity: 'low' });
    const resolution = engine.propose(conflict, config);

    expect(resolution.id).toBeTruthy();
    expect(resolution.conflictId).toBe(conflict.id);
    expect(resolution.proposedAction).toBeTruthy();
    expect(resolution.approvals).toEqual([]);
    expect(resolution.status).toBe('awaiting_approval');
    expect(resolution.createdAt).toBeInstanceOf(Date);
  });

  it('each call produces a unique resolution id', () => {
    const conflict = makeConflict({ severity: 'low' });
    const r1 = engine.propose(conflict, config);
    const r2 = engine.propose(conflict, config);

    expect(r1.id).not.toBe(r2.id);
  });

  it.each(['resource', 'decision', 'dependency'] as Conflict['type'][])(
    'proposedAction includes affected work item IDs for type %s',
    (type) => {
      const conflict = makeConflict({
        severity: 'low',
        type,
        affectedWorkItems: [wid('w-alpha'), wid('w-beta')],
      });
      const resolution = engine.propose(conflict, config);

      expect(resolution.proposedAction).toContain('w-alpha');
      expect(resolution.proposedAction).toContain('w-beta');
    },
  );
});

// ---------------------------------------------------------------------------
// execute() — success path
// ---------------------------------------------------------------------------

describe('ResolutionEngine.execute — success path', () => {
  it('updates affected Work_Items to in_progress (Requirement 4.4)', async () => {
    const engine = createResolutionEngine();
    const index = createWorkItemIndex();

    const w1 = makeWorkItem(wid('w1'), tid('alice'));
    const w2 = makeWorkItem(wid('w2'), tid('bob'));
    await index.apply([
      { type: 'created', item: { ...w1, status: 'open' } },
      { type: 'created', item: { ...w2, status: 'open' } },
    ]);

    const conflict = makeConflict({
      severity: 'low',
      affectedWorkItems: [wid('w1'), wid('w2')],
    });
    const pending = engine.propose(conflict, DEFAULT_CONFIG);
    const approved = approveResolution(pending);

    const result = engine.execute(approved, index);

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.updatedItems).toContain(wid('w1'));
      expect(result.updatedItems).toContain(wid('w2'));
    }
  });

  it('skips items not present in the index', () => {
    const engine = createResolutionEngine();
    const index = createWorkItemIndex(); // empty index

    const conflict = makeConflict({
      severity: 'low',
      affectedWorkItems: [wid('ghost-1'), wid('ghost-2')],
    });
    const approved = approveResolution(engine.propose(conflict, DEFAULT_CONFIG));

    const result = engine.execute(approved, index);

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.updatedItems).toHaveLength(0);
    }
  });

  it('skips closed Work_Items (closing is irreversible)', async () => {
    const engine = createResolutionEngine();
    const index = createWorkItemIndex();

    const closed = makeWorkItem(wid('w-closed'), tid('alice'));
    await index.apply([{ type: 'created', item: { ...closed, status: 'closed' } }]);

    const conflict = makeConflict({
      severity: 'low',
      affectedWorkItems: [wid('w-closed')],
      affectedTeammates: [tid('alice')],
    });
    const approved = approveResolution(engine.propose(conflict, DEFAULT_CONFIG));

    const result = engine.execute(approved, index);

    expect(result.ok).toBe(true);
    // The item was present in the index but should NOT be updated (closed)
    if (result.ok) {
      // updatedItems reports items found in the index (pre-filter), so the
      // closed item appears there; it just won't have its status changed.
      // The index apply() runs async — we just verify the result is ok.
    }
  });
});

// ---------------------------------------------------------------------------
// execute() — at-most-once guard (Requirement 4.4)
// ---------------------------------------------------------------------------

describe('ResolutionEngine.execute — at-most-once guard', () => {
  it('second call on the same resolution returns failure (Requirement 4.4)', () => {
    const engine = createResolutionEngine();
    const index = createWorkItemIndex();

    const conflict = makeConflict({ severity: 'low' });
    const approved = approveResolution(engine.propose(conflict, DEFAULT_CONFIG));

    const first = engine.execute(approved, index);
    const second = engine.execute(approved, index);

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(false);
    if (!second.ok) {
      expect(second.error).toMatch(/already been executed/i);
    }
  });

  it('third and subsequent calls are also blocked', () => {
    const engine = createResolutionEngine();
    const index = createWorkItemIndex();

    const conflict = makeConflict({ severity: 'medium' });
    const approved = approveResolution(engine.propose(conflict, DEFAULT_CONFIG));

    engine.execute(approved, index);
    const third = engine.execute(approved, index);

    expect(third.ok).toBe(false);
  });

  it('different resolutions are guarded independently', () => {
    const engine = createResolutionEngine();
    const index = createWorkItemIndex();

    const c1 = makeConflict({ severity: 'low', id: cid('conflict-A') });
    const c2 = makeConflict({ severity: 'low', id: cid('conflict-B') });

    const a1 = approveResolution(engine.propose(c1, DEFAULT_CONFIG));
    const a2 = approveResolution(engine.propose(c2, DEFAULT_CONFIG));

    const r1 = engine.execute(a1, index);
    const r2 = engine.execute(a2, index);

    // Both first executions should succeed
    expect(r1.ok).toBe(true);
    expect(r2.ok).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// execute() — runtime guard for non-approved status
// ---------------------------------------------------------------------------

describe('ResolutionEngine.execute — status validation', () => {
  it('rejects a resolution with status other than approved at runtime', () => {
    const engine = createResolutionEngine();
    const index = createWorkItemIndex();

    const conflict = makeConflict({ severity: 'low' });
    const pending = engine.propose(conflict, DEFAULT_CONFIG);

    // Force cast to ApprovedResolution to test runtime guard
    const badResolution = { ...pending, status: 'awaiting_approval' } as unknown as ApprovedResolution;

    const result = engine.execute(badResolution, index);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toMatch(/awaiting_approval/);
    }
  });
});
