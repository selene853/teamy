import { describe, expect, it } from 'vitest';
import { createConflictEngine } from '../core/conflictEngine.js';
import { createGitLabConnector, parseGitLabSource } from './gitlabConnector.js';

const NOW = new Date('2026-11-30T12:00:00Z');
const PROJECT = '/api/v4/projects/acme%2Fweb%2Fshop';

describe('parseGitLabSource', () => {
  it('reads the short form and gitlab.com project URLs, including subgroups', () => {
    expect(parseGitLabSource('acme/shop')).toEqual({ path: 'acme/shop' });
    expect(parseGitLabSource(' acme/web/shop ')).toEqual({ path: 'acme/web/shop' });
    expect(parseGitLabSource('https://gitlab.com/acme/web/shop/-/merge_requests/3')).toEqual({ path: 'acme/web/shop' });
    expect(parseGitLabSource('https://gitlab.com/acme/shop.git')).toEqual({ path: 'acme/shop' });
  });
  it('accepts a self-hosted URL only when it is the configured instance', () => {
    expect(parseGitLabSource('https://git.example.com/a/b', 'https://git.example.com')).toEqual({ path: 'a/b' });
    expect(parseGitLabSource('https://git.example.com/a/b')).toBeUndefined();
  });
  it('rejects anything else', () => {
    expect(parseGitLabSource('')).toBeUndefined();
    expect(parseGitLabSource('shop')).toBeUndefined();
    expect(parseGitLabSource('http://gitlab.com/a/b')).toBeUndefined();
    expect(parseGitLabSource('https://github.com/a/b')).toBeUndefined();
    expect(parseGitLabSource('a/../b')).toBeUndefined();
    expect(parseGitLabSource('a/b c')).toBeUndefined();
  });
});

type Route = unknown | Response | ((url: URL) => unknown);
function fakeGitLab(calls: string[], over: Record<string, Route> = {}): typeof fetch {
  const ok = (json: unknown, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(json), { status: 200, headers: { 'content-type': 'application/json', ...headers } });
  const routes: Record<string, Route> = {
    [`${PROJECT}/issues`]: (u: URL) =>
      u.searchParams.get('state') === 'opened'
        ? [{ iid: 4, title: 'Checkout totals are wrong', description: 'Depends on !9. Design: https://www.figma.com/design/Ab12Cd34Ef56Gh/X?node-id=1-2', state: 'opened', labels: ['area::payments', 'Bug'], author: { username: 'Chloe' }, updated_at: '2026-11-29T10:00:00Z' }]
        : [{ iid: 2, title: 'Old bug', state: 'closed', labels: [], author: { username: 'dev' }, updated_at: '2026-11-20T10:00:00Z' }],
    [`${PROJECT}/merge_requests`]: (u: URL) =>
      u.searchParams.get('state') === 'opened'
        ? [
            { iid: 9, title: 'Rework totals', state: 'opened', labels: [], assignees: [{ username: 'Ana' }], author: { username: 'x' }, updated_at: '2026-11-29T11:00:00Z' },
            { iid: 10, title: 'Tax rounding', state: 'opened', labels: ['blocked'], author: { username: 'Ben' }, updated_at: '2026-11-29T12:00:00Z' },
          ]
        : u.searchParams.get('state') === 'merged'
          ? [{ iid: 8, title: 'Merged one', state: 'merged', labels: [], author: { username: 'ana' }, updated_at: '2026-11-25T10:00:00Z' }]
          : [],
    [`${PROJECT}/merge_requests/9/diffs`]: [
      { new_path: 'src/payments/totals.ts', diff: '@@ -10,5 +10,6 @@\n+const SECRET_CODE = 1\n x\n' },
      { new_path: 'src/payments/new.ts', new_file: true, diff: '@@ -0,0 +1,9 @@\n+z\n' },
    ],
    [`${PROJECT}/merge_requests/10/diffs`]: [{ new_path: 'src/payments/totals.ts', diff: '@@ -12,2 +12,2 @@\n-a\n+b\n' }],
    ...over,
  };
  return (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push(`${url.toString()}|${(init?.headers as Record<string, string>)['private-token'] ?? ''}`);
    const r = routes[url.pathname];
    if (r instanceof Response) return r;
    const body = typeof r === 'function' ? (r as (u: URL) => unknown)(url) : r;
    return body === undefined ? new Response('', { status: 404 }) : ok(body);
  }) as unknown as typeof fetch;
}

const connect = (calls: string[], extra: Partial<Parameters<typeof createGitLabConnector>[0]> = {}) =>
  createGitLabConnector({ path: 'acme/web/shop', token: 'glpat-secret', fetchImpl: fakeGitLab(calls), now: () => NOW, ...extra });

describe('gitlab connector', () => {
  it('maps issues and merge requests onto work items', async () => {
    const items = await connect([]).fetchAll();
    const byId = new Map(items.map((i) => [i.id as string, i]));
    expect([...byId.keys()].sort()).toEqual(['!10', '!8', '!9', '2', '4']);
    const issue = byId.get('4')!;
    expect(issue.status).toBe('open');
    expect(issue.assigneeId).toBe('chloe');
    expect(issue.codebaseArea).toBe('payments');
    expect(issue.dependencies).toEqual(['!9']);
    expect(issue.resourceKey).toBe('acme/web/shop#4');
    expect(issue.figmaRefs).toEqual([{ fileKey: 'Ab12Cd34Ef56Gh', nodeId: '1:2' }]);
    expect(issue.lastModifiedAt).toEqual(new Date('2026-11-29T10:00:00Z'));
    const mr = byId.get('!9')!;
    expect(mr.status).toBe('in_progress');
    expect(mr.assigneeId).toBe('ana');
    expect(mr.resourceKey).toBe('src/payments/totals.ts');
    expect(mr.codebaseArea).toBe('src/payments');
    expect(mr.changedFiles).toEqual([
      { filename: 'src/payments/totals.ts', ranges: [[10, 14]] },
      { filename: 'src/payments/new.ts', ranges: [] },
    ]);
    expect(byId.get('!10')!.status).toBe('blocked');
    expect(byId.get('!8')!.status).toBe('closed');
    expect(byId.get('2')!.status).toBe('closed');
  });
  it('asks only for recently closed items and caps diff reads', async () => {
    const calls: string[] = [];
    await connect(calls, { maxMergeRequestFiles: 1 }).fetchAll();
    const closed = calls.filter((c) => /state=(closed|merged)/.test(c));
    expect(closed.length).toBe(3);
    expect(closed.every((c) => c.includes('updated_after=2026-10-31'))).toBe(true);
    expect(calls.filter((c) => c.includes('/diffs')).length).toBe(1);
  });
  it('without a token reads one page per list and no diffs', async () => {
    const calls: string[] = [];
    const items = await createGitLabConnector({ path: 'acme/web/shop', fetchImpl: fakeGitLab(calls), now: () => NOW }).fetchAll();
    expect(calls.some((c) => c.includes('/diffs'))).toBe(false);
    expect(items.every((i) => i.changedFiles === undefined)).toBe(true);
  });
  it('follows x-next-page up to the page cap', async () => {
    const calls: string[] = [];
    const paged = (u: URL) => new Response(JSON.stringify([]), { status: 200, headers: { 'x-next-page': String(Number(u.searchParams.get('page') ?? '1') + 1) } });
    const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
      const u = new URL(String(input));
      calls.push(u.toString());
      return u.pathname.endsWith('/issues') && u.searchParams.get('state') === 'opened' ? paged(u) : fakeGitLab([])(input, init);
    }) as unknown as typeof fetch;
    await createGitLabConnector({ path: 'acme/web/shop', token: 't', fetchImpl, now: () => NOW, maxPages: 3 }).fetchAll();
    expect(calls.filter((c) => c.includes('/issues?') && c.includes('state=opened')).length).toBe(3);
  });
  it('sends the token only in the PRIVATE-TOKEN header', async () => {
    const calls: string[] = [];
    await connect(calls).fetchAll();
    expect(calls.length).toBeGreaterThan(0);
    for (const c of calls) {
      const [url, token] = c.split('|');
      expect(url).not.toContain('glpat-secret');
      expect(token).toBe('glpat-secret');
    }
  });
  it('never keeps diff content', async () => {
    const text = JSON.stringify(await connect([]).fetchAll());
    expect(text).not.toContain('SECRET_CODE');
  });
  it('explains each error in plain words', async () => {
    const run = (status: number, headers: Record<string, string> = {}) =>
      connect([], { fetchImpl: fakeGitLab([], { [`${PROJECT}/issues`]: new Response('', { status, headers }) }) }).fetchAll();
    await expect(run(401)).rejects.toThrow(/rejected the token/);
    await expect(run(403)).rejects.toThrow(/read_api/);
    await expect(run(404)).rejects.toThrow(/acme\/web\/shop was not found/);
    await expect(run(429, { 'ratelimit-reset': '1796000000' })).rejects.toThrow(/rate limit reached\. Resets at 2026/);
    await expect(run(500)).rejects.toThrow(/failed \(500\)/);
    const down = connect([], { fetchImpl: (async () => { throw new Error('x'); }) as unknown as typeof fetch });
    await expect(down.fetchAll()).rejects.toThrow(/Could not reach GitLab/);
  });
  it('feeds the engine: two merge requests on the same lines give resource and line overlap conflicts', async () => {
    const items = await connect([]).fetchAll();
    const found = createConflictEngine(1000).evaluate(new Map(items.map((i) => [i.id, i])), new Map());
    const pair = (t: string) => found.filter((c) => c.type === t).map((c) => [...c.affectedWorkItems].sort().join(','));
    expect(pair('resource')).toContain('!10,!9');
    expect(pair('overlap')).toContain('!10,!9');
    expect(found.some((c) => c.type === 'dependency' && c.affectedWorkItems.includes('4' as never))).toBe(true);
  });
});
