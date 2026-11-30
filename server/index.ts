/**
 * Demo API server for the Teamy UI. No framework: plain node:http.
 * Run with `npm run server` (port 8787).
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONFIG_BOUNDS, type AgentConfig, type CoopId, type ResolutionId, type TeammateId } from '../src/types.js';
import { conflictTypeDef, describeConflictTypes } from '../src/core/conflictTypes.js';
import { answer, type AssistantContext } from './assistant.js';
import { createGitHubConnector, parseRepo } from '../src/shell/githubConnector.js';
import { createFigmaConnector, parseFigmaScope } from '../src/shell/figmaConnector.js';
import { createGitLabConnector, GITLAB_DEFAULT_URL, parseGitLabSource } from '../src/shell/gitlabConnector.js';
import { createRuntime, TEAM_LEAD, type FigmaSource, type GitHubSource, type GitLabSource, type SourceOptions, type PlatformKind, type Runtime } from './runtime.js';

const PORT = Number(process.env.PORT ?? 8787);
/** Built UI (`npm run build:ui`). When present, this server also serves the dashboard. */
const UI_DIST = fileURLToPath(new URL('../ui/dist', import.meta.url));
const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.map': 'application/json',
};
/** Serve a file from the built UI, falling back to index.html for client-side routes. */
function serveStatic(pathname: string, res: ServerResponse): boolean {
  if (!existsSync(join(UI_DIST, 'index.html'))) return false;
  let rel: string;
  try {
    rel = normalize(decodeURIComponent(pathname));
  } catch {
    return false;
  }
  let file = join(UI_DIST, rel);
  if (file !== UI_DIST && !file.startsWith(UI_DIST + sep)) return false;
  if (!existsSync(file) || !statSync(file).isFile()) {
    if (extname(rel) !== '') return false;
    file = join(UI_DIST, 'index.html');
  }
  const immutable = file.includes(`${sep}assets${sep}`);
  res.writeHead(200, {
    'content-type': MIME[extname(file)] ?? 'application/octet-stream',
    'cache-control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
  });
  res.end(readFileSync(file));
  return true;
}

/** Where the agent reads work items from. Survives "reset demo data". */
let sourceOpts: SourceOptions = {};
/** The GitLab instance. Set by the operator only; the UI cannot point the server at another host. */
const gitlabBase = (process.env.GITLAB_URL ?? GITLAB_DEFAULT_URL).replace(/\/$/, '');
const gitlabBaseOpt = gitlabBase === GITLAB_DEFAULT_URL ? {} : { baseUrl: gitlabBase };
const envGitLab = parseGitLabSource(process.env.GITLAB_SOURCE ?? '', gitlabBase);
const envRepo = parseRepo(process.env.GITHUB_REPO ?? '');
const envFigma = parseFigmaScope(process.env.FIGMA_SOURCE ?? '');
// Every source that is configured at startup is connected; they run side by side.
if (envRepo) {
  sourceOpts.github = { ...envRepo, ...(process.env.GITHUB_TOKEN ? { token: process.env.GITHUB_TOKEN } : {}) };
} else if (process.env.GITHUB_REPO) {
  console.warn('GITHUB_REPO must look like "owner/name". GitHub is not connected.');
}
if (envFigma && process.env.FIGMA_TOKEN) {
  sourceOpts.figma = { scope: envFigma, token: process.env.FIGMA_TOKEN };
} else if (process.env.FIGMA_SOURCE) {
  console.warn('FIGMA_SOURCE must look like "team/123" or "project/456", and FIGMA_TOKEN must be set. Figma is not connected.');
}
if (envGitLab) {
  sourceOpts.gitlab = { ...envGitLab, ...gitlabBaseOpt, ...(process.env.GITLAB_TOKEN ? { token: process.env.GITLAB_TOKEN } : {}) };
} else if (process.env.GITLAB_SOURCE) {
  console.warn(`GITLAB_SOURCE must look like "group/project" or a ${gitlabBase} project link. GitLab is not connected.`);
}
let rt: Runtime = createRuntime(sourceOpts);

async function startAgent(): Promise<void> {
  rt.cycle.start();
  await rt.run();
}

function snapshot(runtime: Runtime) {
  const conflicts = [...runtime.cycle.getConflicts().values()];
  const resolutions = [...runtime.cycle.getResolutions().values()];
  const config = runtime.configStore.get();
  const lastRunAt = runtime.getLastRunAt();
  const report = runtime.getLastReport();
  const audit = runtime.audit.query({}).slice().reverse().slice(0, 300);
  const teammates = runtime.getTeammates();
  const items = runtime.getItems();
  const ctx = {
    name: (id: string) => teammates.find((t) => t.id === id)?.name ?? id,
    item: (id: string) => items.find((w) => w.id === id),
  };
  return {
    now: new Date(),
    agent: {
      enabled: runtime.cycle.isEnabled,
      lastRunAt: lastRunAt ?? null,
      nextRunAt: lastRunAt && runtime.cycle.isEnabled ? new Date(lastRunAt.getTime() + config.inspectionIntervalMs) : null,
      lastReport: report
        ? {
            newConflicts: report.newConflicts.length,
            newOpportunities: report.newOpportunities.length,
            escalated: report.escalated.length,
            dispatched: report.dispatched,
            pollFailed: report.pollFailed ?? false,
            skipped: report.skipped ?? null,
          }
        : null,
    },
    teamLeadId: TEAM_LEAD,
    source: runtime.source,
    sources: runtime.getSources(),
    teammates,
    workItems: items,
    conflictTypes: describeConflictTypes(),
    conflicts: conflicts.map((c) => ({
      ...c,
      typeLabel: conflictTypeDef(c.type).label,
      title: conflictTypeDef(c.type).headline(c, ctx),
      finding: conflictTypeDef(c.type).finding(c, ctx),
      resolution: resolutions.filter((r) => r.conflictId === c.id).at(-1) ?? null,
    })),
    opportunities: [...runtime.cycle.getOpportunities().values()],
    notifications: runtime.inbox.slice().reverse().slice(0, 200),
    audit,
    config,
    configBounds: CONFIG_BOUNDS,
  };
}

function send(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  if (chunks.length === 0) return {};
  try {
    const v: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

const str = (v: unknown): string => (typeof v === 'string' ? v : '');

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const path = url.pathname;
  const method = req.method ?? 'GET';

  if (method === 'GET' && path === '/api/state') return send(res, 200, snapshot(rt));

  if (method === 'POST' && path === '/api/cycle') {
    const report = await rt.run();
    return send(res, 200, { skipped: report.skipped ?? null, state: snapshot(rt) });
  }

  if (method === 'POST' && path === '/api/agent/disable') {
    rt.cycle.disable();
    return send(res, 200, snapshot(rt));
  }
  if (method === 'POST' && path === '/api/agent/enable') {
    await rt.cycle.enable();
    return send(res, 200, snapshot(rt));
  }

  let m = path.match(/^\/api\/resolutions\/([^/]+)\/(approve|reject)$/);
  if (method === 'POST' && m) {
    const body = await readJson(req);
    const actor = (str(body.actor) || TEAM_LEAD) as TeammateId;
    const id = decodeURIComponent(m[1] ?? '') as ResolutionId;
    const r =
      m[2] === 'approve' ? await rt.cycle.approveResolution(id, actor) : rt.cycle.rejectResolution(id, actor);
    return send(res, r.ok ? 200 : 400, r.ok ? snapshot(rt) : { error: r.error });
  }

  m = path.match(/^\/api\/opportunities\/([^/]+)\/(accept|dismiss)$/);
  if (method === 'POST' && m) {
    const body = await readJson(req);
    const actor = (str(body.actor) || TEAM_LEAD) as TeammateId;
    const r = rt.cycle.resolveOpportunity(
      decodeURIComponent(m[1] ?? '') as CoopId,
      m[2] === 'accept' ? 'accepted' : 'dismissed',
      actor,
    );
    return send(res, r.ok ? 200 : 400, r.ok ? snapshot(rt) : { error: r.error });
  }

  if (method === 'PUT' && path === '/api/config') {
    const body = await readJson(req);
    const patch: Partial<AgentConfig> = {};
    for (const k of Object.keys(CONFIG_BOUNDS) as (keyof AgentConfig)[]) {
      if (k in body) {
        const v = body[k];
        if (typeof v !== 'number' || !Number.isFinite(v)) return send(res, 400, { error: `${k} must be a number` });
        patch[k] = v;
      }
    }
    const r = rt.configStore.update(patch, TEAM_LEAD);
    if (!r.ok) return send(res, 400, { error: r.error.message, invalidFields: r.error.invalidFields });
    return send(res, 200, snapshot(rt));
  }

  if (method === 'POST' && path === '/api/assistant') {
    const body = await readJson(req);
    const c = body.context && typeof body.context === 'object' ? (body.context as AssistantContext) : {};
    return send(res, 200, answer(rt, str(body.question), c));
  }

  if (method === 'POST' && path === '/api/assistant/notify') {
    const body = await readJson(req);
    const r = await rt.sendDirect(str(body.teammateId) as TeammateId, str(body.text), str(body.relatedEntityId));
    return send(res, r.ok ? 200 : 400, r.ok ? snapshot(rt) : { error: r.error });
  }

  if (method === 'POST' && path === '/api/demo/simulate') {
    const message = rt.simulateActivity();
    await rt.run();
    return send(res, 200, { message, state: snapshot(rt) });
  }

  if (method === 'POST' && path === '/api/demo/reset') {
    rt.cycle.disable();
    rt = createRuntime(sourceOpts);
    await startAgent();
    return send(res, 200, snapshot(rt));
  }

  if (method === 'POST' && path === '/api/source/github') {
    const body = await readJson(req);
    const parsed = parseRepo(str(body.repo).replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$/i, '').replace(/\/$/, ''));
    if (!parsed) return send(res, 400, { error: 'Enter the repository as owner/name, for example octocat/Hello-World.' });
    const token = str(body.token).trim();
    // Prove the connection works before replacing the running agent.
    try {
      await createGitHubConnector({
        ...parsed,
        ...(token ? { token } : {}),
        maxPages: 1,
        includePullRequestFiles: false,
      }).fetchAll();
    } catch (err) {
      return send(res, 400, { error: err instanceof Error ? err.message : 'Could not connect to GitHub.' });
    }
    rt.cycle.disable();
    sourceOpts = { ...sourceOpts, github: { ...parsed, ...(token ? { token } : {}) } };
    rt = createRuntime(sourceOpts);
    await startAgent();
    return send(res, 200, snapshot(rt));
  }

  if (method === 'POST' && path === '/api/source/figma') {
    const body = await readJson(req);
    const scope = parseFigmaScope(str(body.source));
    if (!scope) return send(res, 400, { error: 'Enter a Figma team or project, for example team/123 or a figma.com/files/project/456 link.' });
    const token = str(body.token).trim();
    if (!token) return send(res, 400, { error: 'Figma needs a personal access token.' });
    // Prove the connection works before replacing the running agent.
    try {
      await createFigmaConnector({ scope, token, maxFiles: 1, includeComments: false }).fetchAll();
    } catch (err) {
      return send(res, 400, { error: err instanceof Error ? err.message : 'Could not connect to Figma.' });
    }
    rt.cycle.disable();
    sourceOpts = { ...sourceOpts, figma: { scope, token } };
    rt = createRuntime(sourceOpts);
    await startAgent();
    return send(res, 200, snapshot(rt));
  }
  if (method === 'POST' && path === '/api/source/gitlab') {
    const body = await readJson(req);
    const parsed = parseGitLabSource(str(body.project), gitlabBase);
    if (!parsed) return send(res, 400, { error: `Enter the project as group/name, for example gitlab-org/gitlab, or a ${gitlabBase} project link.` });
    const token = str(body.token).trim();
    // Prove the connection works before replacing the running agent.
    try {
      await createGitLabConnector({
        ...parsed,
        ...(token ? { token } : {}),
        ...(gitlabBaseOpt.baseUrl ? { apiUrl: gitlabBaseOpt.baseUrl } : {}),
        maxPages: 1,
        includeMergeRequestFiles: false,
      }).fetchAll();
    } catch (err) {
      return send(res, 400, { error: err instanceof Error ? err.message : 'Could not connect to GitLab.' });
    }
    rt.cycle.disable();
    sourceOpts = { ...sourceOpts, gitlab: { ...parsed, ...gitlabBaseOpt, ...(token ? { token } : {}) } };
    rt = createRuntime(sourceOpts);
    await startAgent();
    return send(res, 200, snapshot(rt));
  }
  const disconnect = /^\/api\/source\/(github|figma|gitlab)$/.exec(path);
  if (method === 'DELETE' && disconnect) {
    // Disconnect one platform and keep the others. With none left, the demo data is used.
    const kind = disconnect[1] as PlatformKind;
    rt.cycle.disable();
    const { [kind]: _removed, ...rest } = sourceOpts;
    sourceOpts = rest;
    rt = createRuntime(sourceOpts);
    await startAgent();
    return send(res, 200, snapshot(rt));
  }
  if (method === 'POST' && path === '/api/source/demo') {
    rt.cycle.disable();
    sourceOpts = {};
    rt = createRuntime(sourceOpts);
    await startAgent();
    return send(res, 200, snapshot(rt));
  }

  if (method === 'GET' && !path.startsWith('/api/') && serveStatic(path, res)) return;
  send(res, 404, { error: 'Not found' });
}

createServer((req, res) => {
  handle(req, res).catch((err: unknown) => {
    console.error(err);
    send(res, 500, { error: err instanceof Error ? err.message : 'Internal error' });
  });
}).listen(PORT, () => {
  console.log(`Teamy API listening on http://localhost:${PORT}`);
});

await startAgent();
