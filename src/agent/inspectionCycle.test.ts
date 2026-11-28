import { describe, it, expect } from 'vitest';
import { createInspectionCycle, type TimerApi } from './inspectionCycle.js';
import { createConfigStore } from '../core/configStore.js';
import { createCoopEngine } from '../core/coopEngine.js';
import { createEventBus } from '../core/eventBus.js';
import { createResolutionEngine } from '../core/resolutionEngine.js';
import { createWorkItemIndex } from '../core/workItemIndex.js';
import { createAuditWriter } from '../shell/auditWriter.js';
import { createNotifDispatch } from '../shell/notifDispatch.js';
import { createWorkspaceSync, type WorkspaceConnector } from '../shell/workspaceSync.js';
import {
  AuditActionType,
  DEFAULT_CONFIG,
  type Notification,
  type Teammate,
  type TeammateId,
  type WorkItem,
  type WorkItemId,
} from '../types.js';

const H = 3_600_000;
const T = (s: string) => s as TeammateId;
const lead = T('team-lead');

function wi(id: string, who: string, over: Partial<WorkItem> = {}): WorkItem {
  return {
    id: id as WorkItemId,
    title: id,
    description: '',
    status: 'open',
    assigneeId: T(who),
    dependencies: [],
    keywords: [],
    codebaseArea: `area-${id}`,
    lastModifiedAt: new Date(0),
    lastModifiedBy: T(who),
    resourceKey: `res-${id}`,
    ...over,
  };
}

function mate(id: string): Teammate {
  return { id: T(id), name: id, preferredChannel: 'in_app', role: id === 'team-lead' ? 'team_lead' : 'teammate' };
}

function setup(opts: { items?: WorkItem[]; failFetch?: boolean } = {}) {
  let items = opts.items ?? [];
  let fail = opts.failFetch ?? false;
  const connector: WorkspaceConnector = {
    subscribe: () => () => {},
    fetchAll: async () => {
      if (fail) throw new Error('down');
      return items;
    },
  };
  let nowMs = Date.UTC(2025, 0, 1);
  const now = () => new Date(nowMs);
  const bus = createEventBus();
  const audit = createAuditWriter();
  const index = createWorkItemIndex();
  const configStore = createConfigStore();
  const delivered: Notification[] = [];
  const dispatch = createNotifDispatch(
    { in_app: async (n) => (delivered.push(n), { ok: true as const }) },
    audit,
    now,
  );
  const timers = { handles: [] as Array<{ fn: () => void; ms: number; cleared: boolean }> };
  const timerApi: TimerApi = {
    setInterval: (fn, ms) => {
      const h = { fn, ms, cleared: false };
      timers.handles.push(h);
      return h;
    },
    clearInterval: (h) => {
      (h as { cleared: boolean }).cleared = true;
    },
  };
  let idc = 0;
  const cycle = createInspectionCycle({
    workspaceSync: createWorkspaceSync({ connector, eventBus: bus, sleep: async () => {}, now }),
    index,
    configStore,
    coopEngine: createCoopEngine(),
    resolutionEngine: createResolutionEngine(),
    dispatch,
    audit,
    resolveTeammate: (id) => mate(id),
    eventBus: bus,
    now,
    newId: () => `id-${++idc}`,
    timers: timerApi,
  });
  return {
    cycle,
    audit,
    delivered,
    configStore,
    timers,
    index,
    setItems: (i: WorkItem[]) => (items = i),
    setFail: (f: boolean) => (fail = f),
    advance: (ms: number) => (nowMs += ms),
  };
}

// Two items on one resource, edited by different people, in_progress => medium
const concurrent = () => [
  wi('a', 'alice', { resourceKey: 'shared', status: 'in_progress', codebaseArea: 'x1' }),
  wi('b', 'bob', { resourceKey: 'shared', status: 'in_progress', codebaseArea: 'y2' }),
];

describe('InspectionCycle', () => {
  it('does nothing while disabled', async () => {
    const s = setup({ items: concurrent() });
    const r = await s.cycle.runCycle();
    expect(r.skipped).toBe('disabled');
    expect(s.index.snapshot().size).toBe(0);
  });

  it('indexes, detects a conflict, proposes a resolution, notifies and audits', async () => {
    const s = setup({ items: concurrent() });
    s.cycle.start();
    const r = await s.cycle.runCycle();

    expect(s.index.snapshot().size).toBe(2);
    expect(r.newConflicts).toHaveLength(1);
    expect(r.proposals).toHaveLength(1);
    expect(r.newConflicts[0]!.detectedAt.getTime()).toBe(Date.UTC(2025, 0, 1));

    const recipients = s.delivered.filter((n) => n.subject === 'conflict').map((n) => n.recipientId).sort();
    expect(recipients).toEqual([T('alice'), T('bob'), lead].sort());
    const body = s.delivered[0]!.body;
    expect(body).toContain('resource');
    expect(body).toContain('a');

    const kinds = s.audit.query({}).map((e) => e.actionType);
    expect(kinds).toContain(AuditActionType.ConflictDetected);
    expect(kinds).toContain(AuditActionType.ResolutionProposed);
    expect(kinds).toContain(AuditActionType.NotificationSent);
  });

  it('does not re-detect the same conflict on the next cycle', async () => {
    const s = setup({ items: concurrent() });
    s.cycle.start();
    await s.cycle.runCycle();
    const r2 = await s.cycle.runCycle();
    expect(r2.newConflicts).toHaveLength(0);
    expect(s.cycle.getConflicts().size).toBe(1);
  });

  it('escalates a high-severity conflict immediately to the Team_Lead', async () => {
    const items = [
      wi('a', 'alice', { resourceKey: 'k', status: 'blocked', codebaseArea: 'x1' }),
      wi('b', 'bob', { resourceKey: 'k', status: 'in_progress', codebaseArea: 'y2' }),
    ];
    const s = setup({ items });
    s.cycle.start();
    const r = await s.cycle.runCycle();
    expect(r.newConflicts[0]!.severity).toBe('high');
    expect(r.escalated).toHaveLength(1);
    expect([...s.cycle.getConflicts().values()][0]!.status).toBe('escalated');
    expect(s.delivered.some((n) => n.recipientId === lead && n.severity === 'high')).toBe(true);
  });

  it('escalates conflicts older than the configured threshold using current config', async () => {
    const s = setup({ items: concurrent() });
    s.cycle.start();
    await s.cycle.runCycle();
    s.advance(47 * H);
    expect((await s.cycle.runCycle()).escalated).toHaveLength(0);
    s.advance(2 * H);
    const r = await s.cycle.runCycle();
    expect(r.escalated).toHaveLength(1);
    expect([...s.cycle.getConflicts().values()][0]!.status).toBe('escalated');
    expect(s.audit.query({}).some((e) => e.actionType === AuditActionType.ConflictEscalated)).toBe(true);
  });

  it('applies an updated escalation threshold within one cycle', async () => {
    const s = setup({ items: concurrent() });
    s.cycle.start();
    await s.cycle.runCycle();
    s.configStore.update({ escalationThresholdMs: H }, lead);
    s.advance(2 * H);
    const r = await s.cycle.runCycle();
    expect(r.escalated).toHaveLength(1);
  });

  it('re-schedules the timer when the inspection interval changes', async () => {
    const s = setup();
    s.cycle.start();
    expect(s.timers.handles[0]!.ms).toBe(DEFAULT_CONFIG.inspectionIntervalMs);
    s.configStore.update({ inspectionIntervalMs: 120_000 }, lead);
    await s.cycle.runCycle();
    expect(s.timers.handles[0]!.cleared).toBe(true);
    expect(s.timers.handles[1]!.ms).toBe(120_000);
  });

  it('re-sends unacknowledged conflict notifications after ackTimeout and copies the Team_Lead', async () => {
    const s = setup({ items: concurrent() });
    s.cycle.start();
    await s.cycle.runCycle();
    const first = s.delivered.length;
    s.advance(60_000);
    await s.cycle.runCycle();
    expect(s.delivered.length).toBe(first); // not re-sent inside ackTimeout
    s.advance(3 * H);
    await s.cycle.runCycle();
    expect(s.delivered.length).toBeGreaterThan(first);
    expect(s.audit.query({}).some((e) => e.actionType === AuditActionType.NotificationRenotified)).toBe(true);
  });

  it('executes a resolution once approved and marks the conflict resolved', async () => {
    const s = setup({ items: concurrent() });
    s.cycle.start();
    const r = await s.cycle.runCycle();
    const res = r.proposals[0]!;
    const first = await s.cycle.approveResolution(res.id, T('alice'));
    expect(first.ok && first.value.status).toBe('awaiting_approval');
    const done = await s.cycle.approveResolution(res.id, lead);
    expect(done.ok && done.value.status).toBe('executed');
    expect([...s.cycle.getConflicts().values()][0]!.status).toBe('resolved');
    const again = await s.cycle.approveResolution(res.id, lead);
    expect(again.ok).toBe(false);
  });

  it('logs a sync failure, skips detection, then logs reconnection', async () => {
    const s = setup({ items: concurrent(), failFetch: true });
    s.cycle.start();
    const r = await s.cycle.runCycle();
    expect(r.pollFailed).toBe(true);
    expect(s.index.snapshot().size).toBe(0);
    s.setFail(false);
    await s.cycle.runCycle();
    const kinds = s.audit.query({}).map((e) => e.actionType);
    expect(kinds).toContain(AuditActionType.WorkspaceSyncFailure);
    expect(kinds).toContain(AuditActionType.WorkspaceSyncReconnected);
  });

  it('disable stops the timer and audits; enable re-indexes before resuming', async () => {
    const s = setup({ items: [wi('a', 'alice')] });
    s.cycle.start();
    await s.cycle.runCycle();
    s.cycle.disable();
    expect(s.timers.handles[0]!.cleared).toBe(true);
    expect((await s.cycle.runCycle()).skipped).toBe('disabled');

    s.setItems([wi('a', 'alice'), wi('c', 'carol')]);
    await s.cycle.enable();
    expect(s.index.snapshot().size).toBe(2);
    expect(s.timers.handles.at(-1)!.cleared).toBe(false);
    const kinds = s.audit.query({}).map((e) => e.actionType);
    expect(kinds).toContain(AuditActionType.AgentDisabled);
    expect(kinds).toContain(AuditActionType.AgentReenabled);
  });

  describe('inactivity detection', () => {
    const now0 = Date.UTC(2025, 0, 1);
    const ago = (ms: number) => new Date(now0 - ms);
    const inactivity = (s: ReturnType<typeof setup>) => s.delivered.filter((n) => n.subject === 'inactivity');

    it('notifies a teammate whose items are all stale, listing them, exactly once per period', async () => {
      const s = setup({
        items: [
          wi('a1', 'alice', { lastModifiedAt: ago(30 * H) }),
          wi('a2', 'alice', { lastModifiedAt: ago(40 * H) }),
          wi('b1', 'bob', { lastModifiedAt: ago(30 * H) }),
          wi('b2', 'bob', { lastModifiedAt: ago(1 * H) }), // bob has recent activity
        ],
      });
      s.cycle.start();
      await s.cycle.runCycle();
      let got = inactivity(s);
      expect(got.map((n) => n.recipientId)).toEqual([T('alice')]);
      expect(got[0]!.body).toContain('a1');
      expect(got[0]!.body).toContain('a2');
      expect(got[0]!.severity).not.toBe('high');

      await s.cycle.runCycle();
      s.advance(2 * H); // past digest window, still stale
      await s.cycle.runCycle();
      got = inactivity(s);
      expect(got).toHaveLength(1);
    });

    it('does not notify within the threshold, ignores closed items, and re-notifies after recovery', async () => {
      const s = setup({
        items: [
          wi('a1', 'alice', { lastModifiedAt: ago(1 * H) }),
          wi('c1', 'carol', { lastModifiedAt: ago(100 * H), status: 'closed' }),
        ],
      });
      s.cycle.start();
      await s.cycle.runCycle();
      expect(inactivity(s)).toHaveLength(0);

      // alice goes stale
      s.advance(25 * H);
      await s.cycle.runCycle();
      expect(inactivity(s)).toHaveLength(1);

      // alice updates her item, then goes stale again
      s.setItems([wi('a1', 'alice', { lastModifiedAt: new Date(now0 + 25 * H) })]);
      s.advance(1 * H);
      await s.cycle.runCycle();
      s.advance(26 * H);
      s.setItems([wi('a1', 'alice', { lastModifiedAt: new Date(now0 + 25 * H) })]);
      await s.cycle.runCycle();
      expect(inactivity(s)).toHaveLength(2);
    });

    it('uses the updated inactivity threshold', async () => {
      const s = setup({ items: [wi('a1', 'alice', { lastModifiedAt: ago(10 * H) })] });
      s.cycle.start();
      await s.cycle.runCycle();
      expect(inactivity(s)).toHaveLength(0);
      s.configStore.update({ inactivityThresholdMs: 5 * H }, lead);
      await s.cycle.runCycle();
      expect(inactivity(s)).toHaveLength(1);
    });
  });

  describe('weekly Cooperation_Summary', () => {
    const coopItems = () => [
      wi('a', 'alice', { codebaseArea: 'src/pay', keywords: ['pay', 'x'] }),
      wi('b', 'bob', { codebaseArea: 'src/pay', keywords: ['pay', 'x'], resourceKey: 'other' }),
    ];
    const reports = (s: ReturnType<typeof setup>) => s.delivered.filter((n) => n.subject === 'report');

    it('delivers one report to the Team_Lead after a week, not before, and audits it', async () => {
      const s = setup({ items: coopItems() });
      s.cycle.start();
      await s.cycle.runCycle();
      s.advance(6 * 24 * H);
      await s.cycle.runCycle();
      expect(reports(s)).toHaveLength(0);

      s.advance(24 * H);
      await s.cycle.runCycle();
      const got = reports(s);
      expect(got).toHaveLength(1);
      expect(got[0]!.recipientId).toBe(lead);
      expect(got[0]!.body).toContain('Identified (1)');
      expect(s.audit.query({}).some((e) => e.actionType === AuditActionType.CoopSummaryGenerated)).toBe(true);

      // next report only after another full week
      s.advance(24 * H);
      await s.cycle.runCycle();
      expect(reports(s)).toHaveLength(1);
    });

    it('generateCoopSummary can be called on demand', async () => {
      const s = setup({ items: coopItems() });
      s.cycle.start();
      await s.cycle.runCycle();
      s.advance(H);
      const summary = s.cycle.generateCoopSummary();
      expect(summary.identified).toHaveLength(1);
    });
  });

  it('notifies teammates about new cooperation opportunities', async () => {
    const items = [
      wi('a', 'alice', { codebaseArea: 'src/pay', keywords: ['pay', 'x'] }),
      wi('b', 'bob', { codebaseArea: 'src/pay', keywords: ['pay', 'x'], resourceKey: 'other' }),
    ];
    const s = setup({ items });
    s.cycle.start();
    const r = await s.cycle.runCycle();
    expect(r.newOpportunities).toHaveLength(1);
    const coop = s.delivered.filter((n) => n.subject === 'cooperation');
    expect(coop.map((n) => n.recipientId).sort()).toEqual([T('alice'), T('bob')]);
  });
});
