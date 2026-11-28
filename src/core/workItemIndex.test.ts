/**
 * Tests for WorkItemIndex
 *
 * Unit tests:  create / update / delete events; findByAssignee, findByKeywords, findByArea.
 * Property test (Property 1): Work_Item event application is idempotent.
 *
 * Requirements: 1.2, 1.3
 */

import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import { createWorkItemIndex } from './workItemIndex.js';
import type { WorkItem, WorkItemId, TeammateId } from '../types.js';

// ---------------------------------------------------------------------------
// Test helpers
// ---------------------------------------------------------------------------

function id(s: string): WorkItemId {
  return s as WorkItemId;
}

function tm(s: string): TeammateId {
  return s as TeammateId;
}

function makeItem(overrides: Partial<WorkItem> & { id: WorkItemId }): WorkItem {
  return {
    title: 'Default title',
    description: 'Default description',
    status: 'open',
    assigneeId: tm('tm-1'),
    dependencies: [],
    keywords: ['default', 'keyword'],
    codebaseArea: 'src/core',
    lastModifiedAt: new Date('2024-01-01T00:00:00Z'),
    lastModifiedBy: tm('tm-1'),
    resourceKey: `resource/${overrides.id}`,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// fast-check arbitraries (local, minimal — full set is built in Task 14)
// ---------------------------------------------------------------------------

// Feature: teammate-ai-agent
const arbId = fc.hexaString({ minLength: 8, maxLength: 8 }).map((s) => id(s));
const arbTm = fc.hexaString({ minLength: 4, maxLength: 4 }).map((s) => tm(s));

const arbWorkItem: fc.Arbitrary<WorkItem> = fc
  .record({
    id: arbId,
    title: fc.string({ minLength: 1, maxLength: 80 }),
    description: fc.string({ minLength: 0, maxLength: 200 }),
    status: fc.constantFrom('open', 'in_progress', 'closed', 'blocked') as fc.Arbitrary<WorkItem['status']>,
    assigneeId: arbTm,
    dependencies: fc.array(arbId, { maxLength: 5 }),
    keywords: fc.array(fc.string({ minLength: 1, maxLength: 20 }), { maxLength: 10 }),
    codebaseArea: fc.string({ minLength: 1, maxLength: 50 }),
    lastModifiedAt: fc.date({ min: new Date('2020-01-01'), max: new Date('2030-01-01') }),
    lastModifiedBy: arbTm,
    resourceKey: fc.string({ minLength: 1, maxLength: 80 }),
  });

type WorkItemEventLocal =
  | { type: 'created'; item: WorkItem }
  | { type: 'updated'; item: WorkItem }
  | { type: 'deleted'; id: WorkItemId };

const arbWorkItemEvent: fc.Arbitrary<WorkItemEventLocal> = arbWorkItem.chain((item) =>
  fc.oneof(
    fc.constant({ type: 'created' as const, item }),
    fc.constant({ type: 'updated' as const, item }),
    fc.constant({ type: 'deleted' as const, id: item.id }),
  ),
);

// ---------------------------------------------------------------------------
// Unit tests
// ---------------------------------------------------------------------------

describe('WorkItemIndex — unit tests', () => {
  describe('apply — created events', () => {
    it('adds an item to the index on "created"', async () => {
      const index = createWorkItemIndex();
      const item = makeItem({ id: id('wi-1') });

      await index.apply([{ type: 'created', item }]);

      expect(index.snapshot().get(id('wi-1'))).toEqual(item);
    });

    it('stores multiple items independently', async () => {
      const index = createWorkItemIndex();
      const a = makeItem({ id: id('wi-a') });
      const b = makeItem({ id: id('wi-b'), codebaseArea: 'src/payments' });

      await index.apply([
        { type: 'created', item: a },
        { type: 'created', item: b },
      ]);

      expect(index.snapshot().size).toBe(2);
    });
  });

  describe('apply — updated events', () => {
    it('replaces an existing item with a newer version', async () => {
      const index = createWorkItemIndex();
      const v1 = makeItem({ id: id('wi-1'), title: 'v1', lastModifiedAt: new Date('2024-01-01') });
      const v2 = makeItem({ id: id('wi-1'), title: 'v2', lastModifiedAt: new Date('2024-01-02') });

      await index.apply([{ type: 'created', item: v1 }]);
      await index.apply([{ type: 'updated', item: v2 }]);

      expect(index.snapshot().get(id('wi-1'))?.title).toBe('v2');
    });

    it('does NOT replace an existing item with an older version (staleness guard)', async () => {
      const index = createWorkItemIndex();
      const v2 = makeItem({ id: id('wi-1'), title: 'v2', lastModifiedAt: new Date('2024-01-02') });
      const v1 = makeItem({ id: id('wi-1'), title: 'v1', lastModifiedAt: new Date('2024-01-01') });

      await index.apply([{ type: 'created', item: v2 }]);
      await index.apply([{ type: 'updated', item: v1 }]);

      // v2 must still be there
      expect(index.snapshot().get(id('wi-1'))?.title).toBe('v2');
    });

    it('upserts (creates) an item that does not yet exist via an "updated" event', async () => {
      const index = createWorkItemIndex();
      const item = makeItem({ id: id('wi-new') });

      await index.apply([{ type: 'updated', item }]);

      expect(index.snapshot().has(id('wi-new'))).toBe(true);
    });
  });

  describe('apply — deleted events', () => {
    it('removes an existing item on "deleted"', async () => {
      const index = createWorkItemIndex();
      const item = makeItem({ id: id('wi-1') });

      await index.apply([{ type: 'created', item }]);
      await index.apply([{ type: 'deleted', id: id('wi-1') }]);

      expect(index.snapshot().has(id('wi-1'))).toBe(false);
    });

    it('deleting a non-existent item is a no-op', async () => {
      const index = createWorkItemIndex();

      await expect(
        index.apply([{ type: 'deleted', id: id('wi-ghost') }]),
      ).resolves.toBeUndefined();

      expect(index.snapshot().size).toBe(0);
    });
  });

  describe('snapshot()', () => {
    it('returns an empty map for a fresh index', () => {
      const index = createWorkItemIndex();
      expect(index.snapshot().size).toBe(0);
    });

    it('returns a copy — mutations to the returned map do not affect the index', async () => {
      const index = createWorkItemIndex();
      const item = makeItem({ id: id('wi-1') });
      await index.apply([{ type: 'created', item }]);

      const snap = index.snapshot() as Map<WorkItemId, WorkItem>;
      snap.delete(id('wi-1'));

      expect(index.snapshot().has(id('wi-1'))).toBe(true);
    });
  });

  describe('findByAssignee()', () => {
    it('returns all items assigned to a specific Teammate', async () => {
      const index = createWorkItemIndex();
      const alice = tm('alice');
      const bob = tm('bob');

      await index.apply([
        { type: 'created', item: makeItem({ id: id('wi-1'), assigneeId: alice }) },
        { type: 'created', item: makeItem({ id: id('wi-2'), assigneeId: alice }) },
        { type: 'created', item: makeItem({ id: id('wi-3'), assigneeId: bob }) },
      ]);

      const aliceItems = index.findByAssignee(alice);
      expect(aliceItems).toHaveLength(2);
      expect(aliceItems.every((i) => i.assigneeId === alice)).toBe(true);
    });

    it('returns an empty array when no items are assigned to the Teammate', async () => {
      const index = createWorkItemIndex();
      await index.apply([
        { type: 'created', item: makeItem({ id: id('wi-1'), assigneeId: tm('alice') }) },
      ]);
      expect(index.findByAssignee(tm('nobody'))).toHaveLength(0);
    });
  });

  describe('findByKeywords()', () => {
    it('matches items whose keywords array contains a term', async () => {
      const index = createWorkItemIndex();
      await index.apply([
        {
          type: 'created',
          item: makeItem({ id: id('wi-1'), keywords: ['payments', 'checkout'] }),
        },
        {
          type: 'created',
          item: makeItem({ id: id('wi-2'), keywords: ['auth', 'login'] }),
        },
      ]);

      const result = index.findByKeywords(['payments']);
      expect(result).toHaveLength(1);
      expect(result[0]?.id).toBe(id('wi-1'));
    });

    it('matches items via title substring', async () => {
      const index = createWorkItemIndex();
      await index.apply([
        { type: 'created', item: makeItem({ id: id('wi-1'), title: 'Refactor auth module', keywords: [] }) },
      ]);
      expect(index.findByKeywords(['auth'])).toHaveLength(1);
    });

    it('matches items via description substring', async () => {
      const index = createWorkItemIndex();
      await index.apply([
        {
          type: 'created',
          item: makeItem({
            id: id('wi-1'),
            description: 'Fix the payment gateway integration',
            keywords: [],
          }),
        },
      ]);
      expect(index.findByKeywords(['gateway'])).toHaveLength(1);
    });

    it('is case-insensitive', async () => {
      const index = createWorkItemIndex();
      await index.apply([
        { type: 'created', item: makeItem({ id: id('wi-1'), keywords: ['Payments'] }) },
      ]);
      expect(index.findByKeywords(['payments'])).toHaveLength(1);
      expect(index.findByKeywords(['PAYMENTS'])).toHaveLength(1);
    });

    it('returns empty array for empty terms list', async () => {
      const index = createWorkItemIndex();
      await index.apply([
        { type: 'created', item: makeItem({ id: id('wi-1'), keywords: ['payments'] }) },
      ]);
      expect(index.findByKeywords([])).toHaveLength(0);
    });

    it('returns a match when ANY of the supplied terms matches', async () => {
      const index = createWorkItemIndex();
      await index.apply([
        { type: 'created', item: makeItem({ id: id('wi-1'), keywords: ['checkout'] }) },
        { type: 'created', item: makeItem({ id: id('wi-2'), keywords: ['refund'] }) },
      ]);
      // "checkout" matches wi-1, "refund" matches wi-2 — both returned
      const result = index.findByKeywords(['checkout', 'refund']);
      expect(result).toHaveLength(2);
    });
  });

  describe('findByArea()', () => {
    it('returns items whose codebaseArea starts with the given prefix', async () => {
      const index = createWorkItemIndex();
      await index.apply([
        { type: 'created', item: makeItem({ id: id('wi-1'), codebaseArea: 'src/payments/gateway' }) },
        { type: 'created', item: makeItem({ id: id('wi-2'), codebaseArea: 'src/payments/refund' }) },
        { type: 'created', item: makeItem({ id: id('wi-3'), codebaseArea: 'src/auth' }) },
      ]);

      const result = index.findByArea('src/payments');
      expect(result).toHaveLength(2);
    });

    it('is case-insensitive', async () => {
      const index = createWorkItemIndex();
      await index.apply([
        { type: 'created', item: makeItem({ id: id('wi-1'), codebaseArea: 'Src/Payments' }) },
      ]);
      expect(index.findByArea('src/payments')).toHaveLength(1);
    });

    it('returns empty array when no items match the area', async () => {
      const index = createWorkItemIndex();
      await index.apply([
        { type: 'created', item: makeItem({ id: id('wi-1'), codebaseArea: 'src/auth' }) },
      ]);
      expect(index.findByArea('src/payments')).toHaveLength(0);
    });
  });

  describe('async queue ordering', () => {
    it('serialises concurrent apply calls — later batch sees results of earlier batch', async () => {
      const index = createWorkItemIndex();
      const item = makeItem({ id: id('wi-1') });

      // Fire two applies without awaiting the first
      const p1 = index.apply([{ type: 'created', item }]);
      const p2 = index.apply([{ type: 'deleted', id: id('wi-1') }]);

      await Promise.all([p1, p2]);

      // The delete was queued after the create, so item must be gone
      expect(index.snapshot().has(id('wi-1'))).toBe(false);
    });
  });
});

// ---------------------------------------------------------------------------
// Property-based test: Property 1 — Idempotency
// ---------------------------------------------------------------------------
// Feature: teammate-ai-agent, Property 1: Work_Item event application is idempotent

describe('WorkItemIndex — Property 1: event application is idempotent', () => {
  it('applying the same event twice produces the same snapshot as applying it once', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(arbWorkItemEvent, { minLength: 1, maxLength: 20 }),
        async (events) => {
          // Index A: apply each event once
          const indexA = createWorkItemIndex();
          await indexA.apply(events);

          // Index B: apply each event twice
          const indexB = createWorkItemIndex();
          await indexB.apply(events);
          await indexB.apply(events);

          const snapA = indexA.snapshot();
          const snapB = indexB.snapshot();

          // Same keys
          if (snapA.size !== snapB.size) return false;

          for (const [itemId, itemA] of snapA) {
            const itemB = snapB.get(itemId);
            if (itemB === undefined) return false;
            // Compare by JSON for deep equality (Dates become ISO strings)
            if (JSON.stringify(itemA) !== JSON.stringify(itemB)) return false;
          }

          return true;
        },
      ),
      { numRuns: 100 },
    );
  });
});
