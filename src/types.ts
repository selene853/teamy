/**
 * Shared types, interfaces, enums, and constants for the Teammate AI Agent.
 * All components import from this single file for consistency.
 */

// ---------------------------------------------------------------------------
// Branded ID types
// ---------------------------------------------------------------------------

export type WorkItemId = string & { readonly _brand: 'WorkItemId' };
export type TeammateId = string & { readonly _brand: 'TeammateId' };
export type ConflictId = string & { readonly _brand: 'ConflictId' };
export type CoopId = string & { readonly _brand: 'CoopId' };
export type ResolutionId = string & { readonly _brand: 'ResolutionId' };
export type NotificationId = string & { readonly _brand: 'NotificationId' };
export type AuditId = string & { readonly _brand: 'AuditId' };

// ---------------------------------------------------------------------------
// Core domain models
// ---------------------------------------------------------------------------

/** Inclusive line numbers, [start, end], in the file as it was before the change. */
export type LineRange = readonly [number, number];
export interface ChangedFile {
  filename: string;
  /** Lines this change edits or inserts at, in the base version of the file. Empty when unknown. */
  ranges: LineRange[];
}
/** A Figma file, and optionally one frame in it, that a work item links to. Links only, never design content. */
export interface FigmaRef {
  fileKey: string;
  /** Frame id such as "12:34". Absent when the link points at the whole file. */
  nodeId?: string;
  /** Filled only when a Figma token is set. */
  fileName?: string;
  lastModified?: Date;
}
export interface WorkItem {
  id: WorkItemId;
  title: string;
  description: string;
  status: 'open' | 'in_progress' | 'closed' | 'blocked';
  assigneeId: TeammateId;
  dependencies: WorkItemId[];
  keywords: string[];
  /** e.g. "src/payments" */
  codebaseArea: string;
  lastModifiedAt: Date;
  lastModifiedBy: TeammateId;
  /** Path/key uniquely identifying the edited resource */
  resourceKey: string;
  /** Files this item changes and which lines. Only filled when the source can provide it (GitHub with a token). */
  changedFiles?: ChangedFile[];
  /** Figma files this item links to in its description. Only filled by sources that can read links (GitHub). */
  figmaRefs?: FigmaRef[];
  /** Tag of the source this item came from, set only when several sources run at once (see shell/multiSource.ts). */
  source?: string;
}

/** Every conflict type the agent can detect. Add the id here and register a definition in core/conflictTypes.ts. */
export type ConflictType = 'resource' | 'decision' | 'dependency' | 'overlap' | 'scope' | 'design';
export interface Conflict {
  id: ConflictId;
  type: ConflictType;
  severity: 'low' | 'medium' | 'high';
  status: 'open' | 'in_resolution' | 'resolved' | 'escalated';
  affectedWorkItems: WorkItemId[];
  affectedTeammates: TeammateId[];
  detectedAt: Date;
  resolvedAt?: Date;
  escalatedAt?: Date;
  /** detectedAt + escalationThreshold */
  escalationDeadline: Date;
}

export interface CoopOpportunity {
  id: CoopId;
  status: 'open' | 'accepted' | 'dismissed';
  involvedTeammates: TeammateId[];
  relatedWorkItems: WorkItemId[];
  /** Human-readable explanation of the shared context */
  sharedContext: string;
  suggestedAction: string;
  /** 0–1; higher means more impactful */
  estimatedImpact: number;
  detectedAt: Date;
}

export interface PendingResolution {
  id: ResolutionId;
  conflictId: ConflictId;
  proposedAction: string;
  requiredApprovers: TeammateId[];
  approvals: TeammateId[];
  status: 'awaiting_approval' | 'approved' | 'rejected' | 'executed' | 'failed';
  createdAt: Date;
  /** Work_Items from the originating Conflict; needed by execute() to apply changes. */
  affectedWorkItems: WorkItemId[];
}

export type ApprovedResolution = PendingResolution & { status: 'approved' };

export interface Notification {
  id: NotificationId;
  recipientId: TeammateId;
  subject: 'conflict' | 'cooperation' | 'inactivity' | 'resolution' | 'report';
  severity: 'low' | 'medium' | 'high' | 'info';
  body: string;
  relatedEntityId: string;
  createdAt: Date;
  acknowledgedAt?: Date;
  renotifyAfter?: Date;
}

// ---------------------------------------------------------------------------
// AuditActionType enum
// ---------------------------------------------------------------------------

export enum AuditActionType {
  // Work item lifecycle
  WorkItemIndexed = 'WorkItemIndexed',
  WorkItemDeleted = 'WorkItemDeleted',

  // Conflict lifecycle
  ConflictDetected = 'ConflictDetected',
  ConflictStatusUpdated = 'ConflictStatusUpdated',
  ConflictEscalated = 'ConflictEscalated',
  ConflictResolved = 'ConflictResolved',

  // Resolution lifecycle
  ResolutionProposed = 'ResolutionProposed',
  ResolutionApproved = 'ResolutionApproved',
  ResolutionRejected = 'ResolutionRejected',
  ResolutionExecuted = 'ResolutionExecuted',
  ResolutionFailed = 'ResolutionFailed',

  // Cooperation lifecycle
  CoopOpportunityDetected = 'CoopOpportunityDetected',
  CoopOpportunityDismissed = 'CoopOpportunityDismissed',
  CoopOpportunityAccepted = 'CoopOpportunityAccepted',
  CoopSummaryGenerated = 'CoopSummaryGenerated',

  // Notification delivery
  NotificationSent = 'NotificationSent',
  NotificationFailed = 'NotificationFailed',
  NotificationRenotified = 'NotificationRenotified',

  // Configuration
  ConfigUpdated = 'ConfigUpdated',
  TeamLeadOverride = 'TeamLeadOverride',

  // Agent control
  AgentDisabled = 'AgentDisabled',
  AgentReenabled = 'AgentReenabled',

  // Workspace connectivity
  WorkspaceSyncFailure = 'WorkspaceSyncFailure',
  WorkspaceSyncReconnected = 'WorkspaceSyncReconnected',
}

export interface AuditEntry {
  id: AuditId;
  timestamp: Date;
  actionType: AuditActionType;
  actorId: TeammateId | 'agent';
  affectedWorkItems: WorkItemId[];
  affectedTeammates: TeammateId[];
  conflictId?: ConflictId;
  resolutionId?: ResolutionId;
  outcome: 'success' | 'failure';
  detail: string;
}

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

export interface AgentConfig {
  /** Inspection cycle interval in ms. Range: 1 min – 60 min */
  inspectionIntervalMs: number;
  /** Inactivity threshold in ms. Must be ≥ 1 h */
  inactivityThresholdMs: number;
  /** Escalation threshold in ms. Must be ≥ 1 h, default 48 h */
  escalationThresholdMs: number;
  /** Notification digest interval in ms. Must be ≥ 1 min, default 1 h */
  notifDigestIntervalMs: number;
  /** Acknowledgement timeout in ms. Must be ≥ 1 min, default 2 h */
  ackTimeoutMs: number;
}

/** Inclusive [min, max] bounds for each AgentConfig field. */
export const CONFIG_BOUNDS: Record<keyof AgentConfig, [number, number]> = {
  inspectionIntervalMs:  [60_000,      3_600_000],
  inactivityThresholdMs: [3_600_000,   Number.MAX_SAFE_INTEGER],
  escalationThresholdMs: [3_600_000,   Number.MAX_SAFE_INTEGER],
  notifDigestIntervalMs: [60_000,      Number.MAX_SAFE_INTEGER],
  ackTimeoutMs:          [60_000,      Number.MAX_SAFE_INTEGER],
};

export const DEFAULT_CONFIG: AgentConfig = {
  inspectionIntervalMs:  5 * 60_000,         // 5 minutes
  inactivityThresholdMs: 24 * 3_600_000,     // 24 hours
  escalationThresholdMs: 48 * 3_600_000,     // 48 hours
  notifDigestIntervalMs: 1  * 3_600_000,     // 1 hour
  ackTimeoutMs:          2  * 3_600_000,     // 2 hours
};

// ---------------------------------------------------------------------------
// Registry types
// ---------------------------------------------------------------------------

export type ConflictRegistry = ReadonlyMap<ConflictId, Conflict>;
export type CoopRegistry = ReadonlyMap<CoopId, CoopOpportunity>;

// ---------------------------------------------------------------------------
// Result / Error types
// ---------------------------------------------------------------------------

export type Result<T, E> = { ok: true; value: T } | { ok: false; error: E };

export interface ConfigError {
  message: string;
  invalidFields: Array<{
    field: keyof AgentConfig;
    value: number;
    bounds: [number, number];
  }>;
}

// ---------------------------------------------------------------------------
// WorkItem events (used by WorkItemIndex)
// ---------------------------------------------------------------------------

export type WorkItemEvent =
  | { type: 'created'; item: WorkItem }
  | { type: 'updated'; item: WorkItem }
  | { type: 'deleted'; id: WorkItemId };

// ---------------------------------------------------------------------------
// Teammate
// ---------------------------------------------------------------------------

export interface Teammate {
  id: TeammateId;
  name: string;
  preferredChannel: 'in_app' | 'email' | 'webhook';
  secondaryChannel?: 'in_app' | 'email' | 'webhook';
  role: 'teammate' | 'team_lead';
}

// ---------------------------------------------------------------------------
// AuditFilter (used by AuditWriter)
// ---------------------------------------------------------------------------

export interface AuditFilter {
  /** Lower bound on entry timestamp (inclusive). */
  from?: Date;
  /** Upper bound on entry timestamp (inclusive). */
  to?: Date;
  /** Match entries where actorId equals this ID or affectedTeammates includes it. */
  teammateId?: TeammateId;
  /** Match entries where conflictId equals this value. */
  conflictId?: ConflictId;
}

// ---------------------------------------------------------------------------
// Delivery result (used by NotifDispatch)
// ---------------------------------------------------------------------------

export type DeliveryResult = { ok: true } | { ok: false; error: string };

// ---------------------------------------------------------------------------
// ResolutionResult (used by ResolutionEngine)
// ---------------------------------------------------------------------------

export type ResolutionResult =
  | { ok: true; updatedItems: WorkItemId[] }
  | { ok: false; error: string };
