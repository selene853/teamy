/**
 * WorkspaceSync: wraps a WorkspaceConnector, polls it, and returns the delta
 * (created / updated / deleted) against the previously seen state.
 *
 * On connector errors it applies exponential back-off (5 s, 10 s, 20 s, ... capped
 * at 60 s) and publishes `workspace.unavailable` once per outage, when the
 * third consecutive failure occurs. A successful poll resets the counter.
 */

import type { WorkItem, WorkItemEvent, WorkItemId } from '../types.js';
import type { EventBus } from '../core/eventBus.js';

export interface WorkspaceConnector {
  subscribe(handler: (event: WorkItemEvent) => void): () => void;
  fetchAll(): Promise<WorkItem[]>;
}

export const BACKOFF_BASE_MS = 5_000;
export const BACKOFF_CAP_MS = 60_000;
export const UNAVAILABLE_THRESHOLD = 3;

/** Delay after the Nth consecutive failure (N >= 1): 5 s, 10 s, 20 s, 40 s, 60 s, ... */
export function backoffDelayMs(failures: number): number {
  const n = Math.max(1, failures);
  return Math.min(BACKOFF_BASE_MS * 2 ** (n - 1), BACKOFF_CAP_MS);
}

export type PollResult =
  | { ok: true; events: WorkItemEvent[] }
  | { ok: false; error: string; consecutiveFailures: number; delayMs: number };

export interface WorkspaceSyncDeps {
  connector: WorkspaceConnector;
  eventBus: EventBus;
  /** Injectable clock. Defaults to `() => new Date()`. */
  now?: () => Date;
  /** Injectable delay. Defaults to a real setTimeout wait. */
  sleep?: (ms: number) => Promise<void>;
}

export interface WorkspaceSync {
  /**
   * Fetch from the connector and return the delta since the last successful poll.
   * The first successful poll yields a `created` event for every item.
   * On failure, waits the back-off delay (via `sleep`) and returns an error result.
   */
  poll(): Promise<PollResult>;
  readonly consecutiveFailures: number;
}

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

function diff(
  previous: ReadonlyMap<WorkItemId, string>,
  items: WorkItem[],
): WorkItemEvent[] {
  const events: WorkItemEvent[] = [];
  const seen = new Set<WorkItemId>();
  for (const item of items) {
    seen.add(item.id);
    const before = previous.get(item.id);
    if (before === undefined) events.push({ type: 'created', item });
    else if (before !== JSON.stringify(item)) events.push({ type: 'updated', item });
  }
  for (const id of previous.keys()) {
    if (!seen.has(id)) events.push({ type: 'deleted', id });
  }
  return events;
}

export function createWorkspaceSync(deps: WorkspaceSyncDeps): WorkspaceSync {
  const { connector, eventBus } = deps;
  const now = deps.now ?? (() => new Date());
  const sleep = deps.sleep ?? defaultSleep;

  let known = new Map<WorkItemId, string>();
  let failures = 0;

  return {
    get consecutiveFailures() {
      return failures;
    },

    async poll(): Promise<PollResult> {
      let items: WorkItem[];
      try {
        items = await connector.fetchAll();
      } catch (err) {
        failures += 1;
        const message = err instanceof Error ? err.message : String(err);
        if (failures === UNAVAILABLE_THRESHOLD) {
          eventBus.publish({
            type: 'workspace.unavailable',
            consecutiveFailures: failures,
            lastError: message,
            at: now(),
          });
        }
        const delayMs = backoffDelayMs(failures);
        await sleep(delayMs);
        return { ok: false, error: message, consecutiveFailures: failures, delayMs };
      }

      failures = 0;
      const events = diff(known, items);
      known = new Map(items.map((i) => [i.id, JSON.stringify(i)] as const));
      return { ok: true, events };
    },
  };
}
