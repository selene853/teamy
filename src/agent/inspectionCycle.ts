/**
 * InspectionCycle — orchestrates the 7-step cycle from the design doc:
 *
 *   poll -> index -> conflict eval -> coop eval -> resolution proposals
 *        -> enqueue notifications -> flush + dispatch (+ audit throughout)
 *
 * All collaborators, the clock, the id generator and the timer API are
 * injected so the cycle can be driven deterministically in tests.
 *
 * Requirements: 1.3, 1.4, 2.1, 2.2, 3.1, 3.5, 4.1-4.6, 5.6, 7.2, 7.4, 7.5
 * (inactivity detection, Req 1.5, is task 15.2 and is not implemented here.)
 */

import { randomUUID } from 'node:crypto';
import { AuditActionType } from '../types.js';
import type {
  AgentConfig,
  ApprovedResolution,
  AuditEntry,
  AuditId,
  Conflict,
  ConflictId,
  CoopId,
  CoopOpportunity,
  Notification,
  NotificationId,
  PendingResolution,
  ResolutionId,
  Result,
  Teammate,
  TeammateId,
  WorkItem,
  WorkItemId,
} from '../types.js';
import type { ConfigStore } from '../core/configStore.js';
import type { ConflictEngine } from '../core/conflictEngine.js';
import { createConflictEngine } from '../core/conflictEngine.js';
import type { CoopEngine } from '../core/coopEngine.js';
import { buildCoopSummary, WEEK_MS, type CoopSummary } from '../core/coopSummary.js';
import type { EventBus } from '../core/eventBus.js';
import type { NotifScheduler } from '../core/notifScheduler.js';
import { createNotifScheduler } from '../core/notifScheduler.js';
import type { ResolutionEngine } from '../core/resolutionEngine.js';
import { DEFAULT_TEAM_LEAD_ID } from '../core/resolutionEngine.js';
import type { WorkItemIndex } from '../core/workItemIndex.js';
import type { AuditWriter } from '../shell/auditWriter.js';
import type { NotifDispatch } from '../shell/notifDispatch.js';
import type { WorkspaceSync } from '../shell/workspaceSync.js';

// ---------------------------------------------------------------------------
// Dependencies
// ---------------------------------------------------------------------------

export interface TimerApi {
  setInterval(fn: () => void, ms: number): unknown;
  clearInterval(handle: unknown): void;
}

export interface InspectionCycleDeps {
  workspaceSync: WorkspaceSync;
  index: WorkItemIndex;
  configStore: ConfigStore;
  /** ConflictEngine is bound to a threshold at construction; rebuilt when config changes. */
  conflictEngineFactory?: (escalationThresholdMs: number) => ConflictEngine;
  coopEngine: CoopEngine;
  resolutionEngine: ResolutionEngine;
  /** NotifScheduler is bound to digest/ack settings; rebuilt when config changes. */
  schedulerFactory?: (config: AgentConfig) => NotifScheduler;
  dispatch: NotifDispatch;
  audit: AuditWriter;
  /** Look up the delivery preferences of a teammate. */
  resolveTeammate: (id: TeammateId) => Teammate | undefined;
  eventBus?: EventBus;
  teamLeadId?: TeammateId;
  now?: () => Date;
  newId?: () => string;
  timers?: TimerApi;
}

export interface CycleReport {
  skipped?: 'disabled' | 'busy';
  pollFailed?: boolean;
  newConflicts: Conflict[];
  newOpportunities: CoopOpportunity[];
  proposals: PendingResolution[];
  escalated: Conflict[];
  dispatched: number;
}

// ---------------------------------------------------------------------------
// Conflict status FSM (forward-only)
// ---------------------------------------------------------------------------

const STATUS_RANK: Record<Conflict['status'], number> = {
  open: 0,
  in_resolution: 1,
  escalated: 2,
  resolved: 3,
};

function canTransition(from: Conflict['status'], to: Conflict['status']): boolean {
  return STATUS_RANK[to] > STATUS_RANK[from];
}

// ---------------------------------------------------------------------------
// Implementation
// ---------------------------------------------------------------------------

export class InspectionCycle {
  private readonly d: InspectionCycleDeps;
  private readonly now: () => Date;
  private readonly newId: () => string;
  private readonly timers: TimerApi;
  private readonly teamLeadId: TeammateId;

  private readonly conflicts = new Map<ConflictId, Conflict>();
  private readonly coop = new Map<CoopId, CoopOpportunity>();
  private readonly resolutions = new Map<ResolutionId, PendingResolution>();
  /** Conflict notifications already delivered, for ack-timeout re-notification. */
  private readonly sentConflictNotifs = new Map<NotificationId, { n: Notification; at: Date }>();

  private config: AgentConfig;
  private conflictEngine: ConflictEngine;
  private scheduler: NotifScheduler;

  private handle: unknown = undefined;
  private intervalMs = 0;
  private enabled = false;
  private running = false;
  private disabledAt: Date | undefined;
  private syncDown = false;
  /** End of the last weekly Cooperation_Summary window (set on first cycle). */
  private lastSummaryAt: Date | undefined;
  /** Teammates already notified for their current inactive period. */
  private inactiveNotified = new Set<TeammateId>();

  constructor(deps: InspectionCycleDeps) {
    this.d = deps;
    this.now = deps.now ?? (() => new Date());
    this.newId = deps.newId ?? (() => randomUUID());
    this.timers =
      deps.timers ??
      ({
        setInterval: (fn, ms) => setInterval(fn, ms),
        clearInterval: (h) => clearInterval(h as ReturnType<typeof setInterval>),
      } satisfies TimerApi);
    this.teamLeadId = deps.teamLeadId ?? DEFAULT_TEAM_LEAD_ID;
    this.config = deps.configStore.get();
    this.conflictEngine = this.makeConflictEngine(this.config);
    this.scheduler = this.makeScheduler(this.config);
  }

  // ---- lifecycle ----------------------------------------------------------

  /** Start the periodic loop using the interval from ConfigStore. */
  start(): void {
    if (this.enabled) return;
    this.enabled = true;
    this.schedule(this.d.configStore.get().inspectionIntervalMs);
  }

  /** Req 7.4: cancel the loop and record the disable event. */
  disable(): void {
    if (!this.enabled) return;
    this.enabled = false;
    this.clearTimer();
    const at = this.now();
    this.disabledAt = at;
    this.audit(AuditActionType.AgentDisabled, { detail: 'Agent disabled by Team_Lead' });
    this.d.eventBus?.publish({ type: 'AgentDisabled', disabledAt: at });
  }

  /**
   * Req 7.5: re-index the workspace before resuming. The WorkspaceSync poll
   * returns the full delta since the last successful poll, so one tick
   * brings the index fully up to date before the interval restarts.
   */
  async enable(): Promise<void> {
    if (this.enabled) return;
    const at = this.now();
    const gapStartedAt = this.disabledAt ?? at;
    this.enabled = true;
    await this.runCycle();
    this.audit(AuditActionType.AgentReenabled, {
      detail: `Agent re-enabled; gap ${gapStartedAt.toISOString()} -> ${at.toISOString()}`,
    });
    this.d.eventBus?.publish({ type: 'AgentReenabled', reenabledAt: at, gapStartedAt });
    this.schedule(this.d.configStore.get().inspectionIntervalMs);
  }

  get isEnabled(): boolean {
    return this.enabled;
  }

  // ---- read access --------------------------------------------------------

  getConflicts(): ReadonlyMap<ConflictId, Conflict> {
    return this.conflicts;
  }
  getOpportunities(): ReadonlyMap<CoopId, CoopOpportunity> {
    return this.coop;
  }
  getResolutions(): ReadonlyMap<ResolutionId, PendingResolution> {
    return this.resolutions;
  }

  // ---- the cycle ----------------------------------------------------------

  /**
   * Run one cycle on demand. Returns a skipped report when disabled or when
   * a previous cycle is still running.
   */
  async runCycle(): Promise<CycleReport> {
    const report: CycleReport = {
      newConflicts: [],
      newOpportunities: [],
      proposals: [],
      escalated: [],
      dispatched: 0,
    };
    if (!this.enabled) return { ...report, skipped: 'disabled' };
    if (this.running) return { ...report, skipped: 'busy' };
    this.running = true;
    try {
      this.refreshConfig();
      const now = this.now();

      // 1. poll + index
      const poll = await this.d.workspaceSync.poll();
      if (!poll.ok) {
        this.syncDown = true;
        this.audit(AuditActionType.WorkspaceSyncFailure, {
          outcome: 'failure',
          detail: `Poll failed (attempt ${poll.consecutiveFailures}): ${poll.error}; retry in ${poll.delayMs} ms`,
        });
        report.pollFailed = true;
      } else {
        if (this.syncDown) {
          this.syncDown = false;
          this.audit(AuditActionType.WorkspaceSyncReconnected, { detail: 'Workspace reconnected' });
        }
        await this.d.index.apply(poll.events);
        const snapshot = this.d.index.snapshot();

        // 2a. conflicts
        for (const c of this.conflictEngine.evaluate(snapshot, this.conflicts)) {
          const conflict: Conflict = {
            ...c,
            detectedAt: now,
            escalationDeadline: new Date(now.getTime() + this.config.escalationThresholdMs),
          };
          this.conflicts.set(conflict.id, conflict);
          report.newConflicts.push(conflict);
          this.audit(AuditActionType.ConflictDetected, {
            conflictId: conflict.id,
            affectedWorkItems: conflict.affectedWorkItems,
            affectedTeammates: conflict.affectedTeammates,
            detail: `${conflict.type} conflict, severity ${conflict.severity}`,
          });
          this.d.eventBus?.publish({ type: 'ConflictDetected', conflict, detectedAt: now });
        }

        // 2b. cooperation
        const opps = this.d.coopEngine.evaluate(snapshot, this.coop);
        for (const engineOpp of opps) {
          // Stamp with the cycle clock (the engine uses the wall clock).
          const o = this.coop.has(engineOpp.id) ? engineOpp : { ...engineOpp, detectedAt: now };
          if (!this.coop.has(o.id)) {
            report.newOpportunities.push(o);
            this.audit(AuditActionType.CoopOpportunityDetected, {
              affectedWorkItems: o.relatedWorkItems,
              affectedTeammates: o.involvedTeammates,
              detail: o.sharedContext,
            });
            this.d.eventBus?.publish({ type: 'CoopOpportunityDetected', opportunity: o, detectedAt: now });
          }
          this.coop.set(o.id, o);
        }

        // 3. resolution proposals + notifications for new conflicts
        for (const conflict of report.newConflicts) {
          const proposal = this.d.resolutionEngine.propose(conflict, this.config);
          this.resolutions.set(proposal.id, proposal);
          report.proposals.push(proposal);
          this.audit(AuditActionType.ResolutionProposed, {
            conflictId: conflict.id,
            resolutionId: proposal.id,
            affectedWorkItems: conflict.affectedWorkItems,
            affectedTeammates: proposal.requiredApprovers,
            detail: proposal.proposedAction,
          });
          this.d.eventBus?.publish({ type: 'ResolutionProposed', resolution: proposal });

          // Req 4.3: high severity escalates to the Team_Lead immediately.
          if (conflict.severity === 'high') {
            this.escalate(conflict, now, 'High severity conflict escalated to Team_Lead', report);
          }
          this.notifyConflict(conflict, proposal, now);
        }
        for (const [, o] of this.groupOpportunitiesByTeammate(report.newOpportunities)) {
          this.enqueue(o.teammate, 'cooperation', 'info', o.body, o.entityId, now);
        }

        // 2c. inactivity (Req 1.5)
        this.detectInactivity(snapshot, now);
      }

      // 6. escalate aged conflicts (Req 4.6) — runs even if the poll failed.
      for (const conflict of this.conflicts.values()) {
        if (conflict.status === 'resolved' || conflict.status === 'escalated') continue;
        if (now.getTime() - conflict.detectedAt.getTime() >= this.config.escalationThresholdMs) {
          this.escalate(
            conflict,
            now,
            `Unresolved beyond escalation threshold (${this.config.escalationThresholdMs} ms)`,
            report,
          );
          this.enqueue(
            this.teamLeadId,
            'conflict',
            'high',
            `Conflict ${conflict.id} (${conflict.type}, ${conflict.severity}) exceeded the escalation threshold. ` +
              `Work items: ${conflict.affectedWorkItems.join(', ')}`,
            conflict.id,
            now,
          );
        }
      }

      // 6b. weekly Cooperation_Summary (Req 2.6)
      if (this.lastSummaryAt === undefined) {
        this.lastSummaryAt = now;
      } else if (now.getTime() - this.lastSummaryAt.getTime() >= WEEK_MS) {
        this.generateCoopSummary(now, this.lastSummaryAt);
        this.lastSummaryAt = now;
      }

      // 7. flush + dispatch
      report.dispatched = await this.flushAndDispatch(now);
    } catch (err) {
      this.audit(AuditActionType.WorkspaceSyncFailure, {
        outcome: 'failure',
        detail: `Inspection cycle failed: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      this.running = false;
    }
    return report;
  }

  // ---- approvals / acknowledgements ---------------------------------------

  /**
   * Record an approval. The resolution executes once the Team_Lead approves or
   * every required approver has approved (Req 4.4).
   */
  async approveResolution(
    id: ResolutionId,
    approver: TeammateId,
  ): Promise<Result<PendingResolution, string>> {
    const res = this.resolutions.get(id);
    if (!res) return { ok: false, error: `Unknown resolution ${id}` };
    if (res.status !== 'awaiting_approval') {
      return { ok: false, error: `Resolution ${id} is ${res.status}` };
    }
    if (!res.requiredApprovers.includes(approver) && approver !== this.teamLeadId) {
      return { ok: false, error: `${approver} is not an approver for ${id}` };
    }
    const approvals = res.approvals.includes(approver) ? res.approvals : [...res.approvals, approver];
    const approved =
      approver === this.teamLeadId || res.requiredApprovers.every((a) => approvals.includes(a));
    let current: PendingResolution = { ...res, approvals };
    this.resolutions.set(id, current);
    if (!approved) return { ok: true, value: current };

    current = { ...current, status: 'approved' };
    this.resolutions.set(id, current);
    this.audit(AuditActionType.ResolutionApproved, {
      actorId: approver,
      conflictId: current.conflictId,
      resolutionId: id,
      affectedWorkItems: current.affectedWorkItems,
      detail: `Approved by ${approvals.join(', ')}`,
    });
    this.setConflictStatus(current.conflictId, 'in_resolution');

    const now = this.now();
    let result: { ok: true } | { ok: false; error: string };
    try {
      const r = this.d.resolutionEngine.execute(current as ApprovedResolution, this.d.index);
      result = r.ok ? { ok: true } : { ok: false, error: r.error };
    } catch (err) {
      result = { ok: false, error: err instanceof Error ? err.message : String(err) };
    }

    if (result.ok) {
      current = { ...current, status: 'executed' };
      this.resolutions.set(id, current);
      this.setConflictStatus(current.conflictId, 'resolved', now);
      this.audit(AuditActionType.ResolutionExecuted, {
        actorId: approver,
        conflictId: current.conflictId,
        resolutionId: id,
        affectedWorkItems: current.affectedWorkItems,
        detail: 'Resolution executed',
      });
      this.audit(AuditActionType.ConflictResolved, {
        conflictId: current.conflictId,
        detail: 'Conflict resolved',
      });
    } else {
      current = { ...current, status: 'failed' };
      this.resolutions.set(id, current);
      // Req 4.5: log, notify Team_Lead, mark escalated.
      this.audit(AuditActionType.ResolutionFailed, {
        outcome: 'failure',
        conflictId: current.conflictId,
        resolutionId: id,
        affectedWorkItems: current.affectedWorkItems,
        detail: result.error,
      });
      this.setConflictStatus(current.conflictId, 'escalated', now);
      this.enqueue(
        this.teamLeadId,
        'resolution',
        'high',
        `Resolution ${id} for conflict ${current.conflictId} failed: ${result.error}`,
        id,
        now,
      );
    }
    return { ok: true, value: current };
  }

  /**
   * Req 2.6: build the Cooperation_Summary for [from, to) (default: the last
   * week), enqueue it for the Team_Lead and audit the generation. It is
   * delivered on the next flush.
   */
  generateCoopSummary(to: Date = this.now(), from: Date = new Date(to.getTime() - WEEK_MS)): CoopSummary {
    const summary = buildCoopSummary(this.coop.values(), from, to);
    this.enqueue(this.teamLeadId, 'report', 'info', summary.body, `coop-summary-${to.toISOString()}`, to);
    this.audit(AuditActionType.CoopSummaryGenerated, {
      affectedWorkItems: [...new Set(summary.identified.flatMap((o) => o.relatedWorkItems))],
      affectedTeammates: [this.teamLeadId],
      detail:
        `Cooperation summary ${from.toISOString()} to ${to.toISOString()}: ` +
        `${summary.identified.length} identified, ${summary.accepted.length} accepted, ` +
        `${summary.dismissed.length} dismissed`,
    });
    return summary;
  }

  /** Reject a pending resolution. The conflict stays open for a new proposal or manual handling. */
  rejectResolution(id: ResolutionId, actor: TeammateId): Result<PendingResolution, string> {
    const res = this.resolutions.get(id);
    if (!res) return { ok: false, error: `Unknown resolution ${id}` };
    if (res.status !== 'awaiting_approval') {
      return { ok: false, error: `Resolution ${id} is ${res.status}` };
    }
    if (!res.requiredApprovers.includes(actor) && actor !== this.teamLeadId) {
      return { ok: false, error: `${actor} is not an approver for ${id}` };
    }
    const rejected: PendingResolution = { ...res, status: 'rejected' };
    this.resolutions.set(id, rejected);
    this.audit(AuditActionType.ResolutionRejected, {
      actorId: actor,
      conflictId: res.conflictId,
      resolutionId: id,
      affectedWorkItems: res.affectedWorkItems,
      detail: `Rejected by ${actor}`,
    });
    return { ok: true, value: rejected };
  }

  /** Accept or dismiss a cooperation opportunity (Req 2.4, 2.5). Dismissed ones are not re-suggested. */
  resolveOpportunity(
    id: CoopId,
    decision: 'accepted' | 'dismissed',
    actor: TeammateId,
  ): Result<CoopOpportunity, string> {
    const opp = this.coop.get(id);
    if (!opp) return { ok: false, error: `Unknown opportunity ${id}` };
    if (opp.status !== 'open') return { ok: false, error: `Opportunity ${id} is already ${opp.status}` };
    const updated: CoopOpportunity = { ...opp, status: decision };
    this.coop.set(id, updated);
    this.audit(
      decision === 'accepted'
        ? AuditActionType.CoopOpportunityAccepted
        : AuditActionType.CoopOpportunityDismissed,
      {
        actorId: actor,
        affectedWorkItems: opp.relatedWorkItems,
        affectedTeammates: opp.involvedTeammates,
        detail: `${actor} ${decision} cooperation opportunity ${id}`,
      },
    );
    return { ok: true, value: updated };
  }

  /** Mark a delivered notification as acknowledged so it is no longer re-sent. */
  acknowledge(id: NotificationId): void {
    const sent = this.sentConflictNotifs.get(id);
    if (!sent) return;
    this.sentConflictNotifs.delete(id);
    this.scheduler.enqueue({ ...sent.n, acknowledgedAt: this.now() });
  }

  // ---- internals ----------------------------------------------------------

  private makeConflictEngine(c: AgentConfig): ConflictEngine {
    return (this.d.conflictEngineFactory ?? createConflictEngine)(c.escalationThresholdMs);
  }

  private makeScheduler(c: AgentConfig): NotifScheduler {
    return this.d.schedulerFactory
      ? this.d.schedulerFactory(c)
      : createNotifScheduler(c.notifDigestIntervalMs, c.ackTimeoutMs);
  }

  /** Req 7.2: pick up config changes at the start of each cycle. */
  private refreshConfig(): void {
    const next = this.d.configStore.get();
    const prev = this.config;
    if (next.escalationThresholdMs !== prev.escalationThresholdMs) {
      this.conflictEngine = this.makeConflictEngine(next);
    }
    if (
      next.notifDigestIntervalMs !== prev.notifDigestIntervalMs ||
      next.ackTimeoutMs !== prev.ackTimeoutMs
    ) {
      // Carry queued notifications over to the rebuilt scheduler.
      const old = this.scheduler;
      this.scheduler = this.makeScheduler(next);
      const { immediate, deferred } = old.flush(this.now());
      for (const n of [...immediate, ...deferred]) this.scheduler.enqueue(n);
    }
    this.config = next;
    if (this.enabled && next.inspectionIntervalMs !== this.intervalMs) {
      this.schedule(next.inspectionIntervalMs);
    }
  }

  private schedule(ms: number): void {
    this.clearTimer();
    this.intervalMs = ms;
    this.handle = this.timers.setInterval(() => {
      void this.runCycle();
    }, ms);
  }

  private clearTimer(): void {
    if (this.handle !== undefined) this.timers.clearInterval(this.handle);
    this.handle = undefined;
  }

  private audit(
    actionType: AuditActionType,
    p: {
      actorId?: TeammateId | 'agent';
      outcome?: 'success' | 'failure';
      detail: string;
      conflictId?: ConflictId;
      resolutionId?: ResolutionId;
      affectedWorkItems?: AuditEntry['affectedWorkItems'];
      affectedTeammates?: TeammateId[];
    },
  ): void {
    const entry: AuditEntry = {
      id: this.newId() as AuditId,
      timestamp: this.now(),
      actionType,
      actorId: p.actorId ?? 'agent',
      affectedWorkItems: p.affectedWorkItems ?? [],
      affectedTeammates: p.affectedTeammates ?? [],
      outcome: p.outcome ?? 'success',
      detail: p.detail,
      ...(p.conflictId !== undefined ? { conflictId: p.conflictId } : {}),
      ...(p.resolutionId !== undefined ? { resolutionId: p.resolutionId } : {}),
    };
    this.d.audit.append(entry);
    this.d.eventBus?.publish({ type: 'AuditEntryWritten', entry });
  }

  private setConflictStatus(id: ConflictId, to: Conflict['status'], at?: Date): boolean {
    const c = this.conflicts.get(id);
    if (!c || !canTransition(c.status, to)) return false;
    const updated: Conflict = { ...c, status: to };
    if (to === 'resolved') updated.resolvedAt = at ?? this.now();
    if (to === 'escalated') updated.escalatedAt = at ?? this.now();
    this.conflicts.set(id, updated);
    return true;
  }

  private escalate(conflict: Conflict, now: Date, reason: string, report: CycleReport): void {
    if (!this.setConflictStatus(conflict.id, 'escalated', now)) return;
    report.escalated.push(this.conflicts.get(conflict.id)!);
    this.audit(AuditActionType.ConflictEscalated, {
      conflictId: conflict.id,
      affectedWorkItems: conflict.affectedWorkItems,
      affectedTeammates: conflict.affectedTeammates,
      detail: reason,
    });
  }

  private enqueue(
    recipientId: TeammateId,
    subject: Notification['subject'],
    severity: Notification['severity'],
    body: string,
    relatedEntityId: string,
    createdAt: Date,
  ): void {
    const n: Notification = {
      id: this.newId() as NotificationId,
      recipientId,
      subject,
      severity,
      body,
      relatedEntityId,
      createdAt,
    };
    this.scheduler.enqueue(n);
    this.d.eventBus?.publish({ type: 'NotificationEnqueued', notification: n });
  }

  /** Req 3.5 / 4.1-4.3: tell every involved teammate (plus approvers) about the conflict. */
  private notifyConflict(conflict: Conflict, proposal: PendingResolution, now: Date): void {
    const recipients = new Set<TeammateId>([...conflict.affectedTeammates, ...proposal.requiredApprovers]);
    if (conflict.severity === 'high') recipients.add(this.teamLeadId);
    const body =
      `Conflict ${conflict.id}: type=${conflict.type}, severity=${conflict.severity}, ` +
      `work items=[${conflict.affectedWorkItems.join(', ')}]. Proposed: ${proposal.proposedAction}`;
    for (const r of recipients) this.enqueue(r, 'conflict', conflict.severity, body, conflict.id, now);
  }

  /** Req 2.2/2.3: one digest message per teammate, highest-impact opportunity first. */
  private groupOpportunitiesByTeammate(
    opps: CoopOpportunity[],
  ): Map<TeammateId, { teammate: TeammateId; body: string; entityId: string }> {
    const byTeammate = new Map<TeammateId, CoopOpportunity[]>();
    for (const o of [...opps].sort((a, b) => b.estimatedImpact - a.estimatedImpact)) {
      for (const t of o.involvedTeammates) {
        byTeammate.set(t, [...(byTeammate.get(t) ?? []), o]);
      }
    }
    const out = new Map<TeammateId, { teammate: TeammateId; body: string; entityId: string }>();
    for (const [t, list] of byTeammate) {
      out.set(t, {
        teammate: t,
        entityId: list[0]!.id,
        body: list.map((o) => `${o.sharedContext}. ${o.suggestedAction}`).join('\n'),
      });
    }
    return out;
  }

  /**
   * Req 1.5: a teammate is inactive when every one of their open (non-closed)
   * Work_Items was last modified more than `inactivityThresholdMs` ago.
   * One notification is enqueued per inactive period: a teammate is notified
   * when they enter the inactive set and is eligible again only after they
   * leave it (any item updated, or no open items remain).
   */
  private detectInactivity(snapshot: ReadonlyMap<WorkItemId, WorkItem>, now: Date): void {
    const byAssignee = new Map<TeammateId, WorkItem[]>();
    for (const item of snapshot.values()) {
      if (item.status === 'closed') continue;
      const list = byAssignee.get(item.assigneeId);
      if (list) list.push(item);
      else byAssignee.set(item.assigneeId, [item]);
    }

    const threshold = this.config.inactivityThresholdMs;
    const staleNow = new Set<TeammateId>();
    for (const [assignee, items] of byAssignee) {
      if (!items.every((i) => now.getTime() - i.lastModifiedAt.getTime() > threshold)) continue;
      staleNow.add(assignee);
      if (this.inactiveNotified.has(assignee)) continue;
      const lines = items.map((i) => `${i.id} (${i.title}, last modified ${i.lastModifiedAt.toISOString()})`);
      this.enqueue(
        assignee,
        'inactivity',
        'info',
        `No updates in over ${Math.round(threshold / 3_600_000)}h on: ${lines.join('; ')}`,
        assignee,
        now,
      );
    }
    this.inactiveNotified = staleNow;
  }

  private async flushAndDispatch(now: Date): Promise<number> {
    const { immediate } = this.scheduler.flush(now);
    const toSend: Notification[] = [];

    for (const n of immediate) {
      if (n.subject !== 'conflict') {
        toSend.push(n);
        continue;
      }
      // The scheduler re-emits unacknowledged conflict notifications on every
      // flush; only (re)send once per ackTimeout.
      const prior = this.sentConflictNotifs.get(n.id);
      if (!prior) {
        toSend.push(n);
        this.sentConflictNotifs.set(n.id, { n, at: now });
      } else if (now.getTime() - prior.at.getTime() >= this.config.ackTimeoutMs) {
        // Req 5.6: re-send and copy the Team_Lead.
        toSend.push(n);
        if (n.recipientId !== this.teamLeadId) {
          toSend.push({ ...n, id: this.newId() as NotificationId, recipientId: this.teamLeadId });
        }
        this.sentConflictNotifs.set(n.id, { n, at: now });
        this.audit(AuditActionType.NotificationRenotified, {
          affectedTeammates: [n.recipientId],
          detail: `Re-notified ${n.recipientId} about ${n.relatedEntityId}; Team_Lead copied`,
        });
      }
    }

    let sent = 0;
    for (const n of toSend) {
      const teammate = this.d.resolveTeammate(n.recipientId);
      if (!teammate) {
        this.audit(AuditActionType.NotificationFailed, {
          outcome: 'failure',
          affectedTeammates: [n.recipientId],
          detail: `No teammate record for ${n.recipientId}; notification ${n.id} not delivered`,
        });
        continue;
      }
      // NotifDispatch audits each delivery attempt itself (Req 5.3).
      const r = await this.d.dispatch.send(n, teammate);
      if (r.ok) sent += 1;
    }
    return sent;
  }
}

export function createInspectionCycle(deps: InspectionCycleDeps): InspectionCycle {
  return new InspectionCycle(deps);
}
