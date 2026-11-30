# Design Document

## Overview

The Teammate AI Agent is an event-driven autonomous coordinator embedded in a team collaboration platform. It continuously ingests workspace events, maintains an in-memory model of all active Work_Items and Teammates, runs periodic Inspection_Cycles, and emits Notifications and Resolution_Actions in response to detected Conflicts and Cooperation_Opportunities.

The design centres on a **pure core / impure shell** architecture: all business logic (conflict scoring, cooperation matching, resolution proposal) lives in stateless, side-effect-free functions that are easy to test exhaustively. The impure shell handles I/O — workspace polling, notification delivery, audit persistence — and is thin enough to be replaced or mocked without touching the core.

### Key design goals

- **Sub-60-second latency** from workspace event to internal model update (Requirement 1.2).
- **Sub-2-minute conflict detection** for concurrent modifications (Requirement 3.1).
- **At-most-once automated action** for each approved Resolution_Action (Requirement 4.4).
- **Append-only audit** so the Team_Lead can replay any sequence of events (Requirement 6.2).
- **Configurable thresholds** applied within one Inspection_Cycle of change (Requirement 7.2).

---

## Architecture

The system is structured as three concentric layers communicating through an internal **EventBus**:

```
┌─────────────────────────────────────────────────────────────┐
│  Shell (I/O)                                                │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────────┐  │
│  │ WorkspaceSync│  │NotifDispatch │  │  AuditWriter     │  │
│  └──────┬───────┘  └──────┬───────┘  └────────┬─────────┘  │
│         │                 │                   │            │
│  ───────┼─────────────────┼───────────────────┼──────────  │
│                      EventBus                              │
│  ───────┼─────────────────┼───────────────────┼──────────  │
│         │                 │                   │            │
│  ┌──────▼───────────────────────────────────────────────┐  │
│  │  Core (pure)                                         │  │
│  │  WorkItemIndex │ ConflictEngine │ CoopEngine         │  │
│  │  ResolutionEngine │ NotifScheduler │ ConfigStore     │  │
│  └──────────────────────────────────────────────────────┘  │
└─────────────────────────────────────────────────────────────┘
```

### Component responsibilities

| Component | Layer | Responsibility |
|---|---|---|
| `WorkspaceSync` | Shell | Polls / subscribes to workspace data source; emits `WorkItemChanged` events |
| `NotifDispatch` | Shell | Delivers `Notification` payloads to configured channels; handles failover |
| `AuditWriter` | Shell | Appends `AuditEntry` records to the durable append-only store |
| `EventBus` | Shared | In-process pub/sub; synchronous delivery within the agent process |
| `WorkItemIndex` | Core | Maintains the in-memory snapshot of all active Work_Items |
| `ConflictEngine` | Core | Pure functions that classify and score Conflicts from index snapshots |
| `CoopEngine` | Core | Pure functions that identify Cooperation_Opportunities from the index |
| `ResolutionEngine` | Core | Pure functions that propose and validate Resolution_Actions |
| `NotifScheduler` | Core | Accumulates Notifications; flushes urgent ones immediately, batches the rest |
| `ConfigStore` | Core | Validates and stores configuration; exposes typed getters |

### Inspection_Cycle

```
Every <inspection_interval>:
  1. WorkspaceSync.poll() → batch of WorkItemChanged events → WorkItemIndex.apply()
  2. ConflictEngine.evaluate(index.snapshot()) → []Conflict
  3. CoopEngine.evaluate(index.snapshot()) → []CoopOpportunity
  4. ResolutionEngine.proposeAll(newConflicts) → []PendingResolution
  5. NotifScheduler.enqueue(notifications)
  6. AuditWriter.appendAll(auditEntries)
  7. NotifScheduler.flush() → NotifDispatch.send(urgent)
```

### Event flow for a concurrent-edit Conflict

```
WorkspaceSync ──WorkItemChanged──► WorkItemIndex
                                        │
                             snapshot() every <interval>
                                        │
                               ConflictEngine.evaluate()
                                        │ Conflict{type=resource, severity=?}
                               ResolutionEngine.propose()
                                        │ PendingResolution
                               NotifScheduler.enqueue()
                                        │
                 ┌──────────────────────┴──────────────────────┐
              urgent?                                      non-urgent
           immediate flush                            next digest window
                 │                                           │
           NotifDispatch                               NotifDispatch
```

---

## Components and Interfaces

### WorkspaceConnector (Shell)

```typescript
interface WorkspaceConnector {
  /** Subscribe to change events; calls handler within 60 s of each change */
  subscribe(handler: (event: WorkItemEvent) => void): () => void;
  /** One-shot full index for startup or re-enable */
  fetchAll(): Promise<WorkItem[]>;
}
```

Failure handling: exponential back-off starting at 1 s, capped at 30 min; each attempt logged to `AuditWriter`.

### WorkItemIndex (Core)

```typescript
interface WorkItemIndex {
  apply(events: WorkItemEvent[]): void;
  snapshot(): ReadonlyMap<WorkItemId, WorkItem>;
  findByAssignee(id: TeammateId): WorkItem[];
  findByKeywords(terms: string[]): WorkItem[];
  findByArea(area: string): WorkItem[];
}
```

Backed by an in-memory `Map`; thread-safety ensured by processing events in a single async queue.

### ConflictEngine (Core)

```typescript
interface ConflictEngine {
  /** Pure: given a workspace snapshot, return all newly detectable conflicts */
  evaluate(
    snapshot: ReadonlyMap<WorkItemId, WorkItem>,
    existing: ConflictRegistry
  ): Conflict[];
}
```

Three detector sub-functions, each pure:
- `detectConcurrentEdits(snapshot, existing)` — resource conflicts
- `detectDecisionConflicts(snapshot, existing)` — decision conflicts
- `detectDependencyConflicts(snapshot, existing)` — dependency conflicts

### CoopEngine (Core)

```typescript
interface CoopEngine {
  evaluate(
    snapshot: ReadonlyMap<WorkItemId, WorkItem>,
    existing: CoopRegistry
  ): CoopOpportunity[];
}
```

Matching strategy: shared dependency IDs → keyword TF-IDF overlap → codebase path prefix overlap. Results sorted by `estimatedImpact` descending before notification.

### ResolutionEngine (Core)

```typescript
interface ResolutionEngine {
  propose(conflict: Conflict, config: AgentConfig): PendingResolution;
  execute(
    resolution: ApprovedResolution,
    index: WorkItemIndex
  ): ResolutionResult;
}
```

### NotifScheduler (Core)

```typescript
interface NotifScheduler {
  enqueue(notification: Notification): void;
  /** Returns urgent notifications immediately; batches non-urgent for digest */
  flush(now: Date): { immediate: Notification[]; deferred: Notification[] };
}
```

Urgency rule: `severity === "high"` bypasses the digest window and is returned from every `flush` call until acknowledged.

### NotifDispatch (Shell)

```typescript
interface NotifDispatch {
  send(notification: Notification, teammate: Teammate): Promise<DeliveryResult>;
}
```

Delivery order: preferred channel first; on failure, try secondary; both attempts logged via `AuditWriter`.

### AuditWriter (Shell)

```typescript
interface AuditWriter {
  append(entry: AuditEntry): void;
  query(filter: AuditFilter): AuditEntry[];
}
```

`AuditFilter` supports `{ from, to, teammateId, conflictId }`. Query must return within 3 s for 90-day windows (Requirement 6.3).

### ConfigStore (Core)

```typescript
interface ConfigStore {
  get(): AgentConfig;
  update(patch: Partial<AgentConfig>, updatedBy: TeammateId): Result<AgentConfig, ConfigError>;
}
```

`update` validates all values against `CONFIG_BOUNDS` before accepting; returns a typed error on violation.

---

## Data Models

### WorkItem

```typescript
interface WorkItem {
  id: WorkItemId;              // string UUID
  title: string;
  description: string;
  status: 'open' | 'in_progress' | 'closed' | 'blocked';
  assigneeId: TeammateId;
  dependencies: WorkItemId[];
  keywords: string[];          // extracted at index time
  codebaseArea: string;        // e.g., "src/payments"
  lastModifiedAt: Date;
  lastModifiedBy: TeammateId;
  resourceKey: string;         // path/key uniquely identifying the edited resource
}
```

### Conflict

```typescript
interface Conflict {
  id: ConflictId;
  type: 'resource' | 'decision' | 'dependency';
  severity: 'low' | 'medium' | 'high';
  status: 'open' | 'in_resolution' | 'resolved' | 'escalated';
  affectedWorkItems: WorkItemId[];
  affectedTeammates: TeammateId[];
  detectedAt: Date;
  resolvedAt?: Date;
  escalatedAt?: Date;
  escalationDeadline: Date;    // detectedAt + escalationThreshold
}
```

Severity scoring (pure function `scoreSeverity`):
- 1 teammate + non-critical item → `low`
- 2 teammates OR critical item → `medium`
- 3+ teammates OR critical + blocked delivery → `high`

### CoopOpportunity

```typescript
interface CoopOpportunity {
  id: CoopId;
  status: 'open' | 'accepted' | 'dismissed';
  involvedTeammates: TeammateId[];
  relatedWorkItems: WorkItemId[];
  sharedContext: string;       // human-readable explanation
  suggestedAction: string;
  estimatedImpact: number;     // 0–1, higher = more impactful
  detectedAt: Date;
}
```

### PendingResolution / ApprovedResolution

```typescript
interface PendingResolution {
  id: ResolutionId;
  conflictId: ConflictId;
  proposedAction: string;
  requiredApprovers: TeammateId[];
  approvals: TeammateId[];
  status: 'awaiting_approval' | 'approved' | 'rejected' | 'executed' | 'failed';
  createdAt: Date;
}

type ApprovedResolution = PendingResolution & { status: 'approved' };
```

### Notification

```typescript
interface Notification {
  id: NotificationId;
  recipientId: TeammateId;
  subject: 'conflict' | 'cooperation' | 'inactivity' | 'resolution' | 'report';
  severity: 'low' | 'medium' | 'high' | 'info';
  body: string;
  relatedEntityId: string;     // conflictId, coopId, etc.
  createdAt: Date;
  acknowledgedAt?: Date;
  renotifyAfter?: Date;        // set for unacknowledged conflict notifications
}
```

### AuditEntry

```typescript
interface AuditEntry {
  id: AuditId;
  timestamp: Date;
  actionType: AuditActionType;  // enum of all auditable events
  actorId: TeammateId | 'agent';
  affectedWorkItems: WorkItemId[];
  affectedTeammates: TeammateId[];
  conflictId?: ConflictId;
  resolutionId?: ResolutionId;
  outcome: 'success' | 'failure';
  detail: string;
}
```

### AgentConfig

```typescript
interface AgentConfig {
  inspectionIntervalMs: number;      // 60_000–3_600_000 (1–60 min)
  inactivityThresholdMs: number;     // ≥ 1 h
  escalationThresholdMs: number;     // ≥ 1 h, default 48 h
  notifDigestIntervalMs: number;     // ≥ 1 min, default 1 h
  ackTimeoutMs: number;              // ≥ 1 min, default 2 h
}

const CONFIG_BOUNDS: Record<keyof AgentConfig, [number, number]> = {
  inspectionIntervalMs:   [60_000,       3_600_000],
  inactivityThresholdMs:  [3_600_000,    Number.MAX_SAFE_INTEGER],
  escalationThresholdMs:  [3_600_000,    Number.MAX_SAFE_INTEGER],
  notifDigestIntervalMs:  [60_000,       Number.MAX_SAFE_INTEGER],
  ackTimeoutMs:           [60_000,       Number.MAX_SAFE_INTEGER],
};
```

---

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Work_Item event application is idempotent

*For any* `WorkItemEvent`, applying it to `WorkItemIndex` once and then applying it a second time SHALL produce the same index state as applying it once.

**Validates: Requirements 1.2**

---

### Property 2: Inactivity notification covers all stale assignees

*For any* set of Work_Items and any inactivity threshold, every Teammate whose Work_Items all have `lastModifiedAt` older than the threshold SHALL receive exactly one inactivity `Notification` listing those items.

**Validates: Requirements 1.5**

---

### Property 3: Exponential back-off stays within bounds

*For any* retry attempt number N ≥ 1, the computed reconnection delay SHALL equal `min(2^N × 1000, 1_800_000)` milliseconds, never exceeding 30 minutes.

**Validates: Requirements 1.6**

---

### Property 4: Conflict detection covers all three conflict types

*For any* workspace snapshot containing (a) two Work_Items sharing the same `resourceKey` modified by different teammates, (b) two Work_Items with contradictory decision fields, or (c) a Work_Item whose dependency was closed/reassigned without notification, `ConflictEngine.evaluate` SHALL detect a Conflict of the appropriate type (`resource`, `decision`, or `dependency` respectively).

**Validates: Requirements 3.1, 3.2, 3.3**

---

### Property 5: Conflict severity is monotonically non-decreasing with impact

*For any* Conflict, increasing the number of affected Teammates or the criticality score of its Work_Items SHALL NOT decrease the computed `severity` level.

**Validates: Requirements 3.4**

---

### Property 6: Conflict notification contains type, severity, and affected items

*For any* detected Conflict, the generated `Notification` SHALL contain the conflict `type`, `severity`, and all `affectedWorkItems` IDs from that Conflict.

**Validates: Requirements 3.5**

---

### Property 7: Conflict registry status transitions are forward-only

*For any* Conflict, its `status` SHALL only transition forward through the FSM (`open → in_resolution → resolved | escalated`); no backward transition is permitted.

**Validates: Requirements 3.6**

---

### Property 8: Conflicts exceeding escalation threshold are escalated

*For any* Conflict with `detectedAt` earlier than `(now − escalationThreshold)` and `status` not already `resolved`, the resolution engine SHALL transition that Conflict's status to `escalated` and generate a `Notification` to the Team_Lead.

**Validates: Requirements 4.6**

---

### Property 9: Cooperation_Opportunities are ranked by estimated impact

*For any* set of `CoopOpportunity` values returned by `CoopEngine.evaluate`, the list SHALL be ordered with the highest `estimatedImpact` first.

**Validates: Requirements 2.3**

---

### Property 10: Dismissed opportunities are permanently suppressed

*For any* `CoopOpportunity` whose `status` is `"dismissed"`, subsequent calls to `CoopEngine.evaluate` with the same or equivalent workspace snapshot SHALL NOT include that opportunity in the returned list.

**Validates: Requirements 2.4**

---

### Property 11: High-severity notifications bypass the digest window

*For any* `Notification` with `severity === "high"`, `NotifScheduler.flush` SHALL include it in the `immediate` list regardless of when the last digest was sent.

**Validates: Requirements 5.5**

---

### Property 12: Non-urgent notifications are deferred within the digest window

*For any* `Notification` with `severity !== "high"`, `NotifScheduler.flush` SHALL place it in `deferred` (not `immediate`) when the elapsed time since the last digest flush is less than `notifDigestIntervalMs`.

**Validates: Requirements 5.4**

---

### Property 13: Config validation accepts in-bounds values and rejects out-of-bounds values

*For any* `AgentConfig` patch where every field is within its defined bounds, `ConfigStore.update` SHALL succeed and the stored config SHALL reflect the patched values. *For any* patch that sets at least one field outside its bounds, `ConfigStore.update` SHALL return an error and leave the stored config unchanged.

**Validates: Requirements 7.2, 7.3**

---

### Property 14: Audit log is append-only

*For any* sequence of `AuditWriter.append` calls, the entries written in earlier calls SHALL remain byte-for-byte unchanged after subsequent append calls; no entry may be mutated or removed.

**Validates: Requirements 6.1, 6.2**

---

### Property 15: Audit query returns exactly the matching entries

*For any* set of `AuditEntry` records and any `AuditFilter`, `AuditWriter.query` SHALL return exactly the subset of entries that satisfy the filter predicate — no more, no fewer.

**Validates: Requirements 6.3**

---

### Property 16: Line overlap is detected exactly when edited line ranges intersect

*For any* two open Work_Items last changed by different teammates, each with changed line ranges in the same file, `detectLineOverlaps` SHALL report a Conflict of type `overlap` if and only if some range of one intersects some range of the other, and the result SHALL not depend on which item is listed first. The severity of an `overlap` Conflict SHALL never be `low`.

**Validates: Requirements 3.7**

---

### Property 17: Out-of-scope work is detected exactly when its location is outside every listed area

*For any* non-empty list of in-scope paths and any open Work_Item, `detectOutOfScope` SHALL report a Conflict of type `scope` if and only if the item's codebase area or some changed file is neither equal to nor under any listed path. It SHALL report nothing for closed items, for an empty list, or for a Conflict already in the registry, and the result SHALL not depend on item order.

**Validates: Requirements 3.8**

---

### Property 18: A design clash is detected exactly when two links point at the same Figma design

*For any* two open Work_Items last changed by different teammates, `detectDesignClashes` SHALL report a Conflict of type `design` if and only if some Figma link of one has the same file as some link of the other and the two links do not name different frames. The result SHALL not depend on which item is listed first, and nothing SHALL be reported for closed items, items without links, or a Conflict already in the registry.

**Validates: Requirements 3.9**

---

## Error Handling

### Workspace connectivity failure

The `WorkspaceSync` component wraps every polling or subscription call in a try/catch. On failure it:
1. Emits a `ConnectorFailed` event to the `AuditWriter`.
2. Schedules the next retry at `min(2^attempt × 1000ms, 30 × 60 × 1000ms)`.
3. Does not emit any `WorkItemChanged` events during the outage (the index stays frozen).

The `NotifScheduler` accumulates any inactivity/staleness alerts during the outage and delivers them on reconnect.

### Resolution execution failure

If `ResolutionEngine.execute` throws or returns a failure result:
1. The resolution's `status` transitions to `'failed'`.
2. An `AuditEntry` with `outcome: 'failure'` and the error detail is written.
3. The Conflict's `status` transitions to `'escalated'`.
4. The Team_Lead receives an immediate Notification.

### Notification delivery failure

`NotifDispatch.send` retries on the secondary channel if the primary channel returns a non-2xx or throws. Both attempts are logged. If both channels fail, the `AuditEntry` records the double failure; the `NotifScheduler` retains the notification for the next flush.

### Configuration validation failure

`ConfigStore.update` runs `validateBounds` before mutating any state. If validation fails, the function returns `{ ok: false, error: ConfigError }` with a human-readable message listing every out-of-bounds field. The existing config is not modified.

### Agent disable/re-enable

On disable: the inspection loop is cancelled (`clearInterval`); `WorkspaceSync.unsubscribe()` is called; a `DISABLED` audit entry is written. All in-flight resolution approvals are left in `'awaiting_approval'` and resume on re-enable.

On re-enable: `WorkspaceSync.fetchAll()` performs a full re-index before the inspection loop restarts. A `REENABLED` audit entry records the gap period.

---

## Testing Strategy

### Dual approach

Unit tests cover specific examples and edge cases; property tests verify universal invariants across a wide generated input space. The two are complementary: unit tests pin concrete known behaviours, property tests find unexpected edge cases.

### Property-based testing

**Library**: [fast-check](https://fast-check.dev/) — the standard PBT library for TypeScript/JavaScript, integrating with Vitest and Jest without additional setup.

**Configuration**: Each property test runs a minimum of **100 iterations**. Each test is tagged with a comment in the following format:

```
// Feature: teammate-ai-agent, Property <N>: <property_text>
```

**One property-based test per property** in this document (Properties 1–15 above).

**Arbitraries to build** (reusable generators for the test suite):
- `arbWorkItem()` — random `WorkItem` with valid field ranges
- `arbWorkItemEvent()` — random create/update/delete events
- `arbConflict(overrides?)` — random `Conflict` with consistent severity, type, and status
- `arbCoopOpportunity()` — random `CoopOpportunity` with `estimatedImpact` in [0,1]
- `arbAgentConfig(inBounds: boolean)` — config either fully in bounds or with at least one violation
- `arbNotification(severity?: Severity)` — random `Notification` with optional severity override
- `arbPendingResolution()` — random `PendingResolution`
- `arbAuditEntry()` — random `AuditEntry`
- `arbAuditFilter()` — random `AuditFilter` covering all three filter dimensions

### Unit tests

Focus areas:
- `detectConcurrentEdits`: concrete workspace snapshots with known overlapping `resourceKey` values.
- `detectDecisionConflicts`: pairs of Work_Items with contradictory `targetApiVersion` / `dataSchema` fields.
- `detectDependencyConflicts`: reassignment and closure scenarios.
- `scoreSeverity`: boundary inputs at the low/medium and medium/high thresholds.
- `NotifScheduler.flush`: digest window timing with mocked `Date.now`.
- Exponential back-off: verify intervals at attempts 1, 5, 10, and beyond the cap.
- Audit query: time-range, teammate, and conflict-ID filters with known fixture data.

### Integration tests

- End-to-end Inspection_Cycle with an in-memory workspace mock: verify that a concurrent-edit conflict is detected and a notification is enqueued within two cycles.
- Channel failover: primary channel stub returns 500; verify delivery to secondary and that both attempts appear in the audit log.
- Agent disable/re-enable: verify that the inspection loop stops and that `fetchAll` is called on re-enable.

### Test file layout

```
src/
  core/
    workItemIndex.test.ts       # unit + property (Property 1)
    conflictEngine.test.ts      # unit + property (Properties 4, 5, 6, 7, 8)
    coopEngine.test.ts          # unit + property (Properties 9, 10)
    resolutionEngine.test.ts    # unit + examples (severity routing, approval flow)
    notifScheduler.test.ts      # unit + property (Properties 11, 12)
    configStore.test.ts         # unit + property (Property 13)
  shell/
    workspaceSync.test.ts       # integration + property (Property 3)
    notifDispatch.test.ts       # integration (channel routing, failover)
    auditWriter.test.ts         # unit + property (Properties 14, 15)
  agent/
    inspectionCycle.test.ts     # integration (inactivity Property 2, escalation Property 8)
  __arbitraries__/
    index.ts                    # shared fast-check arbitraries
```
