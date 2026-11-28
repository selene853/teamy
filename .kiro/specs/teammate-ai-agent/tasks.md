# Implementation Plan: Teammate AI Agent

## Overview

Implement the Teammate AI Agent as a TypeScript project using a pure core / impure shell architecture. The core contains all business logic in stateless, side-effect-free functions; the shell handles I/O (workspace polling, notification delivery, audit persistence). An internal EventBus connects both layers. The implementation follows the Inspection_Cycle model: poll workspace → detect conflicts and cooperation opportunities → propose resolutions → schedule and dispatch notifications → write audit entries.

## Tasks

- [x] 1. Set up project structure, shared types, and EventBus
  - Create the directory layout: `src/core/`, `src/shell/`, `src/agent/`, `src/__arbitraries__/`
  - Define all TypeScript interfaces and types: `WorkItem`, `Conflict`, `CoopOpportunity`, `PendingResolution`, `ApprovedResolution`, `Notification`, `AuditEntry`, `AgentConfig`, and all ID branded types
  - Define `CONFIG_BOUNDS` constant and `AuditActionType` enum
  - Implement the in-process synchronous `EventBus` (pub/sub with typed events)
  - Set up Vitest and fast-check as the testing framework
  - _Requirements: 1.1, 3.6, 4.7, 6.1, 7.1_

- [x] 2. Implement WorkItemIndex
  - [x] 2.1 Implement `WorkItemIndex` backed by an in-memory `Map` with a single async event queue
    - Implement `apply(events)`, `snapshot()`, `findByAssignee()`, `findByKeywords()`, `findByArea()`
    - Ensure applying the same event twice leaves the index unchanged (idempotency)
    - _Requirements: 1.2, 1.3_

  - [ ]* 2.2 Write property test for WorkItemIndex idempotency (Property 1)
    - **Property 1: Work_Item event application is idempotent**
    - Use `arbWorkItemEvent()` arbitrary; apply each event twice and assert snapshot equality
    - **Validates: Requirements 1.2**

  - [ ]* 2.3 Write unit tests for WorkItemIndex
    - Test create, update, delete events; test `findByAssignee`, `findByKeywords`, `findByArea`
    - _Requirements: 1.2, 1.3_

- [x] 3. Implement ConfigStore
  - [x] 3.1 Implement `ConfigStore` with `get()` and `update()` methods
    - Implement `validateBounds` using `CONFIG_BOUNDS`; `update` must be atomic (no partial writes)
    - Return typed `ConfigError` listing every out-of-bounds field on failure
    - _Requirements: 7.1, 7.2, 7.3_

  - [ ]* 3.2 Write property test for ConfigStore validation (Property 13)
    - **Property 13: Config validation accepts in-bounds values and rejects out-of-bounds values**
    - Use `arbAgentConfig(inBounds: true)` and `arbAgentConfig(inBounds: false)` arbitraries
    - **Validates: Requirements 7.2, 7.3**

  - [ ]* 3.3 Write unit tests for ConfigStore
    - Test boundary values for each field; test partial patches; test error messages
    - _Requirements: 7.1, 7.2, 7.3_

- [x] 4. Checkpoint — Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 5. Implement ConflictEngine
  - [x] 5.1 Implement `detectConcurrentEdits`, `detectDecisionConflicts`, `detectDependencyConflicts` pure sub-functions
    - Implement `scoreSeverity` pure function with the three severity tiers
    - Compose into `ConflictEngine.evaluate(snapshot, existing): Conflict[]`
    - _Requirements: 3.1, 3.2, 3.3, 3.4_

  - [ ]* 5.2 Write property test for conflict type coverage (Property 4)
    - **Property 4: Conflict detection covers all three conflict types**
    - Use `arbWorkItem()` to generate snapshots with known overlapping `resourceKey`, contradictory fields, and closed dependencies
    - **Validates: Requirements 3.1, 3.2, 3.3**

  - [ ]* 5.3 Write property test for severity monotonicity (Property 5)
    - **Property 5: Conflict severity is monotonically non-decreasing with impact**
    - Generate conflicts with increasing teammate counts and criticality scores
    - **Validates: Requirements 3.4**

  - [ ]* 5.4 Write property test for conflict notification content (Property 6)
    - **Property 6: Conflict notification contains type, severity, and affected items**
    - Assert generated `Notification` from each `Conflict` includes required fields
    - **Validates: Requirements 3.5**

  - [ ]* 5.5 Write property test for status forward-only transitions (Property 7)
    - **Property 7: Conflict registry status transitions are forward-only**
    - Attempt all possible status transitions; assert only forward moves are accepted
    - **Validates: Requirements 3.6**

  - [ ]* 5.6 Write unit tests for ConflictEngine
    - Concrete snapshots for each detector; boundary inputs for `scoreSeverity`
    - _Requirements: 3.1, 3.2, 3.3, 3.4_

- [x] 6. Implement CoopEngine
  - [x] 6.1 Implement `CoopEngine.evaluate(snapshot, existing): CoopOpportunity[]`
    - Matching pipeline: shared dependency IDs → keyword TF-IDF overlap → codebase path prefix
    - Sort results by `estimatedImpact` descending
    - Skip opportunities whose `status` is `"dismissed"` in `existing`
    - _Requirements: 2.1, 2.3, 2.4_

  - [ ]* 6.2 Write property test for cooperation ranking (Property 9)
    - **Property 9: Cooperation_Opportunities are ranked by estimated impact**
    - Use `arbCoopOpportunity()` to generate lists; assert returned list is sorted descending
    - **Validates: Requirements 2.3**

  - [ ]* 6.3 Write property test for dismissed opportunity suppression (Property 10)
    - **Property 10: Dismissed opportunities are permanently suppressed**
    - Mark a generated opportunity as `"dismissed"` in the registry; assert it never reappears
    - **Validates: Requirements 2.4**

  - [ ]* 6.4 Write unit tests for CoopEngine
    - Concrete snapshots for each matching strategy; dismissal and acceptance flows
    - _Requirements: 2.1, 2.3, 2.4, 2.5_

- [x] 7. Implement ResolutionEngine
  - [x] 7.1 Implement `ResolutionEngine.propose(conflict, config): PendingResolution`
    - Route low/medium/high severity to correct approval flow per Requirements 4.1–4.3
    - Implement `ResolutionEngine.execute(resolution, index): ResolutionResult`
    - Enforce at-most-once execution guard on each `ApprovedResolution`
    - _Requirements: 4.1, 4.2, 4.3, 4.4_

  - [ ]* 7.2 Write property test for escalation on threshold breach (Property 8)
    - **Property 8: Conflicts exceeding escalation threshold are escalated**
    - Generate conflicts with `detectedAt` older than `escalationThresholdMs`; assert status becomes `"escalated"` and Team_Lead notification is generated
    - **Validates: Requirements 4.6**

  - [ ]* 7.3 Write unit tests for ResolutionEngine
    - Severity routing (low/medium/high); approval flow; execution failure path; at-most-once guard
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.7_

- [x] 8. Checkpoint — Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 9. Implement NotifScheduler
  - [x] 9.1 Implement `NotifScheduler` with `enqueue(notification)` and `flush(now): { immediate, deferred }`
    - High-severity notifications always returned in `immediate`
    - Non-urgent notifications deferred when elapsed time since last digest < `notifDigestIntervalMs`
    - Retain unacknowledged conflict notifications; set `renotifyAfter` per `ackTimeoutMs`
    - _Requirements: 5.4, 5.5, 5.6_

  - [ ]* 9.2 Write property test for high-severity bypass (Property 11)
    - **Property 11: High-severity notifications bypass the digest window**
    - Use `arbNotification(severity: "high")`; assert always in `immediate` list
    - **Validates: Requirements 5.5**

  - [ ]* 9.3 Write property test for non-urgent deferral (Property 12)
    - **Property 12: Non-urgent notifications are deferred within the digest window**
    - Use `arbNotification()` filtered to non-high severity; assert placed in `deferred` within window
    - **Validates: Requirements 5.4**

  - [ ]* 9.4 Write unit tests for NotifScheduler
    - Digest window boundary timing with mocked `Date.now`; re-notify after ack timeout
    - _Requirements: 5.4, 5.5, 5.6_

- [x] 10. Implement AuditWriter
  - [x] 10.1 Implement `AuditWriter` with `append(entry)` and `query(filter): AuditEntry[]`
    - Append-only in-memory store (or file-backed); entries are never mutated or deleted
    - Support `AuditFilter` by `{ from, to, teammateId, conflictId }`
    - _Requirements: 6.1, 6.2, 6.3, 6.4_

  - [ ]* 10.2 Write property test for append-only guarantee (Property 14)
    - **Property 14: Audit log is append-only**
    - Append a sequence of entries; assert earlier entries remain byte-for-byte unchanged
    - **Validates: Requirements 6.1, 6.2**

  - [ ]* 10.3 Write property test for exact query results (Property 15)
    - **Property 15: Audit query returns exactly the matching entries**
    - Use `arbAuditEntry()` and `arbAuditFilter()`; assert query result equals filter predicate applied to full log
    - **Validates: Requirements 6.3**

  - [ ]* 10.4 Write unit tests for AuditWriter
    - Time-range, teammate, and conflict-ID filters with known fixture data
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5_

- [x] 11. Implement WorkspaceSync (Shell)
  - [x] 11.1 Implement `WorkspaceSync` wrapping `WorkspaceConnector`
    - On failure: log to `AuditWriter`, schedule retry at `min(2^N × 1000ms, 1_800_000ms)`
    - Emit `WorkItemChanged` events to the `EventBus` within 60 s of each workspace change
    - Implement `fetchAll()` for startup and re-enable full re-index
    - _Requirements: 1.1, 1.2, 1.6_

  - [ ]* 11.2 Write property test for exponential back-off bounds (Property 3)
    - **Property 3: Exponential back-off stays within bounds**
    - For N in 1..50, assert `min(2^N × 1000, 1_800_000)` matches computed delay; never exceeds 30 min
    - **Validates: Requirements 1.6**

  - [ ]* 11.3 Write integration tests for WorkspaceSync
    - Connectivity failure → back-off → reconnect sequence; verify audit entries written
    - _Requirements: 1.2, 1.6_

- [x] 12. Implement NotifDispatch (Shell)
  - [x] 12.1 Implement `NotifDispatch.send(notification, teammate)` with primary/secondary channel failover
    - Deliver to preferred channel first; on failure attempt secondary channel
    - Log both attempts via `AuditWriter`; retain notification in scheduler on double failure
    - _Requirements: 5.1, 5.2, 5.3_

  - [ ]* 12.2 Write integration tests for NotifDispatch
    - Primary channel 500 → delivery to secondary; both attempts in audit log; double failure retention
    - _Requirements: 5.1, 5.2, 5.3_

- [x] 13. Checkpoint — Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 14. Implement shared fast-check arbitraries
  - Create `src/__arbitraries__/index.ts` with all reusable arbitraries:
    - `arbWorkItem()`, `arbWorkItemEvent()`, `arbConflict(overrides?)`, `arbCoopOpportunity()`
    - `arbAgentConfig(inBounds)`, `arbNotification(severity?)`, `arbPendingResolution()`
    - `arbAuditEntry()`, `arbAuditFilter()`
  - Each arbitrary tagged with `// Feature: teammate-ai-agent` comment
  - _Requirements: (testing infrastructure for all requirements)_

- [x] 15. Implement the Inspection_Cycle orchestrator
  - [x] 15.1 Implement `InspectionCycle` class that wires all core components together
    - Execute the 7-step cycle: poll → index → conflict eval → coop eval → resolve proposals → enqueue notifications → flush + dispatch
    - Use `setInterval` with `inspectionIntervalMs` from `ConfigStore`
    - Implement disable (cancel interval, unsubscribe) and re-enable (fetchAll, restart loop) paths
    - Write `DISABLED` / `REENABLED` audit entries
    - _Requirements: 1.3, 1.4, 1.5, 2.1, 2.2, 3.1, 3.5, 4.1, 4.4, 7.4, 7.5_

  - [x] 15.2 Implement inactivity detection inside the Inspection_Cycle
    - During each cycle, identify assignees whose Work_Items all have `lastModifiedAt` older than `inactivityThresholdMs`
    - Enqueue one inactivity `Notification` per stale assignee listing the stale items
    - _Requirements: 1.5_

  - [ ]* 15.3 Write property test for inactivity notification coverage (Property 2)
    - **Property 2: Inactivity notification covers all stale assignees**
    - Use `arbWorkItem()` to build snapshots with configurable `lastModifiedAt` age; assert every stale assignee gets exactly one notification
    - **Validates: Requirements 1.5**

  - [ ]* 15.4 Write integration test for end-to-end Inspection_Cycle
    - In-memory workspace mock; verify concurrent-edit conflict detected and notification enqueued within two cycles
    - Verify disable stops the loop and re-enable calls `fetchAll`
    - _Requirements: 1.3, 1.4, 7.4, 7.5_

- [x] 16. Implement weekly Cooperation_Summary report generation
  - Add a scheduled job (or on-demand method) that aggregates identified, accepted, and dismissed `CoopOpportunity` records for the previous week
  - Enqueue a `Notification` of `subject: 'report'` to the Team_Lead
  - Write the report generation event to the `AuditWriter`
  - _Requirements: 2.6_

- [x] 17. Final Checkpoint — Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

## Notes

- Tasks marked with `*` are optional and can be skipped for a faster MVP
- Each task references specific requirements for traceability
- The design's 15 correctness properties each map to a dedicated property-based test sub-task
- Property tests use fast-check with a minimum of 100 iterations; each is tagged `// Feature: teammate-ai-agent, Property N: ...`
- Shared arbitraries in `src/__arbitraries__/index.ts` are built in Task 14 and used by all property test tasks
- The `WorkspaceConnector` interface is implemented by an adapter in the shell; a mock adapter is used for integration tests

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2.1", "3.1"] },
    { "id": 2, "tasks": ["2.2", "2.3", "3.2", "3.3"] },
    { "id": 3, "tasks": ["4"] },
    { "id": 4, "tasks": ["5.1", "6.1"] },
    { "id": 5, "tasks": ["5.2", "5.3", "5.4", "5.5", "5.6", "6.2", "6.3", "6.4"] },
    { "id": 6, "tasks": ["7.1"] },
    { "id": 7, "tasks": ["7.2", "7.3"] },
    { "id": 8, "tasks": ["8"] },
    { "id": 9, "tasks": ["9.1", "10.1"] },
    { "id": 10, "tasks": ["9.2", "9.3", "9.4", "10.2", "10.3", "10.4"] },
    { "id": 11, "tasks": ["11.1", "12.1"] },
    { "id": 12, "tasks": ["11.2", "11.3", "12.2"] },
    { "id": 13, "tasks": ["13"] },
    { "id": 14, "tasks": ["14"] },
    { "id": 15, "tasks": ["15.1"] },
    { "id": 16, "tasks": ["15.2"] },
    { "id": 17, "tasks": ["15.3", "15.4"] },
    { "id": 18, "tasks": ["16"] },
    { "id": 19, "tasks": ["17"] }
  ]
}
```
