/**
 * ConflictEngine — runs every registered conflict type's detector over an index
 * snapshot and returns the conflicts that are not already in the registry.
 *
 * The detectors themselves live in conflictDetectors.ts and are re-exported
 * here, so existing imports keep working. The list of types comes from
 * conflictTypes.ts.
 */
import type { Conflict, ConflictRegistry, WorkItem, WorkItemId } from '../types.js';
import { CONFLICT_TYPE_LIST } from './conflictTypes.js';

export * from './conflictDetectors.js';

export interface ConflictEngine {
  /**
   * Pure: given a workspace snapshot and the current registry, return all
   * newly detectable conflicts (not already present in the registry).
   */
  evaluate(snapshot: ReadonlyMap<WorkItemId, WorkItem>, existing: ConflictRegistry): Conflict[];
}

/**
 * Creates a ConflictEngine bound to the supplied escalationThresholdMs.
 * Pass `AgentConfig.escalationThresholdMs` from the ConfigStore.
 */
export function createConflictEngine(escalationThresholdMs: number): ConflictEngine {
  return {
    evaluate(snapshot, existing): Conflict[] {
      const now = new Date();
      return CONFLICT_TYPE_LIST.flatMap((t) => t.detect(snapshot, existing, escalationThresholdMs, now));
    },
  };
}
