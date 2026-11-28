/**
 * ResolutionEngine — pure functions that propose and execute Resolution_Actions.
 *
 * propose(conflict, config): PendingResolution
 *   Routes to the correct approval flow based on conflict severity:
 *     low    → requiredApprovers = affectedTeammates (Requirement 4.1)
 *     medium → requiredApprovers = affectedTeammates + team lead copy (Requirement 4.2)
 *     high   → requiredApprovers = [TEAM_LEAD_ID], status stays awaiting; conflict
 *               is considered escalated immediately (Requirement 4.3)
 *
 * execute(resolution, index): ResolutionResult
 *   Executes an ApprovedResolution by marking affected Work_Items as 'in_progress'.
 *   Enforces at-most-once guard: returns a failure result without re-executing if
 *   the resolution has already been executed (Requirement 4.4).
 *
 * Requirements: 4.1, 4.2, 4.3, 4.4
 */

import type {
  Conflict,
  AgentConfig,
  PendingResolution,
  ApprovedResolution,
  ResolutionId,
  TeammateId,
  ResolutionResult,
} from '../types.js';
import type { WorkItemIndex } from './workItemIndex.js';

// ---------------------------------------------------------------------------
// Well-known sentinel for the Team_Lead approver slot
//
// In a real system this would come from an injected team-roster service.
// The design spec does not prescribe a roster lookup in this component, so we
// use a typed constant that callers can override via the factory options.
// ---------------------------------------------------------------------------

export const DEFAULT_TEAM_LEAD_ID = 'team-lead' as TeammateId;

// ---------------------------------------------------------------------------
// At-most-once execution guard
//
// Tracks resolution IDs that have already been executed (or are currently
// executing) so that a second call to execute() on the same resolution is
// rejected without side effects.
// ---------------------------------------------------------------------------

/** Mutable execution-guard state keyed by ResolutionId. */
type ExecutionState = 'executed' | 'failed';

// ---------------------------------------------------------------------------
// ID generation
// ---------------------------------------------------------------------------

let _resolutionCounter = 0;

function newResolutionId(): ResolutionId {
  return `resolution-${Date.now()}-${++_resolutionCounter}` as ResolutionId;
}

// ---------------------------------------------------------------------------
// Public interface
// ---------------------------------------------------------------------------

export interface ResolutionEngine {
  /**
   * Pure: given a Conflict and the current AgentConfig, returns a
   * PendingResolution routed to the appropriate approvers.
   *
   * - low    → requiredApprovers = affectedTeammates
   * - medium → requiredApprovers = affectedTeammates ∪ { teamLeadId }
   * - high   → requiredApprovers = [ teamLeadId ] (automated action paused)
   */
  propose(conflict: Conflict, config: AgentConfig): PendingResolution;

  /**
   * Executes an ApprovedResolution against the WorkItemIndex.
   *
   * At-most-once guard: if the resolution has already been executed (or
   * previously failed), returns { ok: false } without re-executing.
   *
   * On success: marks all affected Work_Items' status to 'in_progress' via
   * the index and returns { ok: true, updatedItems }.
   * On failure: returns { ok: false, error } describing the problem.
   */
  execute(
    resolution: ApprovedResolution,
    index: WorkItemIndex,
  ): ResolutionResult;
}

// ---------------------------------------------------------------------------
// Factory
// ---------------------------------------------------------------------------

export interface ResolutionEngineOptions {
  /** The TeammateId that represents the Team_Lead. Defaults to DEFAULT_TEAM_LEAD_ID. */
  teamLeadId?: TeammateId;
}

export function createResolutionEngine(
  options: ResolutionEngineOptions = {},
): ResolutionEngine {
  const teamLeadId = options.teamLeadId ?? DEFAULT_TEAM_LEAD_ID;

  // Per-instance at-most-once execution guard.
  const executionGuard = new Map<ResolutionId, ExecutionState>();

  return {
    // -------------------------------------------------------------------------
    // propose
    // -------------------------------------------------------------------------

    propose(conflict: Conflict, _config: AgentConfig): PendingResolution {
      const { severity, affectedTeammates, id: conflictId } = conflict;

      // Build the required-approvers list according to severity routing.
      let requiredApprovers: TeammateId[];

      switch (severity) {
        case 'low': {
          // Requirement 4.1: propose to involved teammates only.
          requiredApprovers = [...affectedTeammates];
          break;
        }

        case 'medium': {
          // Requirement 4.2: propose to involved teammates AND copy team lead.
          const approverSet = new Set<TeammateId>(affectedTeammates);
          approverSet.add(teamLeadId);
          requiredApprovers = [...approverSet];
          break;
        }

        case 'high': {
          // Requirement 4.3: escalate to team lead only; automated action paused.
          // The conflict should also be transitioned to 'escalated' by the
          // orchestrator (InspectionCycle) upon receiving this resolution —
          // ResolutionEngine itself is pure and does not mutate the registry.
          requiredApprovers = [teamLeadId];
          break;
        }
      }

      const proposedAction = buildProposedAction(conflict);

      return {
        id: newResolutionId(),
        conflictId,
        proposedAction,
        requiredApprovers,
        approvals: [],
        status: 'awaiting_approval',
        createdAt: new Date(),
        affectedWorkItems: [...conflict.affectedWorkItems],
      };
    },

    // -------------------------------------------------------------------------
    // execute
    // -------------------------------------------------------------------------

    execute(
      resolution: ApprovedResolution,
      index: WorkItemIndex,
    ): ResolutionResult {
      const { id, conflictId, status } = resolution;

      // At-most-once guard: reject if this resolution was already processed.
      const guardState = executionGuard.get(id);
      if (guardState !== undefined) {
        return {
          ok: false,
          error: `Resolution ${id} (conflict ${conflictId}) has already been ${guardState}; re-execution is not permitted.`,
        };
      }

      // Sanity check: only 'approved' resolutions may be executed.
      // The type system enforces this at compile time, but guard at runtime too.
      if (status !== 'approved') {
        return {
          ok: false,
          error: `Resolution ${id} has status '${status}'; only 'approved' resolutions may be executed.`,
        };
      }

      // Mark as in-flight before attempting to prevent concurrent duplicate calls.
      executionGuard.set(id, 'executed');

      try {
        const snapshot = index.snapshot();
        const updatedItems = resolution.affectedWorkItems.filter((wid) =>
          snapshot.has(wid),
        );

        // Apply the resolution: transition every affected Work_Item from its
        // current status to 'in_progress' (the standard post-resolution state).
        // Items already closed are skipped — closing is irreversible.
        const eventsToApply = updatedItems
          .map((wid) => snapshot.get(wid)!)
          .filter((item) => item.status !== 'closed')
          .map((item) => ({
            type: 'updated' as const,
            item: { ...item, status: 'in_progress' as const },
          }));

        // Apply is async but we fire-and-forget here because:
        //   (a) the design spec says "within 2 minutes of approval" (Req 4.4), and
        //   (b) the caller (InspectionCycle) awaits the full cycle, so the
        //       Promise will resolve before the next cycle begins.
        void index.apply(eventsToApply);

        return { ok: true, updatedItems };
      } catch (err) {
        // Execution failed — record failure in the guard so re-entry is still
        // blocked (at-most-once also covers failed executions).
        executionGuard.set(id, 'failed');

        const message =
          err instanceof Error ? err.message : String(err);
        return {
          ok: false,
          error: `Resolution ${id} execution failed: ${message}`,
        };
      }
    },
  };
}

// ---------------------------------------------------------------------------
// Helper: build a human-readable proposed action from a Conflict
// ---------------------------------------------------------------------------

function buildProposedAction(conflict: Conflict): string {
  const itemList = conflict.affectedWorkItems.join(', ');

  switch (conflict.type) {
    case 'resource':
      return (
        `Resolve concurrent edit conflict on shared resource: ` +
        `coordinate with teammates to merge or serialise changes on work items [${itemList}].`
      );
    case 'decision':
      return (
        `Resolve decision conflict: align on the target API/schema version ` +
        `across work items [${itemList}] before proceeding.`
      );
    case 'dependency':
      return (
        `Resolve dependency conflict: notify the depender and re-evaluate ` +
        `the work item dependency chain for [${itemList}].`
      );
  }
}
