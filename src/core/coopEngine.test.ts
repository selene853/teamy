/**
 * Tests for CoopEngine
 *
 * Unit tests:  each matching strategy (shared deps, keyword TF-IDF, path prefix);
 *              dismissal and acceptance flows.
 * Property tests covered in separate tasks (6.2, 6.3).
 *
 * Requirements: 2.1, 2.3, 2.4, 2.5
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { createCoopEngine } from './coopEngine.js';
import type {
  WorkItem,
  WorkItemId,
  TeammateId,
  CoopOpportunity,
  CoopId,
  CoopRegistry,
} from '../types.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function wid(s: string): WorkItemId {
  return s as WorkItemId;
}

function tid(s: string): TeammateId {
  return s as TeammateId;
}

function cid(s: string): CoopId {
  return s as CoopId;
}

function makeItem(overrides: Partial<WorkItem> & { id: WorkItemId; assigneeId: TeammateId }): WorkItem {
  return {
    title: 'Default title',
    description: 'Default description',
    status: 'open',
    dependencies: [],
    keywords: [],
    codebaseArea: 'src/misc',
    lastModifiedAt: new Date('2024-01-01T00:00:00Z'),
    lastModifiedBy: overrides.assigneeId,
    resourceKey: `resource/${overrides.id}`,
    ...overrides,
  };
}

function makeSnapshot(items: WorkItem[]): ReadonlyMap<WorkItemId, WorkItem> {
  const map = new Map<WorkItemId, WorkItem>();
  for (const item of items) {
    map.set(item.id, item);
  }
  return map;
}

function emptyRegistry(): CoopRegistry {
  return new Map();
}

function registryWithOpp(opp: CoopOpportunity): CoopRegistry {
  const map = new Map<CoopId, CoopOpportunity>();
  map.set(opp.id, opp);
  return map;
}

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

let engine: ReturnType<typeof createCoopEngine>;

beforeEach(() => {
  engine = createCoopEngine();
});

// ---------------------------------------------------------------------------
// No opportunities — edge cases
// ---------------------------------------------------------------------------

describe('CoopEngine — no opportunities', () => {
  it('returns empty list for an empty snapshot', () => {
    expect(engine.evaluate(makeSnapshot([]), emptyRegistry())).toHaveLength(0);
  });

  it('returns empty list for a single work item', () => {
    const item = makeItem({ id: wid('wi-1'), assigneeId: tid('alice') });
    expect(engine.evaluate(makeSnapshot([item]), emptyRegistry())).toHaveLength(0);
  });

  it('returns empty list when both items belong to the same teammate', () => {
    const a = makeItem({ id: wid('wi-1'), assigneeId: tid('alice'), keywords: ['payments'] });
    const b = makeItem({ id: wid('wi-2'), assigneeId: tid('alice'), keywords: ['payments'] });
    expect(engine.evaluate(makeSnapshot([a, b]), emptyRegistry())).toHaveLength(0);
  });

  it('returns empty list when no signal fires between different teammates', () => {
    const a = makeItem({ id: wid('wi-1'), assigneeId: tid('alice'), keywords: ['frontend'], codebaseArea: 'src/ui' });
    const b = makeItem({ id: wid('wi-2'), assigneeId: tid('bob'), keywords: ['infra'], codebaseArea: 'ops/k8s' });
    expect(engine.evaluate(makeSnapshot([a, b]), emptyRegistry())).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Signal 1: Shared dependency IDs
// ---------------------------------------------------------------------------

describe('CoopEngine — shared dependency signal', () => {
  it('detects an opportunity when two items share a dependency ID', () => {
    const a = makeItem({ id: wid('wi-a'), assigneeId: tid('alice'), dependencies: [wid('dep-1')] });
    const b = makeItem({ id: wid('wi-b'), assigneeId: tid('bob'), dependencies: [wid('dep-1')] });

    const result = engine.evaluate(makeSnapshot([a, b]), emptyRegistry());

    expect(result).toHaveLength(1);
    expect(result[0]?.relatedWorkItems).toContain(wid('wi-a'));
    expect(result[0]?.relatedWorkItems).toContain(wid('wi-b'));
    expect(result[0]?.sharedContext).toMatch(/dep-1/);
  });

  it('does NOT detect an opportunity when dependencies do not overlap', () => {
    // Use distinct codebaseAreas and no keywords so only the dep signal could fire.
    const a = makeItem({ id: wid('wi-a'), assigneeId: tid('alice'), dependencies: [wid('dep-1')], codebaseArea: 'src/frontend', keywords: [] });
    const b = makeItem({ id: wid('wi-b'), assigneeId: tid('bob'), dependencies: [wid('dep-2')], codebaseArea: 'ops/deploy', keywords: [] });

    expect(engine.evaluate(makeSnapshot([a, b]), emptyRegistry())).toHaveLength(0);
  });

  it('reports the number of shared dependencies in sharedContext', () => {
    const a = makeItem({ id: wid('wi-a'), assigneeId: tid('alice'), dependencies: [wid('dep-1'), wid('dep-2')] });
    const b = makeItem({ id: wid('wi-b'), assigneeId: tid('bob'), dependencies: [wid('dep-1'), wid('dep-2'), wid('dep-3')] });

    const result = engine.evaluate(makeSnapshot([a, b]), emptyRegistry());
    expect(result).toHaveLength(1);
    // Both dep-1 and dep-2 are shared
    expect(result[0]?.sharedContext).toMatch(/2 dependenc/);
  });

  it('suggested action references dependency coordination', () => {
    const a = makeItem({ id: wid('wi-a'), assigneeId: tid('alice'), dependencies: [wid('dep-x')] });
    const b = makeItem({ id: wid('wi-b'), assigneeId: tid('bob'), dependencies: [wid('dep-x')] });

    const result = engine.evaluate(makeSnapshot([a, b]), emptyRegistry());
    expect(result[0]?.suggestedAction).toMatch(/dependenc/i);
  });
});

// ---------------------------------------------------------------------------
// Signal 2: Keyword TF-IDF overlap
// ---------------------------------------------------------------------------

describe('CoopEngine — keyword TF-IDF signal', () => {
  it('detects an opportunity when keyword similarity exceeds threshold', () => {
    const a = makeItem({ id: wid('wi-a'), assigneeId: tid('alice'), keywords: ['payments', 'checkout', 'billing'] });
    const b = makeItem({ id: wid('wi-b'), assigneeId: tid('bob'), keywords: ['payments', 'checkout', 'invoice'] });

    const result = engine.evaluate(makeSnapshot([a, b]), emptyRegistry());
    expect(result).toHaveLength(1);
    expect(result[0]?.sharedContext).toMatch(/keyword similarity/);
  });

  it('does NOT detect an opportunity when keywords are completely disjoint', () => {
    // Use distinct codebaseAreas and no deps so only the keyword signal could fire.
    const a = makeItem({ id: wid('wi-a'), assigneeId: tid('alice'), keywords: ['frontend', 'react', 'css'], codebaseArea: 'src/frontend', dependencies: [] });
    const b = makeItem({ id: wid('wi-b'), assigneeId: tid('bob'), keywords: ['infra', 'kubernetes', 'helm'], codebaseArea: 'ops/deploy', dependencies: [] });

    expect(engine.evaluate(makeSnapshot([a, b]), emptyRegistry())).toHaveLength(0);
  });

  it('suggested action references overlapping work when only keyword signal fires', () => {
    const a = makeItem({ id: wid('wi-a'), assigneeId: tid('alice'), keywords: ['auth', 'jwt', 'session'], codebaseArea: 'src/auth' });
    const b = makeItem({ id: wid('wi-b'), assigneeId: tid('bob'), keywords: ['auth', 'jwt', 'token'], codebaseArea: 'ops/deploy' });

    const result = engine.evaluate(makeSnapshot([a, b]), emptyRegistry());
    expect(result).toHaveLength(1);
    expect(result[0]?.suggestedAction).toMatch(/overlapping|pairing|knowledge/i);
  });
});

// ---------------------------------------------------------------------------
// Signal 3: Codebase path prefix
// ---------------------------------------------------------------------------

describe('CoopEngine — codebase path prefix signal', () => {
  it('detects an opportunity when both items are in the same top-level area', () => {
    const a = makeItem({ id: wid('wi-a'), assigneeId: tid('alice'), codebaseArea: 'src/payments/gateway' });
    const b = makeItem({ id: wid('wi-b'), assigneeId: tid('bob'), codebaseArea: 'src/payments/refund' });

    const result = engine.evaluate(makeSnapshot([a, b]), emptyRegistry());
    expect(result).toHaveLength(1);
    expect(result[0]?.sharedContext).toMatch(/src\/payments/);
  });

  it('does NOT detect an opportunity when paths share no prefix', () => {
    const a = makeItem({ id: wid('wi-a'), assigneeId: tid('alice'), codebaseArea: 'src/payments' });
    const b = makeItem({ id: wid('wi-b'), assigneeId: tid('bob'), codebaseArea: 'ops/deploy' });

    expect(engine.evaluate(makeSnapshot([a, b]), emptyRegistry())).toHaveLength(0);
  });

  it('suggested action mentions the shared area when only path signal fires', () => {
    const a = makeItem({ id: wid('wi-a'), assigneeId: tid('alice'), codebaseArea: 'src/core/engine' });
    const b = makeItem({ id: wid('wi-b'), assigneeId: tid('bob'), codebaseArea: 'src/core/utils' });

    const result = engine.evaluate(makeSnapshot([a, b]), emptyRegistry());
    expect(result).toHaveLength(1);
    expect(result[0]?.suggestedAction).toMatch(/src\/core/);
  });
});

// ---------------------------------------------------------------------------
// Dismissal (Requirement 2.4 / Property 10)
// ---------------------------------------------------------------------------

describe('CoopEngine — dismissal', () => {
  it('suppresses a dismissed opportunity', () => {
    const a = makeItem({ id: wid('wi-a'), assigneeId: tid('alice'), dependencies: [wid('dep-1')] });
    const b = makeItem({ id: wid('wi-b'), assigneeId: tid('bob'), dependencies: [wid('dep-1')] });
    const snapshot = makeSnapshot([a, b]);

    // First evaluate — opportunity found.
    const first = engine.evaluate(snapshot, emptyRegistry());
    expect(first).toHaveLength(1);

    // Build a registry where that opportunity is dismissed.
    const dismissed: CoopOpportunity = { ...first[0]!, status: 'dismissed' };
    const registry = registryWithOpp(dismissed);

    // Second evaluate — same snapshot, dismissed registry.
    const second = engine.evaluate(snapshot, registry);
    expect(second).toHaveLength(0);
  });

  it('does not suppress an accepted opportunity', () => {
    const a = makeItem({ id: wid('wi-a'), assigneeId: tid('alice'), dependencies: [wid('dep-1')] });
    const b = makeItem({ id: wid('wi-b'), assigneeId: tid('bob'), dependencies: [wid('dep-1')] });
    const snapshot = makeSnapshot([a, b]);

    const first = engine.evaluate(snapshot, emptyRegistry());
    const accepted: CoopOpportunity = { ...first[0]!, status: 'accepted' };
    const registry = registryWithOpp(accepted);

    const second = engine.evaluate(snapshot, registry);
    expect(second).toHaveLength(1);
    expect(second[0]?.status).toBe('accepted');
  });

  it('does not suppress an open opportunity', () => {
    const a = makeItem({ id: wid('wi-a'), assigneeId: tid('alice'), dependencies: [wid('dep-1')] });
    const b = makeItem({ id: wid('wi-b'), assigneeId: tid('bob'), dependencies: [wid('dep-1')] });
    const snapshot = makeSnapshot([a, b]);

    const first = engine.evaluate(snapshot, emptyRegistry());
    const registry = registryWithOpp({ ...first[0]!, status: 'open' });

    expect(engine.evaluate(snapshot, registry)).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// Sorting by estimatedImpact (Requirement 2.3 / Property 9)
// ---------------------------------------------------------------------------

describe('CoopEngine — impact sorting', () => {
  it('returns opportunities sorted by estimatedImpact descending', () => {
    // Three teammates, two pairs that both fire.
    // alice–bob: share deps AND keywords AND path → higher impact
    // alice–carol: share only path prefix → lower impact
    const alice = tid('alice');
    const bob   = tid('bob');
    const carol = tid('carol');

    const a = makeItem({
      id: wid('wi-a'), assigneeId: alice,
      dependencies: [wid('dep-1')],
      keywords: ['payments', 'checkout', 'billing'],
      codebaseArea: 'src/payments/gateway',
    });
    const b = makeItem({
      id: wid('wi-b'), assigneeId: bob,
      dependencies: [wid('dep-1')],
      keywords: ['payments', 'checkout', 'billing'],
      codebaseArea: 'src/payments/refund',
    });
    const c = makeItem({
      id: wid('wi-c'), assigneeId: carol,
      dependencies: [],
      keywords: ['infra'],
      codebaseArea: 'src/payments/util',
    });

    const result = engine.evaluate(makeSnapshot([a, b, c]), emptyRegistry());

    // All results must be in descending order
    for (let i = 0; i < result.length - 1; i++) {
      expect(result[i]!.estimatedImpact).toBeGreaterThanOrEqual(result[i + 1]!.estimatedImpact);
    }

    // The alice–bob pair (all three signals) must rank first
    const top = result[0]!;
    expect(top.relatedWorkItems).toContain(wid('wi-a'));
    expect(top.relatedWorkItems).toContain(wid('wi-b'));
  });

  it('estimatedImpact is in [0, 1] for every opportunity', () => {
    const a = makeItem({ id: wid('wi-a'), assigneeId: tid('alice'), dependencies: [wid('d1'), wid('d2'), wid('d3'), wid('d4'), wid('d5')], keywords: ['x', 'x', 'x'], codebaseArea: 'src/core/engine' });
    const b = makeItem({ id: wid('wi-b'), assigneeId: tid('bob'),   dependencies: [wid('d1'), wid('d2'), wid('d3'), wid('d4'), wid('d5')], keywords: ['x', 'x', 'x'], codebaseArea: 'src/core/utils' });

    const result = engine.evaluate(makeSnapshot([a, b]), emptyRegistry());
    for (const opp of result) {
      expect(opp.estimatedImpact).toBeGreaterThanOrEqual(0);
      expect(opp.estimatedImpact).toBeLessThanOrEqual(1);
    }
  });
});

// ---------------------------------------------------------------------------
// Multi-signal context string
// ---------------------------------------------------------------------------

describe('CoopEngine — sharedContext contains all fired signals', () => {
  it('mentions all three signals when all fire', () => {
    const a = makeItem({
      id: wid('wi-a'), assigneeId: tid('alice'),
      dependencies: [wid('dep-1')],
      keywords: ['payments', 'billing', 'checkout'],
      codebaseArea: 'src/payments/gateway',
    });
    const b = makeItem({
      id: wid('wi-b'), assigneeId: tid('bob'),
      dependencies: [wid('dep-1')],
      keywords: ['payments', 'billing', 'invoice'],
      codebaseArea: 'src/payments/refund',
    });

    const result = engine.evaluate(makeSnapshot([a, b]), emptyRegistry());
    expect(result).toHaveLength(1);
    const ctx = result[0]!.sharedContext;
    expect(ctx).toMatch(/dependenc/);
    expect(ctx).toMatch(/keyword similarity/);
    expect(ctx).toMatch(/src\/payments/);
  });
});

// ---------------------------------------------------------------------------
// Involved teammates and work items
// ---------------------------------------------------------------------------

describe('CoopEngine — opportunity fields', () => {
  it('populates involvedTeammates with the two teammates', () => {
    const a = makeItem({ id: wid('wi-a'), assigneeId: tid('alice'), dependencies: [wid('d1')] });
    const b = makeItem({ id: wid('wi-b'), assigneeId: tid('bob'),   dependencies: [wid('d1')] });

    const result = engine.evaluate(makeSnapshot([a, b]), emptyRegistry());
    expect(result[0]?.involvedTeammates).toContain(tid('alice'));
    expect(result[0]?.involvedTeammates).toContain(tid('bob'));
  });

  it('status is "open" for newly detected opportunities', () => {
    const a = makeItem({ id: wid('wi-a'), assigneeId: tid('alice'), dependencies: [wid('d1')] });
    const b = makeItem({ id: wid('wi-b'), assigneeId: tid('bob'),   dependencies: [wid('d1')] });

    const result = engine.evaluate(makeSnapshot([a, b]), emptyRegistry());
    expect(result[0]?.status).toBe('open');
  });

  it('preserves "accepted" status across re-evaluations', () => {
    const a = makeItem({ id: wid('wi-a'), assigneeId: tid('alice'), dependencies: [wid('d1')] });
    const b = makeItem({ id: wid('wi-b'), assigneeId: tid('bob'),   dependencies: [wid('d1')] });
    const snapshot = makeSnapshot([a, b]);

    const first = engine.evaluate(snapshot, emptyRegistry());
    const accepted: CoopOpportunity = { ...first[0]!, status: 'accepted' };
    const registry = registryWithOpp(accepted);

    const second = engine.evaluate(snapshot, registry);
    expect(second[0]?.status).toBe('accepted');
  });

  it('detaches a stable ID across two evaluations (same pair)', () => {
    const a = makeItem({ id: wid('wi-a'), assigneeId: tid('alice'), dependencies: [wid('d1')] });
    const b = makeItem({ id: wid('wi-b'), assigneeId: tid('bob'),   dependencies: [wid('d1')] });
    const snapshot = makeSnapshot([a, b]);

    const first  = engine.evaluate(snapshot, emptyRegistry());
    const second = engine.evaluate(snapshot, emptyRegistry());
    expect(first[0]?.id).toBe(second[0]?.id);
  });
});
