import { describe, it, expect, vi } from 'vitest';
import { createEventBus } from './eventBus.js';
import type { WorkItemChangedEvent, ConflictDetectedEvent, AgentEvent } from './eventBus.js';
import type { WorkItemId, TeammateId, ConflictId, WorkItem, Conflict } from '../types.js';
import { AuditActionType } from '../types.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeWorkItem(id: string): WorkItem {
  return {
    id: id as WorkItemId,
    title: 'Test item',
    description: 'desc',
    status: 'open',
    assigneeId: 'tm-1' as TeammateId,
    dependencies: [],
    keywords: [],
    codebaseArea: 'src/core',
    lastModifiedAt: new Date('2024-01-01T00:00:00Z'),
    lastModifiedBy: 'tm-1' as TeammateId,
    resourceKey: `resource/${id}`,
  };
}

function makeConflict(id: string): Conflict {
  const now = new Date();
  return {
    id: id as ConflictId,
    type: 'resource',
    severity: 'low',
    status: 'open',
    affectedWorkItems: ['wi-1' as WorkItemId],
    affectedTeammates: ['tm-1' as TeammateId],
    detectedAt: now,
    escalationDeadline: new Date(now.getTime() + 48 * 3_600_000),
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('EventBus', () => {
  it('delivers a published event synchronously to a registered handler', () => {
    const bus = createEventBus();
    const handler = vi.fn();

    bus.subscribe<WorkItemChangedEvent>('WorkItemChanged', handler);

    const event: WorkItemChangedEvent = {
      type: 'WorkItemChanged',
      event: { type: 'created', item: makeWorkItem('wi-1') },
      receivedAt: new Date(),
    };

    bus.publish(event);

    expect(handler).toHaveBeenCalledOnce();
    expect(handler).toHaveBeenCalledWith(event);
  });

  it('delivers to multiple handlers subscribed to the same event type', () => {
    const bus = createEventBus();
    const h1 = vi.fn();
    const h2 = vi.fn();

    bus.subscribe<WorkItemChangedEvent>('WorkItemChanged', h1);
    bus.subscribe<WorkItemChangedEvent>('WorkItemChanged', h2);

    const event: WorkItemChangedEvent = {
      type: 'WorkItemChanged',
      event: { type: 'deleted', id: 'wi-2' as WorkItemId },
      receivedAt: new Date(),
    };

    bus.publish(event);

    expect(h1).toHaveBeenCalledOnce();
    expect(h2).toHaveBeenCalledOnce();
  });

  it('does not deliver to handlers subscribed to a different event type', () => {
    const bus = createEventBus();
    const workItemHandler = vi.fn();
    const conflictHandler = vi.fn();

    bus.subscribe<WorkItemChangedEvent>('WorkItemChanged', workItemHandler);
    bus.subscribe<ConflictDetectedEvent>('ConflictDetected', conflictHandler);

    const event: WorkItemChangedEvent = {
      type: 'WorkItemChanged',
      event: { type: 'created', item: makeWorkItem('wi-3') },
      receivedAt: new Date(),
    };

    bus.publish(event);

    expect(workItemHandler).toHaveBeenCalledOnce();
    expect(conflictHandler).not.toHaveBeenCalled();
  });

  it('unsubscribing stops future deliveries', () => {
    const bus = createEventBus();
    const handler = vi.fn();

    const unsubscribe = bus.subscribe<WorkItemChangedEvent>('WorkItemChanged', handler);

    const event: WorkItemChangedEvent = {
      type: 'WorkItemChanged',
      event: { type: 'created', item: makeWorkItem('wi-4') },
      receivedAt: new Date(),
    };

    bus.publish(event);
    expect(handler).toHaveBeenCalledOnce();

    unsubscribe();
    bus.publish(event);

    // Still only called once — not a second time
    expect(handler).toHaveBeenCalledOnce();
  });

  it('publishes to an event type with no subscribers without throwing', () => {
    const bus = createEventBus();
    expect(() =>
      bus.publish<ConflictDetectedEvent>({
        type: 'ConflictDetected',
        conflict: makeConflict('cf-1'),
        detectedAt: new Date(),
      }),
    ).not.toThrow();
  });

  it('handlers added during a publish call are not invoked in the same publish', () => {
    const bus = createEventBus();
    const lateHandler = vi.fn();

    bus.subscribe<WorkItemChangedEvent>('WorkItemChanged', () => {
      // Register a second handler mid-delivery
      bus.subscribe<WorkItemChangedEvent>('WorkItemChanged', lateHandler);
    });

    const event: WorkItemChangedEvent = {
      type: 'WorkItemChanged',
      event: { type: 'created', item: makeWorkItem('wi-5') },
      receivedAt: new Date(),
    };

    bus.publish(event);

    // The late handler was registered during publish; it must NOT be called in that same publish
    expect(lateHandler).not.toHaveBeenCalled();

    // But it IS called in the next publish
    bus.publish(event);
    expect(lateHandler).toHaveBeenCalledOnce();
  });

  it('AgentDisabled and AgentReenabled events are delivered correctly', () => {
    const bus = createEventBus();
    const disabledHandler = vi.fn();
    const reenabledHandler = vi.fn();

    bus.subscribe('AgentDisabled', disabledHandler);
    bus.subscribe('AgentReenabled', reenabledHandler);

    const disabledAt = new Date('2024-06-01T10:00:00Z');
    const reenabledAt = new Date('2024-06-01T12:00:00Z');

    bus.publish({ type: 'AgentDisabled', disabledAt });
    bus.publish({ type: 'AgentReenabled', reenabledAt, gapStartedAt: disabledAt });

    expect(disabledHandler).toHaveBeenCalledWith({ type: 'AgentDisabled', disabledAt });
    expect(reenabledHandler).toHaveBeenCalledWith({
      type: 'AgentReenabled',
      reenabledAt,
      gapStartedAt: disabledAt,
    });
  });
});
