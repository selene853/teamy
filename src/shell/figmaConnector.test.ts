import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createConflictEngine } from '../core/conflictEngine.js';
import { createFigmaConnector, parseFigmaRefs, parseFigmaScope } from './figmaConnector.js';

const KEY = 'Ab12Cd34Ef56Gh';
describe('parseFigmaRefs', () => {
  it('reads file and frame links, in any node-id spelling', () => {
    expect(parseFigmaRefs(`See https://www.figma.com/design/${KEY}/Name?node-id=12-34&t=x`)).toEqual([{ fileKey: KEY, nodeId: '12:34' }]);
    expect(parseFigmaRefs(`https://figma.com/file/${KEY}/Name?node-id=12%3A34`)).toEqual([{ fileKey: KEY, nodeId: '12:34' }]);
    expect(parseFigmaRefs(`(https://www.figma.com/board/${KEY}/x)`)).toEqual([{ fileKey: KEY }]);
  });
  it('drops duplicates and ignores other links and missing text', () => {
    expect(parseFigmaRefs(`https://www.figma.com/design/${KEY}/a https://www.figma.com/design/${KEY}/b`)).toHaveLength(1);
    expect(parseFigmaRefs('https://example.com/design/abc')).toEqual([]);
    expect(parseFigmaRefs(undefined)).toEqual([]);
    expect(parseFigmaRefs(null)).toEqual([]);
  });
  it('never throws and only returns keys that appear in the text', () => {
    fc.assert(
      fc.property(fc.string(), (s) => {
        for (const r of parseFigmaRefs(s)) expect(s).toContain(r.fileKey);
      }),
    );
  });
});

describe('parseFigmaScope', () => {
  it('reads teams and projects from short forms and figma.com links', () => {
    expect(parseFigmaScope('team/123')).toEqual({ kind: 'team', id: '123' });
    expect(parseFigmaScope('https://www.figma.com/files/team/987654/Acme')).toEqual({ kind: 'team', id: '987654' });
    expect(parseFigmaScope('https://www.figma.com/files/project/456/Checkout?fuid=1')).toEqual({ kind: 'project', id: '456' });
  });
  it('rejects anything else', () => {
    expect(parseFigmaScope('')).toBeUndefined();
    expect(parseFigmaScope('owner/repo')).toBeUndefined();
    expect(parseFigmaScope('team/abc')).toBeUndefined();
  });
});

const NOW = new Date('2026-11-30T12:00:00Z');
function fakeFigma(calls: string[], over: Record<string, unknown> = {}): typeof fetch {
  const ok = (json: unknown) => new Response(JSON.stringify(json), { status: 200 });
  const routes: Record<string, unknown> = {
    '/v1/teams/1/projects': { projects: [{ id: 10, name: 'Web App' }] },
    '/v1/projects/10/files': {
      name: 'Web App',
      files: [
        { key: KEY, name: 'Checkout flow', last_modified: '2026-11-29T10:00:00Z' },
        { key: 'OldFile0000001', name: 'Old', last_modified: '2025-01-01T00:00:00Z' },
      ],
    },
    [`/v1/files/${KEY}/versions`]: {
      versions: [
        { created_at: '2026-11-29T10:00:00Z', user: { handle: 'Ana' }, label: 'secret label' },
        { created_at: '2026-11-28T10:00:00Z', user: { handle: 'Ben' } },
        { created_at: '2026-11-27T10:00:00Z', user: { handle: 'Ana' } },
        { created_at: '2024-01-01T00:00:00Z', user: { handle: 'Old' } },
      ],
    },
    [`/v1/files/${KEY}/comments`]: {
      comments: [
        { user: { handle: 'Ana' }, message: 'private text', client_meta: { node_id: '12:34' } },
        { user: { handle: 'Ben' }, message: 'x', client_meta: { node_id: '12:34' } },
        { user: { handle: 'Ben' }, message: 'done', resolved_at: '2026-11-28T00:00:00Z', client_meta: { node_id: '9:9' } },
        { user: { handle: 'Ana' }, message: 'no frame', client_meta: { x: 1, y: 2 } },
      ],
    },
    ...over,
  };
  return (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push(`${url.pathname}|${(init?.headers as Record<string, string>)['x-figma-token']}`);
    const r = routes[url.pathname];
    if (r instanceof Response) return r;
    return r ? ok(r) : new Response('', { status: 404 });
  }) as unknown as typeof fetch;
}

describe('figma connector', () => {
  it('makes one work item per recent editor of each recent file', async () => {
    const calls: string[] = [];
    const c = createFigmaConnector({ scope: { kind: 'team', id: '1' }, token: 'secret', fetchImpl: fakeFigma(calls), now: () => NOW });
    const items = await c.fetchAll();
    expect(items.map((i) => i.id)).toEqual([`${KEY}/ana`, `${KEY}/ben`]);
    const ana = items[0]!;
    expect(ana.assigneeId).toBe('ana');
    expect(ana.lastModifiedAt).toEqual(new Date('2026-11-29T10:00:00Z'));
    expect(ana.resourceKey).toBe(`figma:${KEY}`);
    expect(ana.codebaseArea).toBe('figma/web-app');
    expect(ana.figmaRefs).toEqual([{ fileKey: KEY, nodeId: '12:34', fileName: 'Checkout flow' }]);
    expect(items[1]!.figmaRefs).toEqual([{ fileKey: KEY, nodeId: '12:34', fileName: 'Checkout flow' }]);
    expect(calls.some((x) => x.includes('OldFile'))).toBe(false);
    expect(calls.every((x) => x.endsWith('|secret'))).toBe(true);
  });
  it('never keeps comment text or version labels', async () => {
    const items = await createFigmaConnector({ scope: { kind: 'team', id: '1' }, token: 't', fetchImpl: fakeFigma([]), now: () => NOW }).fetchAll();
    const text = JSON.stringify(items);
    expect(text).not.toContain('private text');
    expect(text).not.toContain('secret label');
  });
  it('reads a project directly and can skip comments', async () => {
    const calls: string[] = [];
    const items = await createFigmaConnector({ scope: { kind: 'project', id: '10' }, token: 't', fetchImpl: fakeFigma(calls), includeComments: false, now: () => NOW }).fetchAll();
    expect(items).toHaveLength(2);
    expect(items.every((i) => i.figmaRefs === undefined)).toBe(true);
    expect(calls.some((x) => x.includes('/teams/'))).toBe(false);
    expect(calls.some((x) => x.includes('/comments'))).toBe(false);
  });
  it('explains auth, missing and rate-limit errors in plain words', async () => {
    const run = (status: number) =>
      createFigmaConnector({ scope: { kind: 'team', id: '1' }, token: 't', now: () => NOW, fetchImpl: fakeFigma([], { '/v1/teams/1/projects': new Response('', { status }) }) }).fetchAll();
    await expect(run(403)).rejects.toThrow(/rejected the token/);
    await expect(run(404)).rejects.toThrow(/not found/);
    await expect(run(429)).rejects.toThrow(/rate limit/);
    const down = createFigmaConnector({ scope: { kind: 'team', id: '1' }, token: 't', fetchImpl: (async () => { throw new Error('x'); }) as unknown as typeof fetch });
    await expect(down.fetchAll()).rejects.toThrow(/Could not reach Figma/);
  });
  it('feeds the engine: same file is a resource conflict, same frame is a design clash', async () => {
    const items = await createFigmaConnector({ scope: { kind: 'team', id: '1' }, token: 't', fetchImpl: fakeFigma([]), now: () => NOW }).fetchAll();
    const found = createConflictEngine(1000).evaluate(new Map(items.map((i) => [i.id, i])), new Map());
    expect(found.map((c) => c.type).sort()).toEqual(['design', 'resource']);
  });
});
