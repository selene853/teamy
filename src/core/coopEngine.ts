/**
 * CoopEngine — detects Cooperation_Opportunities from a workspace snapshot.
 *
 * Matching pipeline (in priority order):
 *   1. Shared dependency IDs   — two Work_Items share ≥1 dependency
 *   2. Keyword TF-IDF overlap  — keyword cosine similarity above threshold
 *   3. Codebase path prefix    — same `codebaseArea` path prefix
 *
 * Rules:
 *   - Skip opportunities already in `existing` with status === "dismissed".
 *   - Sort results by `estimatedImpact` descending.
 *   - `estimatedImpact` ∈ [0, 1]; computed from how many signals match and
 *     the number of active work items involved.
 *
 * Requirements: 2.1, 2.3, 2.4
 */

import type {
  WorkItem,
  WorkItemId,
  CoopOpportunity,
  CoopId,
  CoopRegistry,
} from '../types.js';

// ---------------------------------------------------------------------------
// Public interface
// ---------------------------------------------------------------------------

export interface CoopEngine {
  /**
   * Pure: given a workspace snapshot and the existing cooperation registry,
   * return all newly detectable (or still-open) CoopOpportunities.
   *
   * Dismissed opportunities from `existing` are permanently suppressed.
   * Results are sorted by `estimatedImpact` descending.
   */
  evaluate(
    snapshot: ReadonlyMap<WorkItemId, WorkItem>,
    existing: CoopRegistry,
  ): CoopOpportunity[];
}

// ---------------------------------------------------------------------------
// Helpers — deterministic pair key
// ---------------------------------------------------------------------------

/** Returns a canonical, order-independent key for a pair of work-item IDs. */
function pairKey(a: WorkItemId, b: WorkItemId): string {
  return a < b ? `${a}::${b}` : `${b}::${a}`;
}

// ---------------------------------------------------------------------------
// Signal 1 — Shared dependency IDs
// ---------------------------------------------------------------------------

/**
 * Returns the set of dependency IDs that both items share.
 */
function sharedDeps(a: WorkItem, b: WorkItem): WorkItemId[] {
  const setB = new Set(b.dependencies);
  return a.dependencies.filter((dep) => setB.has(dep));
}

// ---------------------------------------------------------------------------
// Signal 2 — Keyword TF-IDF overlap (cosine similarity)
// ---------------------------------------------------------------------------

/**
 * Build a simple TF map from an item's keywords array.
 * We treat the keywords list as a bag-of-words; TF(term) = count / total.
 */
function termFrequency(keywords: string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const kw of keywords) {
    const lower = kw.toLowerCase();
    counts.set(lower, (counts.get(lower) ?? 0) + 1);
  }
  const total = keywords.length || 1;
  const tf = new Map<string, number>();
  for (const [term, count] of counts) {
    tf.set(term, count / total);
  }
  return tf;
}

/**
 * Cosine similarity between two TF vectors.
 * Returns a value in [0, 1]; 0 = no overlap, 1 = identical.
 */
function cosineSimilarity(
  a: Map<string, number>,
  b: Map<string, number>,
): number {
  let dot = 0;
  let magA = 0;
  let magB = 0;

  for (const [term, tfA] of a) {
    const tfB = b.get(term) ?? 0;
    dot += tfA * tfB;
    magA += tfA * tfA;
  }
  for (const [, tfB] of b) {
    magB += tfB * tfB;
  }

  if (magA === 0 || magB === 0) return 0;
  return dot / (Math.sqrt(magA) * Math.sqrt(magB));
}

/** Minimum number of shared path segments for the path-prefix signal to fire. */
const MIN_PATH_PREFIX_DEPTH = 2;

/** Similarity threshold: pairs with cosine similarity ≥ this are considered. */
const KEYWORD_SIMILARITY_THRESHOLD = 0.3;

// ---------------------------------------------------------------------------
// Signal 3 — Codebase path prefix overlap
// ---------------------------------------------------------------------------

/**
 * Returns the longest common path prefix of two codebaseArea strings.
 * Prefix is computed at the segment level (split on "/").
 * An empty prefix (no shared segments) returns "".
 */
function commonPathPrefix(a: string, b: string): string {
  const segsA = a.toLowerCase().split('/');
  const segsB = b.toLowerCase().split('/');
  const shared: string[] = [];
  for (let i = 0; i < Math.min(segsA.length, segsB.length); i++) {
    if (segsA[i] === segsB[i]) {
      shared.push(segsA[i] as string);
    } else {
      break;
    }
  }
  return shared.join('/');
}

// ---------------------------------------------------------------------------
// Impact score computation
// ---------------------------------------------------------------------------

/**
 * Computes `estimatedImpact` ∈ [0, 1] from the detected signals.
 *
 * Base contribution per signal:
 *   - Shared deps:    0.4  (each shared dep adds up to 0.1, capped at 0.4)
 *   - Keyword sim:    0.35 (scaled directly by cosine similarity)
 *   - Path prefix:    0.25 (scaled by prefix depth / max depth)
 *
 * Active-item bonus: items that are `in_progress` carry slightly more urgency,
 * so the impact is bumped by 10 % when both items are `in_progress` (capped at 1).
 */
function computeImpact(params: {
  sharedDepCount: number;
  keywordSimilarity: number;
  pathPrefixDepth: number;      // number of shared path segments
  maxPathDepth: number;         // depth of the shallower of the two paths
  bothInProgress: boolean;
}): number {
  const { sharedDepCount, keywordSimilarity, pathPrefixDepth, maxPathDepth, bothInProgress } = params;

  const depScore    = Math.min(sharedDepCount * 0.1, 0.4);
  const kwScore     = keywordSimilarity * 0.35;
  const pathScore   = maxPathDepth > 0 ? (pathPrefixDepth / maxPathDepth) * 0.25 : 0;

  let impact = depScore + kwScore + pathScore;
  if (bothInProgress) {
    impact = Math.min(impact * 1.1, 1);
  }

  // Clamp to [0, 1]
  return Math.min(Math.max(impact, 0), 1);
}

// ---------------------------------------------------------------------------
// Dismissed-opportunity fingerprint lookup
// ---------------------------------------------------------------------------

/**
 * Builds a Set of "dismissed" pair fingerprints from the existing registry.
 * We use the same pairKey() function so lookups are order-independent.
 *
 * We also keep the existing CoopOpportunity keyed by pairKey for de-dup.
 */
function buildDismissedSet(existing: CoopRegistry): Set<string> {
  const dismissed = new Set<string>();
  for (const opp of existing.values()) {
    if (opp.status === 'dismissed') {
      // Use the first two work items as the canonical pair fingerprint.
      // If the opportunity involves more than two items, we build all pairs.
      const items = opp.relatedWorkItems;
      for (let i = 0; i < items.length; i++) {
        for (let j = i + 1; j < items.length; j++) {
          dismissed.add(pairKey(items[i] as WorkItemId, items[j] as WorkItemId));
        }
      }
    }
  }
  return dismissed;
}

// ---------------------------------------------------------------------------
// Deterministic ID generation
// ---------------------------------------------------------------------------

/** Deterministic CoopId derived from the pair of work-item IDs. */
function coopIdForPair(a: WorkItemId, b: WorkItemId): CoopId {
  return `coop::${pairKey(a, b)}` as CoopId;
}

// ---------------------------------------------------------------------------
// Main evaluation logic
// ---------------------------------------------------------------------------

export function createCoopEngine(): CoopEngine {
  return {
    evaluate(
      snapshot: ReadonlyMap<WorkItemId, WorkItem>,
      existing: CoopRegistry,
    ): CoopOpportunity[] {
      const dismissed = buildDismissedSet(existing);
      // Closed work can't be coordinated on, so it never forms an opportunity.
      const items = Array.from(snapshot.values()).filter((i) => i.status !== 'closed');
      const opportunities: CoopOpportunity[] = [];

      // Pre-compute TF vectors for all items (keyword signal).
      const tfVectors = new Map<WorkItemId, Map<string, number>>();
      for (const item of items) {
        tfVectors.set(item.id, termFrequency(item.keywords));
      }

      // Evaluate all unique pairs.
      for (let i = 0; i < items.length; i++) {
        for (let j = i + 1; j < items.length; j++) {
          const a = items[i] as WorkItem;
          const b = items[j] as WorkItem;

          // Skip pairs that involve the same teammate (not a cooperation opportunity).
          if (a.assigneeId === b.assigneeId) continue;

          const key = pairKey(a.id, b.id);

          // Skip permanently dismissed pairs.
          if (dismissed.has(key)) continue;

          // ----------------------------------------------------------------
          // Signal 1: Shared dependency IDs
          // ----------------------------------------------------------------
          const deps = sharedDeps(a, b);
          const sharedDepCount = deps.length;

          // ----------------------------------------------------------------
          // Signal 2: Keyword TF-IDF cosine similarity
          // ----------------------------------------------------------------
          const tfA = tfVectors.get(a.id)!;
          const tfB = tfVectors.get(b.id)!;
          const kwSim = cosineSimilarity(tfA, tfB);

          // ----------------------------------------------------------------
          // Signal 3: Codebase path prefix
          // ----------------------------------------------------------------
          const prefix = commonPathPrefix(a.codebaseArea, b.codebaseArea);
          const prefixDepth = prefix === '' ? 0 : prefix.split('/').length;
          const maxDepth = Math.min(
            a.codebaseArea.split('/').length,
            b.codebaseArea.split('/').length,
          );

          // A pair qualifies if at least one signal fires.
          const hasDepSignal  = sharedDepCount > 0;
          const hasKwSignal   = kwSim >= KEYWORD_SIMILARITY_THRESHOLD;
          // A lone top-level folder (e.g. "src") is shared by almost every item
          // and says nothing about related work, so require two shared segments.
          const hasPathSignal = prefixDepth >= MIN_PATH_PREFIX_DEPTH;

          if (!hasDepSignal && !hasKwSignal && !hasPathSignal) continue;

          // ----------------------------------------------------------------
          // Compute impact
          // ----------------------------------------------------------------
          const impact = computeImpact({
            sharedDepCount,
            keywordSimilarity: kwSim,
            pathPrefixDepth: prefixDepth,
            maxPathDepth: maxDepth,
            bothInProgress: a.status === 'in_progress' && b.status === 'in_progress',
          });

          // ----------------------------------------------------------------
          // Build human-readable context
          // ----------------------------------------------------------------
          const contextParts: string[] = [];
          if (hasDepSignal) {
            contextParts.push(
              `shared ${sharedDepCount} dependenc${sharedDepCount === 1 ? 'y' : 'ies'} (${deps.join(', ')})`,
            );
          }
          if (hasKwSignal) {
            contextParts.push(
              `keyword similarity ${(kwSim * 100).toFixed(0)}%`,
            );
          }
          if (hasPathSignal) {
            contextParts.push(`both under codebase area "${prefix}"`);
          }
          const sharedContext = contextParts.join('; ');

          // ----------------------------------------------------------------
          // Suggested action
          // ----------------------------------------------------------------
          const suggestedAction = hasDepSignal
            ? `Coordinate on shared ${sharedDepCount === 1 ? 'dependency' : 'dependencies'} to avoid duplicate work or integration conflicts.`
            : hasKwSignal
              ? 'Review overlapping work areas and consider pairing or sharing knowledge.'
              : `Work items are both under "${prefix}" — consider a brief sync to align on direction.`;

          // ----------------------------------------------------------------
          // Re-use existing open/accepted opportunity if present (stable ID).
          // ----------------------------------------------------------------
          const existingOpp = existing.get(coopIdForPair(a.id, b.id));
          const status =
            existingOpp && existingOpp.status !== 'dismissed'
              ? existingOpp.status
              : 'open';

          const opp: CoopOpportunity = {
            id: coopIdForPair(a.id, b.id),
            status,
            involvedTeammates: [a.assigneeId, b.assigneeId],
            relatedWorkItems: [a.id, b.id],
            sharedContext,
            suggestedAction,
            estimatedImpact: impact,
            detectedAt: existingOpp?.detectedAt ?? new Date(),
          };

          opportunities.push(opp);
        }
      }

      // Sort by estimatedImpact descending (Requirement 2.3 / Property 9).
      opportunities.sort((x, y) => y.estimatedImpact - x.estimatedImpact);

      return opportunities;
    },
  };
}
