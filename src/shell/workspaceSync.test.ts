import { describe, it, expect } from 'vitest';
import { createEventBus, type WorkspaceUnavailableEvent } from '../core/eventBus.js';
import type { WorkItem, WorkItemId, TeammateId } from '../types.js';
import { createWorkspaceSync, backoffDelayMs, type WorkspaceConnector } from './workspaceSync.js';

function item(id: string, title = 't'): WorkItem {
  return {
    id: id as WorkItemId,
    title,
    description: '',
    status: 'open',
    assigneeId: 'a' as TeammateId,
    dependencies: [],
    keywords: [],
    codebaseArea: 'src',
    lastModifiedAt: new Date(0),
    lastModifiedBy: 'a' as TeammateId,
    resourceKey: id,
  };
}

function setup(script: Array<WorkItem[] | Error>) {
  let i = 0;
  const connector: WorkspaceConnector = {
    subscribe: () => () => {},
    fetchAll: async () => {
      const step = script[Math.min(i++, script.length - 1)];
      if (step instanceof Error) throw step;
      return step as WorkItem[];
    },
  };
  const bus = createEventBus();
  const unavailable: WorkspaceUnavailableEvent[] = [];
  bus.subscribe<WorkspaceUnavailableEvent>('workspace.unavailable', (e) => unavailable.push(e));
  const sleeps: number[] = [];
  const sync = createWorkspaceSync({
    connector,
    eventBus: bus,
    now: () => new Date(1000),
    sleep: async (ms) => {
      sleeps.push(ms);
    },
  });
  return { sync, sleeps, unavailable };
}

describe('backoffDelayMs', () => {
  it('doubles from 5 s and caps at 60 s', () => {
    expect([1, 2, 3, 4, 5, 6, 20].map(backoffDelayMs)).toEqual([
      5_000, 10_000, 20_000, 40_000, 60_000, 60_000, 60_000,
    ]);
  });
});

describe('WorkspaceSync.poll', () => {
  it('returns created, updated and deleted deltas', async () => {
    const { sync } = setup([
      [item('1'), item('2')],
      [item('1', 'changed'), item('3')],
      [item('1', 'changed'), item('3')],
    ]);
    const first = await sync.poll();
    expect(first.ok && first.events.map((e) => e.type)).toEqual(['created', 'created']);
    const second = await sync.poll();
    expect(second.ok && second.events.map((e) => e.type)).toEqual(['updated', 'created', 'deleted']);
    const third = await sync.poll();
    expect(third.ok && third.events).toEqual([]);
  });

  it('backs off 5 s, 10 s, 20 s and publishes workspace.unavailable on the 3rd failure', async () => {
    const err = new Error('down');
    const { sync, sleeps, unavailable } = setup([err]);
    await sync.poll();
    await sync.poll();
    expect(unavailable).toHaveLength(0);
    const r = await sync.poll();
    expect(sleeps).toEqual([5_000, 10_000, 20_000]);
    expect(unavailable).toHaveLength(1);
    expect(unavailable[0]).toMatchObject({ consecutiveFailures: 3, lastError: 'down' });
    expect(r).toMatchObject({ ok: false, consecutiveFailures: 3, delayMs: 20_000 });
    await sync.poll();
    await sync.poll();
    await sync.poll();
    expect(sleeps.slice(3)).toEqual([40_000, 60_000, 60_000]);
    expect(unavailable).toHaveLength(1);
  });

  it('resets the failure counter on success', async () => {
    const err = new Error('down');
    const { sync, sleeps, unavailable } = setup([err, err, [item('1')], err, err]);
    await sync.poll();
    await sync.poll();
    const ok = await sync.poll();
    expect(ok.ok).toBe(true);
    expect(sync.consecutiveFailures).toBe(0);
    await sync.poll();
    await sync.poll();
    expect(sleeps).toEqual([5_000, 10_000, 5_000, 10_000]);
    expect(unavailable).toHaveLength(0);
  });
});
