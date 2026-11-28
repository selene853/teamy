/**
 * AuditWriter — append-only in-memory audit log.
 *
 * Requirements: 6.1, 6.2, 6.3, 6.4
 *
 * Design rules:
 *  - Entries are stored by reference in an internal array and never mutated or removed.
 *  - `query` applies all supplied filter conditions with AND semantics.
 *  - `from`/`to` match on `entry.timestamp` (inclusive on both ends).
 *  - `teammateId` matches when `actorId === teammateId` OR `affectedTeammates` contains `teammateId`.
 *  - `conflictId` matches when `entry.conflictId === conflictId`.
 */

import type { AuditEntry, AuditFilter } from '../types.js';

export type { AuditFilter } from '../types.js';

export interface AuditWriter {
  append(entry: AuditEntry): void;
  query(filter: AuditFilter): AuditEntry[];
}

// ---------------------------------------------------------------------------
// In-memory implementation
// ---------------------------------------------------------------------------

export class InMemoryAuditWriter implements AuditWriter {
  /** Internally the log is a plain array; the type annotation prevents the
   *  implementation from accidentally mutating stored entries through the
   *  public API (entries are stored as-is — callers own the objects). */
  private readonly _log: AuditEntry[] = [];

  /**
   * Append a new entry to the audit log.
   * This is the only way to add entries; there is no remove or update path.
   */
  append(entry: AuditEntry): void {
    // Store a shallow snapshot so that callers who mutate the original object
    // after appending do not silently corrupt the audit record.
    this._log.push(Object.freeze({ ...entry }));
  }

  /**
   * Query the audit log.  Returns every entry that satisfies ALL supplied
   * filter predicates.  An empty filter object returns every entry.
   *
   * Performance: linear scan over in-memory array — sub-millisecond for the
   * expected 90-day volume (Requirement 6.3).
   */
  query(filter: AuditFilter): AuditEntry[] {
    return this._log.filter((entry) => matchesFilter(entry, filter));
  }
}

// ---------------------------------------------------------------------------
// Pure filter predicate (exported for unit tests)
// ---------------------------------------------------------------------------

/**
 * Returns `true` when `entry` satisfies every condition present in `filter`.
 */
export function matchesFilter(entry: AuditEntry, filter: AuditFilter): boolean {
  const { from, to, teammateId, conflictId } = filter;

  if (from !== undefined && entry.timestamp < from) {
    return false;
  }

  if (to !== undefined && entry.timestamp > to) {
    return false;
  }

  if (teammateId !== undefined) {
    const actorMatch = entry.actorId === teammateId;
    const affectedMatch = entry.affectedTeammates.includes(teammateId);
    if (!actorMatch && !affectedMatch) {
      return false;
    }
  }

  if (conflictId !== undefined && entry.conflictId !== conflictId) {
    return false;
  }

  return true;
}

// ---------------------------------------------------------------------------
// Factory
// ---------------------------------------------------------------------------

export function createAuditWriter(): AuditWriter {
  return new InMemoryAuditWriter();
}
