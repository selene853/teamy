/** Shapes of the JSON returned by the demo API (dates arrive as ISO strings). */
export type Severity = 'low' | 'medium' | 'high';

export interface Teammate {
  id: string;
  name: string;
  role: 'teammate' | 'team_lead';
}

export interface WorkItem {
  id: string;
  title: string;
  status: 'open' | 'in_progress' | 'closed' | 'blocked';
  assigneeId: string;
  dependencies: string[];
  keywords: string[];
  codebaseArea: string;
  resourceKey: string;
  lastModifiedAt: string;
  lastModifiedBy: string;
}

export interface Resolution {
  id: string;
  conflictId: string;
  proposedAction: string;
  requiredApprovers: string[];
  approvals: string[];
  status: 'awaiting_approval' | 'approved' | 'rejected' | 'executed' | 'failed';
  createdAt: string;
}

export interface Conflict {
  id: string;
  type: string;
  /** Computed by the server from the conflict type registry. */
  typeLabel: string;
  title: string;
  finding: string;
  severity: Severity;
  status: 'open' | 'in_resolution' | 'resolved' | 'escalated';
  affectedWorkItems: string[];
  affectedTeammates: string[];
  detectedAt: string;
  resolvedAt?: string;
  escalatedAt?: string;
  escalationDeadline: string;
  resolution: Resolution | null;
}

export interface Opportunity {
  id: string;
  status: 'open' | 'accepted' | 'dismissed';
  involvedTeammates: string[];
  relatedWorkItems: string[];
  sharedContext: string;
  suggestedAction: string;
  estimatedImpact: number;
  detectedAt: string;
}

export interface AppNotification {
  id: string;
  recipientId: string;
  subject: 'conflict' | 'cooperation' | 'inactivity' | 'resolution' | 'report';
  severity: Severity | 'info';
  body: string;
  relatedEntityId: string;
  createdAt: string;
}

export interface AuditEntry {
  id: string;
  timestamp: string;
  actionType: string;
  actorId: string;
  affectedWorkItems: string[];
  affectedTeammates: string[];
  conflictId?: string;
  resolutionId?: string;
  outcome: 'success' | 'failure';
  detail: string;
}

export interface AgentConfig {
  inspectionIntervalMs: number;
  inactivityThresholdMs: number;
  escalationThresholdMs: number;
  notifDigestIntervalMs: number;
  ackTimeoutMs: number;
}

export interface ConflictTypeInfo {
  id: string;
  origin: 'built-in' | 'custom';
  name: string;
  label: string;
  summary: string;
  flags: string;
  evidence: string;
  action: string;
}

export interface ConnectedSource {
  kind: 'github' | 'figma' | 'gitlab';
  tag: string;
  label: string;
  ok: boolean;
  error?: string;
  lastSyncAt?: string;
}
export interface AppState {
  conflictTypes: ConflictTypeInfo[];
  now: string;
  source: { kind: 'demo' | 'github' | 'figma' | 'gitlab' | 'multi'; label: string };
  /** Every connected platform. Empty on demo data. */
  sources: ConnectedSource[];
  agent: {
    enabled: boolean;
    lastRunAt: string | null;
    nextRunAt: string | null;
    lastReport: {
      newConflicts: number;
      newOpportunities: number;
      escalated: number;
      dispatched: number;
      pollFailed: boolean;
      skipped: string | null;
    } | null;
  };
  teamLeadId: string;
  teammates: Teammate[];
  workItems: WorkItem[];
  conflicts: Conflict[];
  opportunities: Opportunity[];
  notifications: AppNotification[];
  audit: AuditEntry[];
  config: AgentConfig;
  configBounds: Record<keyof AgentConfig, [number, number]>;
}

export interface AssistantAction {
  label: string;
  kind: 'notify';
  teammateId: string;
  text: string;
  relatedEntityId: string;
}

export interface AssistantReply {
  answer: string;
  actions: AssistantAction[];
  suggestions: string[];
}
