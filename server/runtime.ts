/**
 * Demo runtime: wires the real core/shell/agent modules to an in-memory
 * workspace seeded with a few realistic conflicts and cooperation chances.
 */
import { createConfigStore } from '../src/core/configStore.js';
import { createCoopEngine } from '../src/core/coopEngine.js';
import { createEventBus } from '../src/core/eventBus.js';
import { createResolutionEngine, DEFAULT_TEAM_LEAD_ID } from '../src/core/resolutionEngine.js';
import { createWorkItemIndex } from '../src/core/workItemIndex.js';
import { createAuditWriter } from '../src/shell/auditWriter.js';
import { createNotifDispatch } from '../src/shell/notifDispatch.js';
import { createGitHubConnector } from '../src/shell/githubConnector.js';
import { createWorkspaceSync, type WorkspaceConnector } from '../src/shell/workspaceSync.js';
import { createInspectionCycle, type CycleReport } from '../src/agent/inspectionCycle.js';
import type {
  Notification,
  NotificationId,
  Teammate,
  TeammateId,
  WorkItem,
  WorkItemId,
} from '../src/types.js';

const tid = (s: string) => s as TeammateId;
const wid = (s: string) => s as WorkItemId;

export const TEAM_LEAD = DEFAULT_TEAM_LEAD_ID;

export const TEAMMATES: Teammate[] = [
  { id: TEAM_LEAD, name: 'Team Lead', preferredChannel: 'in_app', role: 'team_lead' },
  { id: tid('ana'), name: 'Ana', preferredChannel: 'in_app', role: 'teammate' },
  { id: tid('ben'), name: 'Ben', preferredChannel: 'in_app', role: 'teammate' },
  { id: tid('chloe'), name: 'Chloe', preferredChannel: 'in_app', role: 'teammate' },
  { id: tid('dev'), name: 'Dev', preferredChannel: 'in_app', role: 'teammate' },
  { id: tid('priya'), name: 'Priya', preferredChannel: 'in_app', role: 'teammate' },
];

const HOUR = 3_600_000;

function item(
  p: Omit<WorkItem, 'id' | 'assigneeId' | 'lastModifiedBy' | 'lastModifiedAt' | 'dependencies'> & {
    id: string;
    assignee: string;
    modifiedBy?: string;
    hoursAgo: number;
    deps?: string[];
  },
  now: number,
): WorkItem {
  const { id, assignee, modifiedBy, hoursAgo, deps, ...rest } = p;
  return {
    ...rest,
    id: wid(id),
    assigneeId: tid(assignee),
    lastModifiedBy: tid(modifiedBy ?? assignee),
    lastModifiedAt: new Date(now - hoursAgo * HOUR),
    dependencies: (deps ?? []).map(wid),
  };
}

function seed(now: number): WorkItem[] {
  return [
    item({ id: '301', title: 'Migrate checkout to Payments API v2', description: 'Switch checkout calls to the v2 client.', status: 'in_progress', assignee: 'ana', hoursAgo: 3, keywords: ['api-v2', 'payments', 'checkout'], codebaseArea: 'src/payments', resourceKey: 'src/payments/client.ts' }, now),
    item({ id: '318', title: 'Adopt Payments API v3 client', description: 'Move payments to the v3 client.', status: 'blocked', assignee: 'ben', hoursAgo: 2, keywords: ['api-v3', 'payments'], codebaseArea: 'src/payments', resourceKey: 'src/payments/v3.ts' }, now),
    item({ id: '322', title: 'Refund flow rewrite', description: 'Rework refunds on top of the payments client.', status: 'open', assignee: 'chloe', hoursAgo: 5, deps: ['301', '318'], keywords: ['refund', 'payments'], codebaseArea: 'src/refunds', resourceKey: 'src/refunds/flow.ts' }, now),
    item({ id: '405', title: 'Harden session expiry', description: 'Shorten token lifetime.', status: 'in_progress', assignee: 'ben', hoursAgo: 1, keywords: ['session', 'auth'], codebaseArea: 'src/auth', resourceKey: 'src/auth/session.ts', changedFiles: [{ filename: 'src/auth/session.ts', ranges: [[40, 62]] }] }, now),
    item({ id: '406', title: 'Add session refresh', description: 'Silent refresh for long sessions.', status: 'in_progress', assignee: 'dev', hoursAgo: 2, keywords: ['session', 'refresh'], codebaseArea: 'src/auth', resourceKey: 'src/auth/session.ts', changedFiles: [{ filename: 'src/auth/session.ts', ranges: [[55, 80]] }] }, now),
    item({ id: '210', title: 'Rate limiter service', description: 'Shared rate limiter.', status: 'in_progress', assignee: 'dev', modifiedBy: 'ben', hoursAgo: 4, keywords: ['rate-limit'], codebaseArea: 'src/infra', resourceKey: 'src/infra/limiter.ts' }, now),
    item({ id: '212', title: 'Throttle login attempts', description: 'Use the rate limiter on login.', status: 'open', assignee: 'chloe', hoursAgo: 6, deps: ['210'], keywords: ['login', 'throttle'], codebaseArea: 'src/login', resourceKey: 'src/login/throttle.ts' }, now),
    item({ id: '98', title: 'Ledger schema', description: 'Ledger tables.', status: 'in_progress', assignee: 'ben', hoursAgo: 8, keywords: ['ledger'], codebaseArea: 'src/ledger/schema', resourceKey: 'src/ledger/schema.sql' }, now),
    item({ id: '501', title: 'Ledger export', description: 'CSV export of ledger entries.', status: 'open', assignee: 'ana', hoursAgo: 7, deps: ['98'], keywords: ['ledger', 'export', 'cache'], codebaseArea: 'src/ledger/export', resourceKey: 'src/ledger/export.ts' }, now),
    item({ id: '502', title: 'Ledger reconciliation', description: 'Nightly reconciliation job.', status: 'open', assignee: 'dev', hoursAgo: 9, deps: ['98'], keywords: ['ledger', 'reconcile', 'cache'], codebaseArea: 'src/ledger/recon', resourceKey: 'src/ledger/recon.ts' }, now),
    item({ id: '601', title: 'Docs cleanup', description: 'Tidy the contributor docs.', status: 'open', assignee: 'priya', hoursAgo: 72, keywords: ['docs'], codebaseArea: 'docs', resourceKey: 'docs/contributing.md' }, now),
  ];
}

export interface GitHubSource {
  owner: string;
  repo: string;
  /** Held in memory only. Never logged, never sent to the UI. */
  token?: string;
}

export interface SourceInfo {
  kind: 'demo' | 'github';
  label: string;
}

export function createRuntime(opts: { github?: GitHubSource } = {}) {
  const github = opts.github;
  const source: SourceInfo = github
    ? { kind: 'github', label: `${github.owner}/${github.repo}` }
    : { kind: 'demo', label: 'Demo data' };
  const clockStart = Date.now();
  let items: WorkItem[] = github ? [] : seed(clockStart);

  const connector: WorkspaceConnector = github
    ? (() => {
        const inner = createGitHubConnector({
          owner: github.owner,
          repo: github.repo,
          ...(github.token ? { token: github.token } : {}),
        });
        return {
          subscribe: inner.subscribe,
          fetchAll: async () => {
            const fetched = await inner.fetchAll();
            items = fetched;
            return fetched;
          },
        };
      })()
    : {
        subscribe: () => () => undefined,
        fetchAll: async () => items.map((i) => ({ ...i })),
      };

  const bus = createEventBus();
  const audit = createAuditWriter();
  const configStore = createConfigStore();
  const inbox: Notification[] = [];
  /** Demo: fixed roster. GitHub: everyone who owns an item, plus the Team Lead. */
  const getTeammates = (): Teammate[] => {
    if (!github) return TEAMMATES;
    const ids = [...new Set(items.map((i) => i.assigneeId))].sort();
    return [
      TEAMMATES[0]!,
      ...ids.map((id): Teammate => ({ id, name: id, preferredChannel: 'in_app', role: 'teammate' })),
    ];
  };
  const findTeammate = (id: TeammateId): Teammate | undefined =>
    getTeammates().find((t) => t.id === id) ??
    (github ? { id, name: id, preferredChannel: 'in_app', role: 'teammate' } : undefined);

  const dispatch = createNotifDispatch(
    {
      in_app: async (n) => {
        inbox.push(n);
        return { ok: true };
      },
    },
    audit,
  );

  let lastRunAt: Date | undefined;
  let lastReport: CycleReport | undefined;

  const cycle = createInspectionCycle({
    workspaceSync: createWorkspaceSync({ connector, eventBus: bus }),
    index: createWorkItemIndex(),
    configStore,
    coopEngine: createCoopEngine(),
    resolutionEngine: createResolutionEngine({ teamLeadId: TEAM_LEAD }),
    dispatch,
    audit,
    resolveTeammate: findTeammate,
    eventBus: bus,
    teamLeadId: TEAM_LEAD,
    timers: {
      setInterval: (fn, ms) =>
        setInterval(() => {
          lastRunAt = new Date();
          fn();
        }, ms),
      clearInterval: (h) => clearInterval(h as ReturnType<typeof setInterval>),
    },
  });

  async function run(): Promise<CycleReport> {
    lastRunAt = new Date();
    lastReport = await cycle.runCycle();
    return lastReport;
  }

  /** Demo helper: a teammate starts editing a file someone else is already changing. */
  function simulateActivity(): string {
    if (github) return 'Simulation is only available with demo data. Disconnect from GitHub to use it.';
    const stamp = new Date();
    if (!items.some((i) => i.id === wid('407'))) {
      items = [
        ...items,
        {
          id: wid('407'),
          title: 'Fix session cookie flags',
          description: 'Set SameSite and Secure on the session cookie.',
          status: 'in_progress',
          assigneeId: tid('priya'),
          dependencies: [],
          keywords: ['session', 'cookie'],
          codebaseArea: 'src/auth',
          lastModifiedAt: stamp,
          lastModifiedBy: tid('priya'),
          resourceKey: 'src/auth/session.ts',
          changedFiles: [{ filename: 'src/auth/session.ts', ranges: [[8, 14]] }],
        },
      ];
      return 'Priya started editing src/auth/session.ts, which Ben and Dev are already changing.';
    }
    items = items.map((i) => (i.id === wid('407') ? { ...i, lastModifiedAt: stamp } : i));
    return 'Priya touched #407 again. Nothing new to detect.';
  }

  function sendDirect(recipient: TeammateId, body: string, relatedEntityId: string) {
    const teammate = findTeammate(recipient);
    if (!teammate) return { ok: false as const, error: `Unknown teammate ${recipient}` };
    const n: Notification = {
      id: `direct-${Date.now()}-${Math.random().toString(36).slice(2, 7)}` as NotificationId,
      recipientId: recipient,
      subject: 'conflict',
      severity: 'info',
      body,
      relatedEntityId,
      createdAt: new Date(),
    };
    return dispatch.send(n, teammate);
  }

  return {
    cycle,
    audit,
    configStore,
    inbox,
    source,
    getTeammates,
    getItems: () => items,
    run,
    simulateActivity,
    sendDirect,
    getLastRunAt: () => lastRunAt,
    getLastReport: () => lastReport,
  };
}

export type Runtime = ReturnType<typeof createRuntime>;
