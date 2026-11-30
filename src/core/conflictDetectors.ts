/**
 * ConflictEngine — pure functions that classify and score Conflicts from index snapshots.
 *
 * Three detector sub-functions (all pure):
 *   detectConcurrentEdits    → type: 'resource'
 *   detectDecisionConflicts  → type: 'decision'
 *   detectDependencyConflicts → type: 'dependency'
 *
 * Composed by ConflictEngine.evaluate(snapshot, existing): Conflict[]
 * Returns only NEW conflicts not already present in the registry.
 */

import type {
  WorkItem,
  WorkItemId,
  TeammateId,
  Conflict,
  ConflictId,
  ConflictRegistry,
  AgentConfig,
  LineRange,
  FigmaRef,
} from '../types.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

let _conflictCounter = 0;

/** Generates a stable, deterministic-looking ConflictId for testing purposes. */
function newConflictId(): ConflictId {
  return `conflict-${Date.now()}-${++_conflictCounter}` as ConflictId;
}

/**
 * Returns the unique sorted array of TeammateIds found in an array of WorkItems.
 */
function uniqueTeammates(items: WorkItem[]): TeammateId[] {
  const seen = new Set<TeammateId>();
  for (const item of items) {
    seen.add(item.assigneeId);
    seen.add(item.lastModifiedBy);
  }
  return [...seen].sort();
}

// ---------------------------------------------------------------------------
// Severity scoring
// ---------------------------------------------------------------------------

/**
 * Scores the severity of a conflict based on the number of affected teammates
 * and the criticality of the involved Work_Items.
 *
 * Severity tiers (from design doc):
 *   low    — 1 teammate + non-critical item
 *   medium — 2 teammates OR critical item
 *   high   — 3+ teammates OR critical + blocked delivery
 *
 * A Work_Item is considered "critical" when its status is 'blocked' or 'in_progress'.
 * "Blocked delivery" means at least one Work_Item has status 'blocked'.
 */
export function scoreSeverity(
  affectedTeammates: TeammateId[],
  affectedItems: WorkItem[],
): Conflict['severity'] {
  const teammateCount = affectedTeammates.length;
  const hasCriticalItem = affectedItems.some(
    (i) => i.status === 'blocked' || i.status === 'in_progress',
  );
  const hasBlockedDelivery = affectedItems.some((i) => i.status === 'blocked');

  // high: 3+ teammates OR (critical item AND blocked delivery)
  if (teammateCount >= 3 || (hasCriticalItem && hasBlockedDelivery)) {
    return 'high';
  }
  // medium: 2 teammates OR critical item (without blocked delivery condition already handled)
  if (teammateCount === 2 || hasCriticalItem) {
    return 'medium';
  }
  // low: 1 (or 0) teammate + non-critical items
  return 'low';
}

// ---------------------------------------------------------------------------
// Deduplication key helpers
//
// Each detector produces a canonical string key that uniquely identifies a
// logical conflict scenario.  Before emitting a Conflict, we check whether
// any entry in the existing registry already covers the same key.
// ---------------------------------------------------------------------------

/**
 * Returns a canonical key for a resource conflict between two Work_Items
 * sharing the same resourceKey.  Order of item IDs is normalised.
 */
function resourceConflictKey(a: WorkItemId, b: WorkItemId): string {
  return [a, b].sort().join('||resource||');
}

/**
 * Returns a canonical key for a decision conflict between two items.
 * We key on the sorted pair of item IDs so the same pair isn't re-detected.
 */
function decisionConflictKey(a: WorkItemId, b: WorkItemId): string {
  return [a, b].sort().join('||decision||');
}

/**
 * Returns a canonical key for a dependency conflict: depender depends on
 * the dependency item which has changed state without notification.
 */
function dependencyConflictKey(
  dependerId: WorkItemId,
  depId: WorkItemId,
): string {
  return `${dependerId}||dependency||${depId}`;
}

/**
 * Builds a lookup set of deduplication keys from an existing ConflictRegistry.
 * Keys are stored in `Conflict.detail` by convention (see buildConflict).
 */
function existingKeySet(existing: ConflictRegistry): Set<string> {
  const keys = new Set<string>();
  for (const [, conflict] of existing) {
    if (conflict.status !== 'resolved') {
      // Extract the dedup key stored in the first line of metadata we encoded
      // into the detail field (see buildConflict).  Format: "key:<value>"
      const match = conflict.affectedWorkItems
        .map((id) => id as string)
        .sort()
        .join(',');
      // We store the dedup key on affectedWorkItems sorted — use the type to
      // distinguish detector families.
      keys.add(`${conflict.type}||${match}`);
    }
  }
  return keys;
}

/** Canonical dedup key derived from type + sorted affected item IDs. */
function registryKey(type: Conflict['type'], itemIds: WorkItemId[]): string {
  return `${type}||${[...itemIds].sort().join(',')}`;
}

// ---------------------------------------------------------------------------
// 1. detectConcurrentEdits — resource conflicts (Requirement 3.1)
// ---------------------------------------------------------------------------

/**
 * Detects Work_Items that share the same `resourceKey` and were last modified
 * by *different* teammates.  Each distinct pair sharing a resourceKey is a
 * separate resource Conflict.
 *
 * Requirements: 3.1, 3.4
 */
export function detectConcurrentEdits(
  snapshot: ReadonlyMap<WorkItemId, WorkItem>,
  existing: ConflictRegistry,
  escalationThresholdMs: number,
  now: Date = new Date(),
): Conflict[] {
  // Group items by resourceKey
  const byResource = new Map<string, WorkItem[]>();
  for (const item of snapshot.values()) {
    // Only consider open / in_progress items as active conflict sources
    if (item.status === 'closed') continue;
    const bucket = byResource.get(item.resourceKey) ?? [];
    bucket.push(item);
    byResource.set(item.resourceKey, bucket);
  }

  const existingKeys = existingKeySet(existing);
  const conflicts: Conflict[] = [];

  for (const [, items] of byResource) {
    if (items.length < 2) continue;

    // Build all pairs; each pair with different lastModifiedBy is a conflict
    for (let i = 0; i < items.length; i++) {
      for (let j = i + 1; j < items.length; j++) {
        const a = items[i];
        const b = items[j];
        if (!a || !b) continue;
        if (a.lastModifiedBy === b.lastModifiedBy) continue;

        const affectedItems = [a, b];
        const affectedWorkItems = affectedItems.map((x) => x.id);
        const key = registryKey('resource', affectedWorkItems);
        if (existingKeys.has(key)) continue;

        const affectedTeammates = uniqueTeammates(affectedItems);
        const severity = scoreSeverity(affectedTeammates, affectedItems);

        conflicts.push({
          id: newConflictId(),
          type: 'resource',
          severity,
          status: 'open',
          affectedWorkItems,
          affectedTeammates,
          detectedAt: now,
          escalationDeadline: new Date(now.getTime() + escalationThresholdMs),
        });
      }
    }
  }

  return conflicts;
}

// ---------------------------------------------------------------------------
// 2. detectDecisionConflicts — decision conflicts (Requirement 3.2)
// ---------------------------------------------------------------------------

/**
 * Decision fields embedded in Work_Item.description or keywords that
 * signal contradictions.  We surface a decision conflict when two Work_Items:
 *   - are in the same codebaseArea, AND
 *   - reference contradictory target API versions (keywords matching
 *     /^api-v\d+$/) or incompatible data-schema versions (keywords
 *     matching /^schema-v\d+$/).
 *
 * Any two items in the same area that share such a keyword family but carry
 * *different* values form a decision conflict.
 *
 * Requirements: 3.2, 3.4
 */
export function detectDecisionConflicts(
  snapshot: ReadonlyMap<WorkItemId, WorkItem>,
  existing: ConflictRegistry,
  escalationThresholdMs: number,
  now: Date = new Date(),
): Conflict[] {
  // Group by codebaseArea
  const byArea = new Map<string, WorkItem[]>();
  for (const item of snapshot.values()) {
    if (item.status === 'closed') continue;
    const bucket = byArea.get(item.codebaseArea) ?? [];
    bucket.push(item);
    byArea.set(item.codebaseArea, bucket);
  }

  const existingKeys = existingKeySet(existing);
  const conflicts: Conflict[] = [];

  for (const [, items] of byArea) {
    if (items.length < 2) continue;

    for (let i = 0; i < items.length; i++) {
      for (let j = i + 1; j < items.length; j++) {
        const a = items[i];
        const b = items[j];
        if (!a || !b) continue;
        if (a.id === b.id) continue;

        if (!hasDecisionConflict(a, b)) continue;

        const affectedItems = [a, b];
        const affectedWorkItems = affectedItems.map((x) => x.id);
        const key = registryKey('decision', affectedWorkItems);
        if (existingKeys.has(key)) continue;

        const affectedTeammates = uniqueTeammates(affectedItems);
        const severity = scoreSeverity(affectedTeammates, affectedItems);

        conflicts.push({
          id: newConflictId(),
          type: 'decision',
          severity,
          status: 'open',
          affectedWorkItems,
          affectedTeammates,
          detectedAt: now,
          escalationDeadline: new Date(now.getTime() + escalationThresholdMs),
        });
      }
    }
  }

  return conflicts;
}

/**
 * Keyword families that indicate a versioned decision.
 * Pattern: <family>-v<number>  e.g. "api-v2", "schema-v3"
 */
const DECISION_KEYWORD_FAMILIES = [
  /^(api)-v(\d+)$/,
  /^(schema)-v(\d+)$/,
  /^(runtime)-v(\d+)$/,
  /^(db)-v(\d+)$/,
];

function extractDecisionVersions(
  item: WorkItem,
): Map<string, number> {
  const versions = new Map<string, number>();
  for (const kw of item.keywords) {
    for (const pattern of DECISION_KEYWORD_FAMILIES) {
      const m = kw.match(pattern);
      if (m) {
        versions.set(m[1]!, parseInt(m[2]!, 10));
      }
    }
  }
  return versions;
}

function hasDecisionConflict(a: WorkItem, b: WorkItem): boolean {
  const versionsA = extractDecisionVersions(a);
  const versionsB = extractDecisionVersions(b);

  for (const [family, versionA] of versionsA) {
    const versionB = versionsB.get(family);
    if (versionB !== undefined && versionA !== versionB) {
      return true;
    }
  }
  return false;
}

// ---------------------------------------------------------------------------
// 3. detectDependencyConflicts — dependency conflicts (Requirement 3.3)
// ---------------------------------------------------------------------------

/**
 * Detects when a Work_Item that Teammate A depends on is:
 *   - reassigned to a different teammate, OR
 *   - closed, OR
 *   - blocked
 * …without notifying Teammate A (i.e. A's work item still lists the dep).
 *
 * "Without notifying Teammate A" is approximated by checking that the
 * dependency item's `lastModifiedBy` is NOT the same as the depender's
 * `assigneeId` (the depender's assignee was not the one who made the change).
 *
 * Requirements: 3.3, 3.4
 */
export function detectDependencyConflicts(
  snapshot: ReadonlyMap<WorkItemId, WorkItem>,
  existing: ConflictRegistry,
  escalationThresholdMs: number,
  now: Date = new Date(),
): Conflict[] {
  const existingKeys = existingKeySet(existing);
  const conflicts: Conflict[] = [];

  for (const depender of snapshot.values()) {
    if (depender.status === 'closed') continue;
    if (depender.dependencies.length === 0) continue;

    for (const depId of depender.dependencies) {
      const dep = snapshot.get(depId);
      if (dep === undefined) continue; // dependency not in snapshot — skip

      const isProblematic =
        dep.status === 'closed' ||
        dep.status === 'blocked' ||
        (dep.assigneeId !== depender.assigneeId &&
          dep.lastModifiedBy !== depender.assigneeId);

      if (!isProblematic) continue;

      // Check it's not a self-conflict (same assignee on both sides)
      if (dep.assigneeId === depender.assigneeId) {
        // Only flag if dep was closed/blocked without depender's involvement
        if (
          dep.status !== 'closed' &&
          dep.status !== 'blocked'
        ) {
          continue;
        }
      }

      const affectedItems = [depender, dep];
      const affectedWorkItems = [depender.id, dep.id] as WorkItemId[];
      const key = registryKey('dependency', affectedWorkItems);
      if (existingKeys.has(key)) continue;

      const affectedTeammates = uniqueTeammates(affectedItems);
      const severity = scoreSeverity(affectedTeammates, affectedItems);

      conflicts.push({
        id: newConflictId(),
        type: 'dependency',
        severity,
        status: 'open',
        affectedWorkItems,
        affectedTeammates,
        detectedAt: now,
        escalationDeadline: new Date(now.getTime() + escalationThresholdMs),
      });
    }
  }

  return conflicts;
}

// ---------------------------------------------------------------------------
// 4. detectLineOverlaps — overlapping changes to the same lines
// ---------------------------------------------------------------------------

export interface LineOverlap {
  filename: string;
  a: LineRange;
  b: LineRange;
}

function rangesIntersect(x: LineRange, y: LineRange): boolean {
  return x[0] <= y[1] && y[0] <= x[1];
}

/**
 * Pure: the first file and pair of line ranges where two work items change the
 * same lines, or undefined. Needs `changedFiles` on both items.
 */
export function findLineOverlap(a: WorkItem, b: WorkItem): LineOverlap | undefined {
  // Same file name in two different sources (for example two repositories) is not the same file.
  if (a.source !== b.source) return undefined;
  for (const fa of a.changedFiles ?? []) {
    const fb = (b.changedFiles ?? []).find((f) => f.filename === fa.filename);
    if (!fb) continue;
    for (const ra of fa.ranges) {
      for (const rb of fb.ranges) {
        if (rangesIntersect(ra, rb)) return { filename: fa.filename, a: ra, b: rb };
      }
    }
  }
  return undefined;
}

/**
 * Detects two open Work_Items, last changed by different teammates, that edit
 * overlapping lines of the same file. This is a stronger signal than a shared
 * file, so the severity is never below medium.
 */
export function detectLineOverlaps(
  snapshot: ReadonlyMap<WorkItemId, WorkItem>,
  existing: ConflictRegistry,
  escalationThresholdMs: number,
  now: Date = new Date(),
): Conflict[] {
  const items = [...snapshot.values()].filter(
    (i) => i.status !== 'closed' && (i.changedFiles?.some((f) => f.ranges.length > 0) ?? false),
  );
  const existingKeys = existingKeySet(existing);
  const conflicts: Conflict[] = [];
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const a = items[i];
      const b = items[j];
      if (!a || !b) continue;
      if (a.lastModifiedBy === b.lastModifiedBy) continue;
      if (!findLineOverlap(a, b)) continue;
      const affectedItems = [a, b];
      const affectedWorkItems = affectedItems.map((x) => x.id);
      if (existingKeys.has(registryKey('overlap', affectedWorkItems))) continue;
      const affectedTeammates = uniqueTeammates(affectedItems);
      const scored = scoreSeverity(affectedTeammates, affectedItems);
      conflicts.push({
        id: newConflictId(),
        type: 'overlap',
        severity: scored === 'low' ? 'medium' : scored,
        status: 'open',
        affectedWorkItems,
        affectedTeammates,
        detectedAt: now,
        escalationDeadline: new Date(now.getTime() + escalationThresholdMs),
      });
    }
  }
  return conflicts;
}

// ---------------------------------------------------------------------------
// 5. detectOutOfScope — open work outside the project's in-scope areas
// ---------------------------------------------------------------------------
function normalizePath(p: string): string {
  return p.trim().replace(/^\.\//, '').replace(/\/+$/, '');
}
/** Pure: turns "src/payments, src/auth" into ['src/payments', 'src/auth']. Empty when unset. */
export function parseScope(raw: string | undefined): string[] {
  return (raw ?? '')
    .split(',')
    .map(normalizePath)
    .filter((s) => s !== '' && s !== '.');
}
function inScope(path: string, scope: string[]): boolean {
  const p = normalizePath(path);
  return scope.some((s) => p === s || p.startsWith(`${s}/`));
}
/**
 * Pure: the first path of a work item that lies outside every in-scope area,
 * or undefined. Checks the codebase area, then each changed file.
 */
export function findOutOfScopePath(item: WorkItem, scope: string[]): string | undefined {
  if (scope.length === 0) return undefined;
  if (item.codebaseArea.trim() !== '' && !inScope(item.codebaseArea, scope)) return item.codebaseArea;
  return (item.changedFiles ?? []).find((f) => !inScope(f.filename, scope))?.filename;
}
/**
 * Detects an open Work_Item whose area or changed files lie outside the
 * in-scope areas the Team Lead listed. Does nothing when no scope is set.
 * It checks location only. Severity is never lowered.
 */
export function detectOutOfScope(
  snapshot: ReadonlyMap<WorkItemId, WorkItem>,
  existing: ConflictRegistry,
  escalationThresholdMs: number,
  now: Date = new Date(),
  scope: string[] = [],
): Conflict[] {
  if (scope.length === 0) return [];
  const existingKeys = existingKeySet(existing);
  const conflicts: Conflict[] = [];
  for (const item of snapshot.values()) {
    if (item.status === 'closed') continue;
    if (!findOutOfScopePath(item, scope)) continue;
    if (existingKeys.has(registryKey('scope', [item.id]))) continue;
    const affectedTeammates = uniqueTeammates([item]);
    conflicts.push({
      id: newConflictId(),
      type: 'scope',
      severity: scoreSeverity(affectedTeammates, [item]),
      status: 'open',
      affectedWorkItems: [item.id],
      affectedTeammates,
      detectedAt: now,
      escalationDeadline: new Date(now.getTime() + escalationThresholdMs),
    });
  }
  return conflicts;
}

// ---------------------------------------------------------------------------
// 6. detectDesignClashes — two people work from the same Figma file or frame
// ---------------------------------------------------------------------------
export interface SharedDesign {
  fileKey: string;
  /** Set when both links point at the same frame. */
  nodeId?: string;
  a: FigmaRef;
  b: FigmaRef;
}
/**
 * Pure: the first Figma file two work items both link to, or undefined. Links
 * to different frames of one file do not count. A link to the whole file counts
 * against any frame of it.
 */
export function findSharedDesign(a: WorkItem, b: WorkItem): SharedDesign | undefined {
  for (const ra of a.figmaRefs ?? []) {
    for (const rb of b.figmaRefs ?? []) {
      if (ra.fileKey !== rb.fileKey) continue;
      if (ra.nodeId && rb.nodeId && ra.nodeId !== rb.nodeId) continue;
      const nodeId = ra.nodeId && ra.nodeId === rb.nodeId ? ra.nodeId : undefined;
      return { fileKey: ra.fileKey, ...(nodeId ? { nodeId } : {}), a: ra, b: rb };
    }
  }
  return undefined;
}
/**
 * Detects two open Work_Items, last changed by different teammates, that link
 * to the same Figma file or frame. Does nothing for items without links.
 * Severity comes from the standard scoring and is never lowered.
 */
export function detectDesignClashes(
  snapshot: ReadonlyMap<WorkItemId, WorkItem>,
  existing: ConflictRegistry,
  escalationThresholdMs: number,
  now: Date = new Date(),
): Conflict[] {
  const items = [...snapshot.values()].filter((i) => i.status !== 'closed' && (i.figmaRefs?.length ?? 0) > 0);
  const existingKeys = existingKeySet(existing);
  const conflicts: Conflict[] = [];
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const a = items[i];
      const b = items[j];
      if (!a || !b) continue;
      if (a.lastModifiedBy === b.lastModifiedBy) continue;
      if (!findSharedDesign(a, b)) continue;
      const affectedItems = [a, b];
      const affectedWorkItems = affectedItems.map((x) => x.id);
      if (existingKeys.has(registryKey('design', affectedWorkItems))) continue;
      const affectedTeammates = uniqueTeammates(affectedItems);
      conflicts.push({
        id: newConflictId(),
        type: 'design',
        severity: scoreSeverity(affectedTeammates, affectedItems),
        status: 'open',
        affectedWorkItems,
        affectedTeammates,
        detectedAt: now,
        escalationDeadline: new Date(now.getTime() + escalationThresholdMs),
      });
    }
  }
  return conflicts;
}
