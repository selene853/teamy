/**
 * WorkItemIndex — in-memory index of active Work_Items.
 *
 * All mutations go through a single async queue so that concurrent callers
 * never observe a partially-applied batch.
 *
 * Idempotency: a `created` or `updated` event is ignored when the stored item
 * already has a `lastModifiedAt` that is equal to or newer than the incoming
 * item's `lastModifiedAt`.  A `deleted` event on an item that is not present
 * is silently ignored.
 */

import type { WorkItem, WorkItemEvent, WorkItemId, TeammateId } from '../types.js';

// ---------------------------------------------------------------------------
// Public interface (matches design doc)
// ---------------------------------------------------------------------------

export interface WorkItemIndex {
  /**
   * Apply a batch of events to the index.
   * Returns a Promise that resolves once all events in this batch have been
   * processed (the queue may drain earlier batches first).
   */
  apply(events: WorkItemEvent[]): Promise<void>;

  /** Return a read-only snapshot of the current index state. */
  snapshot(): ReadonlyMap<WorkItemId, WorkItem>;

  /** All Work_Items currently assigned to the given Teammate. */
  findByAssignee(id: TeammateId): WorkItem[];

  /**
   * All Work_Items whose `keywords`, `title`, or `description` contain at
   * least one of the supplied search terms (case-insensitive substring match).
   */
  findByKeywords(terms: string[]): WorkItem[];

  /**
   * All Work_Items whose `codebaseArea` starts with the given prefix
   * (case-insensitive).
   */
  findByArea(area: string): WorkItem[];
}

// ---------------------------------------------------------------------------
// Implementation
// ---------------------------------------------------------------------------

export function createWorkItemIndex(): WorkItemIndex {
  const store = new Map<WorkItemId, WorkItem>();

  // Single async queue: each `apply` call appends to this chain so batches
  // are processed one at a time, preserving a consistent index state.
  let queue: Promise<void> = Promise.resolve();

  // ---------------------------------------------------------------------------
  // Core mutation — runs synchronously inside the queue
  // ---------------------------------------------------------------------------

  function applySync(events: WorkItemEvent[]): void {
    for (const event of events) {
      switch (event.type) {
        case 'created':
        case 'updated': {
          const incoming = event.item;
          const existing = store.get(incoming.id);

          // Idempotency: ignore if stored item is already at least as recent.
          if (
            existing !== undefined &&
            existing.lastModifiedAt.getTime() >= incoming.lastModifiedAt.getTime()
          ) {
            break;
          }

          store.set(incoming.id, incoming);
          break;
        }

        case 'deleted': {
          // Idempotency: deleting a non-existent item is a no-op.
          store.delete(event.id);
          break;
        }
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Public API
  // ---------------------------------------------------------------------------

  return {
    apply(events: WorkItemEvent[]): Promise<void> {
      // Append synchronous work to the tail of the queue.
      queue = queue.then(() => {
        applySync(events);
      });
      return queue;
    },

    snapshot(): ReadonlyMap<WorkItemId, WorkItem> {
      // Return a frozen copy so external code cannot mutate the index.
      return new Map(store);
    },

    findByAssignee(id: TeammateId): WorkItem[] {
      const result: WorkItem[] = [];
      for (const item of store.values()) {
        if (item.assigneeId === id) {
          result.push(item);
        }
      }
      return result;
    },

    findByKeywords(terms: string[]): WorkItem[] {
      if (terms.length === 0) return [];

      const lowerTerms = terms.map((t) => t.toLowerCase());

      const matchesAnyTerm = (item: WorkItem): boolean => {
        for (const term of lowerTerms) {
          // Check item.keywords
          if (item.keywords.some((kw) => kw.toLowerCase().includes(term))) {
            return true;
          }
          // Check title and description for broader discoverability
          if (item.title.toLowerCase().includes(term)) return true;
          if (item.description.toLowerCase().includes(term)) return true;
        }
        return false;
      };

      const result: WorkItem[] = [];
      for (const item of store.values()) {
        if (matchesAnyTerm(item)) {
          result.push(item);
        }
      }
      return result;
    },

    findByArea(area: string): WorkItem[] {
      const lowerArea = area.toLowerCase();
      const result: WorkItem[] = [];
      for (const item of store.values()) {
        if (item.codebaseArea.toLowerCase().startsWith(lowerArea)) {
          result.push(item);
        }
      }
      return result;
    },
  };
}
