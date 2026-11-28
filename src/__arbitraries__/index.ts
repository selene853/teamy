/**
 * Shared fast-check arbitraries for the Teammate AI Agent test suite.
 *
 * // Feature: teammate-ai-agent
 */
import * as fc from 'fast-check';
import {
  AgentConfig,
  AuditActionType,
  AuditEntry,
  AuditFilter,
  AuditId,
  CONFIG_BOUNDS,
  Conflict,
  ConflictId,
  CoopId,
  CoopOpportunity,
  Notification,
  NotificationId,
  PendingResolution,
  ResolutionId,
  Teammate,
  TeammateId,
  WorkItem,
  WorkItemEvent,
  WorkItemId,
} from '../types';

// ---------------------------------------------------------------------------
// Primitives
// ---------------------------------------------------------------------------

const arbDate = (): fc.Arbitrary<Date> =>
  fc.date({
    min: new Date('2020-01-01T00:00:00Z'),
    max: new Date('2030-01-01T00:00:00Z'),
    noInvalidDate: true,
  });

export const arbWorkItemId = (): fc.Arbitrary<WorkItemId> =>
  fc.uuid().map((s) => s as WorkItemId);
export const arbTeammateId = (): fc.Arbitrary<TeammateId> =>
  fc.uuid().map((s) => s as TeammateId);
const arbConflictId = (): fc.Arbitrary<ConflictId> => fc.uuid().map((s) => s as ConflictId);

const arbSeverity3 = (): fc.Arbitrary<'low' | 'medium' | 'high'> =>
  fc.constantFrom('low' as const, 'medium' as const, 'high' as const);

const word = (): fc.Arbitrary<string> => fc.stringMatching(/^[a-z]{3,10}$/);

// ---------------------------------------------------------------------------
// Domain arbitraries
// ---------------------------------------------------------------------------

export const arbWorkItem = (): fc.Arbitrary<WorkItem> =>
  fc.record({
    id: arbWorkItemId(),
    title: fc.string({ minLength: 1, maxLength: 40 }),
    description: fc.string({ maxLength: 100 }),
    status: fc.constantFrom(
      'open' as const,
      'in_progress' as const,
      'closed' as const,
      'blocked' as const,
    ),
    assigneeId: arbTeammateId(),
    dependencies: fc.array(arbWorkItemId(), { maxLength: 3 }),
    keywords: fc.array(word(), { maxLength: 5 }),
    codebaseArea: fc.constantFrom('src/payments', 'src/auth', 'src/ui', 'src/core'),
    lastModifiedAt: arbDate(),
    lastModifiedBy: arbTeammateId(),
    resourceKey: fc.constantFrom('a.ts', 'b.ts', 'c.ts', 'd.ts').map((f) => `src/${f}`),
  });

export const arbWorkItemEvent = (): fc.Arbitrary<WorkItemEvent> =>
  fc.oneof(
    arbWorkItem().map((item): WorkItemEvent => ({ type: 'created', item })),
    arbWorkItem().map((item): WorkItemEvent => ({ type: 'updated', item })),
    arbWorkItemId().map((id): WorkItemEvent => ({ type: 'deleted', id })),
  );

export const arbTeammate = (): fc.Arbitrary<Teammate> => {
  const channel = fc.constantFrom('in_app' as const, 'email' as const, 'webhook' as const);
  return fc.record(
    {
      id: arbTeammateId(),
      name: fc.string({ minLength: 1, maxLength: 20 }),
      preferredChannel: channel,
      secondaryChannel: channel,
      role: fc.constantFrom('teammate' as const, 'team_lead' as const),
    },
    { requiredKeys: ['id', 'name', 'preferredChannel', 'role'] },
  );
};

/** Conflict with consistent dates and status-dependent timestamps. */
export const arbConflict = (overrides: Partial<Conflict> = {}): fc.Arbitrary<Conflict> =>
  fc
    .record({
      id: arbConflictId(),
      type: fc.constantFrom('resource' as const, 'decision' as const, 'dependency' as const),
      severity: arbSeverity3(),
      status: fc.constantFrom(
        'open' as const,
        'in_resolution' as const,
        'resolved' as const,
        'escalated' as const,
      ),
      affectedWorkItems: fc.array(arbWorkItemId(), { minLength: 1, maxLength: 4 }),
      affectedTeammates: fc.array(arbTeammateId(), { minLength: 1, maxLength: 4 }),
      detectedAt: arbDate(),
      escalationOffsetMs: fc.integer({
        min: CONFIG_BOUNDS.escalationThresholdMs[0],
        max: 30 * 24 * 3_600_000,
      }),
      closeOffsetMs: fc.integer({ min: 0, max: 7 * 24 * 3_600_000 }),
    })
    .map(({ escalationOffsetMs, closeOffsetMs, ...c }) => {
      const conflict: Conflict = {
        ...c,
        escalationDeadline: new Date(c.detectedAt.getTime() + escalationOffsetMs),
      };
      const later = new Date(c.detectedAt.getTime() + closeOffsetMs);
      if (c.status === 'resolved') conflict.resolvedAt = later;
      if (c.status === 'escalated') conflict.escalatedAt = later;
      return { ...conflict, ...overrides };
    });

export const arbCoopOpportunity = (): fc.Arbitrary<CoopOpportunity> =>
  fc.record({
    id: fc.uuid().map((s) => s as CoopId),
    status: fc.constantFrom('open' as const, 'accepted' as const, 'dismissed' as const),
    involvedTeammates: fc.array(arbTeammateId(), { minLength: 2, maxLength: 4 }),
    relatedWorkItems: fc.array(arbWorkItemId(), { minLength: 1, maxLength: 4 }),
    sharedContext: fc.string({ minLength: 1, maxLength: 60 }),
    suggestedAction: fc.string({ minLength: 1, maxLength: 60 }),
    estimatedImpact: fc.double({ min: 0, max: 1, noNaN: true }),
    detectedAt: arbDate(),
  });

export const arbNotification = (
  severity?: Notification['severity'],
): fc.Arbitrary<Notification> =>
  fc.record({
    id: fc.uuid().map((s) => s as NotificationId),
    recipientId: arbTeammateId(),
    subject: fc.constantFrom(
      'conflict' as const,
      'cooperation' as const,
      'inactivity' as const,
      'resolution' as const,
      'report' as const,
    ),
    severity:
      severity !== undefined
        ? fc.constant(severity)
        : fc.constantFrom('low' as const, 'medium' as const, 'high' as const, 'info' as const),
    body: fc.string({ maxLength: 80 }),
    relatedEntityId: fc.uuid(),
    createdAt: arbDate(),
  });

export const arbPendingResolution = (): fc.Arbitrary<PendingResolution> =>
  fc.record({
    id: fc.uuid().map((s) => s as ResolutionId),
    conflictId: arbConflictId(),
    proposedAction: fc.string({ minLength: 1, maxLength: 60 }),
    requiredApprovers: fc.array(arbTeammateId(), { minLength: 1, maxLength: 3 }),
    approvals: fc.constant<TeammateId[]>([]),
    status: fc.constantFrom(
      'awaiting_approval' as const,
      'approved' as const,
      'rejected' as const,
      'executed' as const,
      'failed' as const,
    ),
    createdAt: arbDate(),
    affectedWorkItems: fc.array(arbWorkItemId(), { minLength: 1, maxLength: 4 }),
  });

export const arbAuditEntry = (): fc.Arbitrary<AuditEntry> =>
  fc.record(
    {
      id: fc.uuid().map((s) => s as AuditId),
      timestamp: arbDate(),
      actionType: fc.constantFrom(...Object.values(AuditActionType)),
      actorId: fc.oneof(arbTeammateId(), fc.constant('agent' as const)),
      affectedWorkItems: fc.array(arbWorkItemId(), { maxLength: 3 }),
      affectedTeammates: fc.array(arbTeammateId(), { maxLength: 3 }),
      conflictId: arbConflictId(),
      resolutionId: fc.uuid().map((s) => s as ResolutionId),
      outcome: fc.constantFrom('success' as const, 'failure' as const),
      detail: fc.string({ maxLength: 60 }),
    },
    {
      requiredKeys: [
        'id',
        'timestamp',
        'actionType',
        'actorId',
        'affectedWorkItems',
        'affectedTeammates',
        'outcome',
        'detail',
      ],
    },
  );

/** Filter with any subset of the four dimensions; `from <= to` when both present. */
export const arbAuditFilter = (): fc.Arbitrary<AuditFilter> =>
  fc
    .record(
      {
        from: arbDate(),
        to: arbDate(),
        teammateId: arbTeammateId(),
        conflictId: arbConflictId(),
      },
      { requiredKeys: [] },
    )
    .map((f) => {
      if (f.from && f.to && f.from > f.to) return { ...f, from: f.to, to: f.from };
      return f;
    });

/**
 * Config either fully within CONFIG_BOUNDS (`inBounds = true`) or with at least
 * one field outside its bounds (`inBounds = false`).
 */
export const arbAgentConfig = (inBounds = true): fc.Arbitrary<AgentConfig> => {
  const keys = Object.keys(CONFIG_BOUNDS) as Array<keyof AgentConfig>;
  const inRange = (k: keyof AgentConfig): fc.Arbitrary<number> => {
    const [min, max] = CONFIG_BOUNDS[k];
    return fc.integer({ min, max: Math.min(max, 10_000_000_000) });
  };
  const valid = fc.record(
    Object.fromEntries(keys.map((k) => [k, inRange(k)])) as {
      [K in keyof AgentConfig]: fc.Arbitrary<number>;
    },
  );
  if (inBounds) return valid;

  // Pick a field and replace it with an out-of-bounds value.
  const violation = (k: keyof AgentConfig): fc.Arbitrary<number> => {
    const [min, max] = CONFIG_BOUNDS[k];
    const below = fc.integer({ min: -1_000_000, max: min - 1 });
    if (max >= Number.MAX_SAFE_INTEGER) return below;
    return fc.oneof(below, fc.integer({ min: max + 1, max: max + 1_000_000 }));
  };
  return fc
    .tuple(valid, fc.constantFrom(...keys))
    .chain(([cfg, key]) => violation(key).map((v) => ({ ...cfg, [key]: v })));
};

/** A workspace snapshot map keyed by WorkItem id (as produced by WorkItemIndex.snapshot()). */
export const arbWorkspaceSnapshot = (
  opts: { minLength?: number; maxLength?: number } = {},
): fc.Arbitrary<ReadonlyMap<WorkItemId, WorkItem>> =>
  fc
    .array(arbWorkItem(), { minLength: opts.minLength ?? 0, maxLength: opts.maxLength ?? 8 })
    .map((items) => new Map(items.map((i) => [i.id, i] as [WorkItemId, WorkItem])));
