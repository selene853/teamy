/**
 * In-process synchronous EventBus.
 *
 * Delivery is synchronous: publish() calls all handlers before returning.
 * subscribe() returns an unsubscribe function.
 */

import type {
  WorkItem,
  WorkItemEvent,
  Conflict,
  CoopOpportunity,
  PendingResolution,
  Notification,
  AuditEntry,
} from '../types.js';

// ---------------------------------------------------------------------------
// Event definitions
// ---------------------------------------------------------------------------

export interface WorkItemChangedEvent {
  type: 'WorkItemChanged';
  event: WorkItemEvent;
  receivedAt: Date;
}

export interface ConflictDetectedEvent {
  type: 'ConflictDetected';
  conflict: Conflict;
  detectedAt: Date;
}

export interface CoopOpportunityDetectedEvent {
  type: 'CoopOpportunityDetected';
  opportunity: CoopOpportunity;
  detectedAt: Date;
}

export interface NotificationEnqueuedEvent {
  type: 'NotificationEnqueued';
  notification: Notification;
}

export interface ResolutionProposedEvent {
  type: 'ResolutionProposed';
  resolution: PendingResolution;
}

export interface AuditEntryWrittenEvent {
  type: 'AuditEntryWritten';
  entry: AuditEntry;
}

export interface AgentDisabledEvent {
  type: 'AgentDisabled';
  disabledAt: Date;
}

export interface AgentReenabledEvent {
  type: 'AgentReenabled';
  reenabledAt: Date;
  gapStartedAt: Date;
}

export interface WorkspaceUnavailableEvent {
  type: 'workspace.unavailable';
  consecutiveFailures: number;
  lastError: string;
  at: Date;
}

export type AgentEvent =
  | WorkspaceUnavailableEvent
  | WorkItemChangedEvent
  | ConflictDetectedEvent
  | CoopOpportunityDetectedEvent
  | NotificationEnqueuedEvent
  | ResolutionProposedEvent
  | AuditEntryWrittenEvent
  | AgentDisabledEvent
  | AgentReenabledEvent;

// ---------------------------------------------------------------------------
// EventBus interface
// ---------------------------------------------------------------------------

export interface EventBus {
  /** Synchronously deliver an event to all registered handlers for its type. */
  publish<T extends AgentEvent>(event: T): void;
  /**
   * Register a handler for a specific event type.
   * Returns an unsubscribe function; calling it removes the handler.
   */
  subscribe<T extends AgentEvent>(
    type: T['type'],
    handler: (event: T) => void,
  ): () => void;
}

// ---------------------------------------------------------------------------
// In-process synchronous implementation
// ---------------------------------------------------------------------------

type HandlerMap = Map<string, Set<(event: AgentEvent) => void>>;

export function createEventBus(): EventBus {
  const handlers: HandlerMap = new Map();

  return {
    publish<T extends AgentEvent>(event: T): void {
      const bucket = handlers.get(event.type);
      if (bucket === undefined) return;
      // Iterate over a snapshot so that handlers added during delivery
      // are not invoked in the same publish call.
      for (const handler of [...bucket]) {
        handler(event);
      }
    },

    subscribe<T extends AgentEvent>(
      type: T['type'],
      handler: (event: T) => void,
    ): () => void {
      let bucket = handlers.get(type);
      if (bucket === undefined) {
        bucket = new Set();
        handlers.set(type, bucket);
      }
      // Cast: safe because we only call handler with events of the matching type.
      const anyHandler = handler as (event: AgentEvent) => void;
      bucket.add(anyHandler);

      return () => {
        handlers.get(type)?.delete(anyHandler);
      };
    },
  };
}
