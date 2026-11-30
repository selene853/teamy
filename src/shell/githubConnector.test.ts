import { describe, expect, it } from 'vitest';
import { createGitHubConnector } from './githubConnector.js';

function fakeFetch(calls: string[]): typeof fetch {
  return (async (input: string | URL) => {
    const url = String(input);
    calls.push(url);
    const ok = (json: unknown) => new Response(JSON.stringify(json), { status: 200, headers: { 'content-type': 'application/json' } });
    if (url.includes('/pulls/7/files')) {
      return ok([
        { filename: 'src/small.ts', changes: 2, status: 'modified', patch: '@@ -1,2 +1,2 @@\n-a\n+b\n' },
        { filename: 'src/big.ts', changes: 40, status: 'modified', patch: '@@ -10,5 +10,6 @@\n x\n@@ -50,2 +51,2 @@\n y\n' },
        { filename: 'src/new.ts', changes: 9, status: 'added', patch: '@@ -0,0 +1,9 @@\n+z\n' },
      ]);
    }
    if (url.includes('state=open')) {
      return ok([
        { number: 7, title: 'Change session handling', state: 'open', user: { login: 'Ana' }, updated_at: '2026-11-28T10:00:00Z', pull_request: {} },
        { number: 8, title: 'An issue', state: 'open', user: { login: 'Ben' }, updated_at: '2026-11-28T09:00:00Z' },
      ]);
    }
    return ok([]);
  }) as typeof fetch;
}

describe('github connector changed lines', () => {
  it('reads the file list once per pull request and keeps only line ranges', async () => {
    const calls: string[] = [];
    const c = createGitHubConnector({ owner: 'o', repo: 'r', token: 't', fetchImpl: fakeFetch(calls) });
    const items = await c.fetchAll();
    const prItem = items.find((i) => i.id === '7')!;
    expect(prItem.resourceKey).toBe('src/big.ts');
    expect(prItem.changedFiles).toEqual([
      { filename: 'src/small.ts', ranges: [[1, 2]] },
      { filename: 'src/big.ts', ranges: [[10, 14], [50, 51]] },
      { filename: 'src/new.ts', ranges: [] },
    ]);
    expect(calls.filter((u) => u.includes('/pulls/7/files'))).toHaveLength(1);
    expect(items.find((i) => i.id === '8')!.changedFiles).toBeUndefined();
  });

  it('reads no file lists without a token', async () => {
    const calls: string[] = [];
    const c = createGitHubConnector({ owner: 'o', repo: 'r', fetchImpl: fakeFetch(calls) });
    const items = await c.fetchAll();
    expect(calls.some((u) => u.includes('/pulls/'))).toBe(false);
    expect(items.every((i) => i.changedFiles === undefined)).toBe(true);
  });
});

describe('github connector figma links', () => {
  it('reads Figma links from the body and leaves items without links alone', async () => {
    const fetchImpl = (async (input: string | URL) => {
      const url = String(input);
      const ok = (json: unknown) => new Response(JSON.stringify(json), { status: 200, headers: { 'content-type': 'application/json' } });
      if (url.includes('state=open')) {
        return ok([
          { number: 1, title: 'A', state: 'open', user: { login: 'Ana' }, updated_at: '2026-11-28T10:00:00Z', body: 'Design: https://www.figma.com/design/Ab12Cd34Ef56Gh/X?node-id=1-2' },
          { number: 2, title: 'B', state: 'open', user: { login: 'Ben' }, updated_at: '2026-11-28T10:00:00Z', body: 'no link' },
        ]);
      }
      return ok([]);
    }) as typeof fetch;
    const items = await createGitHubConnector({ owner: 'o', repo: 'r', fetchImpl }).fetchAll();
    expect(items.find((i) => i.id === '1')!.figmaRefs).toEqual([{ fileKey: 'Ab12Cd34Ef56Gh', nodeId: '1:2' }]);
    expect(items.find((i) => i.id === '2')!.figmaRefs).toBeUndefined();
  });
});
