import type { AgentConfig, AppState, AssistantAction, AssistantReply } from './types';

export class ApiError extends Error {
  constructor(message: string, readonly invalidFields?: { field: string; value: number; bounds: [number, number] }[]) {
    super(message);
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError('Cannot reach the Teamy API. Is the server running on port 8787?');
  }
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new ApiError(
      typeof data.error === 'string' ? data.error : `Request failed (${res.status})`,
      data.invalidFields as ApiError['invalidFields'],
    );
  }
  return data as T;
}

export const api = {
  state: () => request<AppState>('GET', '/api/state'),
  runCycle: () => request<{ skipped: string | null; state: AppState }>('POST', '/api/cycle'),
  enableAgent: () => request<AppState>('POST', '/api/agent/enable'),
  disableAgent: () => request<AppState>('POST', '/api/agent/disable'),
  approve: (id: string, actor: string) => request<AppState>('POST', `/api/resolutions/${encodeURIComponent(id)}/approve`, { actor }),
  reject: (id: string, actor: string) => request<AppState>('POST', `/api/resolutions/${encodeURIComponent(id)}/reject`, { actor }),
  accept: (id: string, actor: string) => request<AppState>('POST', `/api/opportunities/${encodeURIComponent(id)}/accept`, { actor }),
  dismiss: (id: string, actor: string) => request<AppState>('POST', `/api/opportunities/${encodeURIComponent(id)}/dismiss`, { actor }),
  updateConfig: (patch: Partial<AgentConfig>) => request<AppState>('PUT', '/api/config', patch),
  ask: (question: string, context: { kind?: string; id?: string }) =>
    request<AssistantReply>('POST', '/api/assistant', { question, context }),
  notify: (a: AssistantAction) =>
    request<AppState>('POST', '/api/assistant/notify', {
      teammateId: a.teammateId,
      text: a.text,
      relatedEntityId: a.relatedEntityId,
    }),
  simulate: () => request<{ message: string; state: AppState }>('POST', '/api/demo/simulate'),
  reset: () => request<AppState>('POST', '/api/demo/reset'),
  connectGithub: (repo: string, token: string) => request<AppState>('POST', '/api/source/github', { repo, token }),
  connectFigma: (source: string, token: string) => request<AppState>('POST', '/api/source/figma', { source, token }),
  connectGitlab: (project: string, token: string) => request<AppState>('POST', '/api/source/gitlab', { project, token }),
  disconnectSource: (kind: 'github' | 'figma' | 'gitlab') => request<AppState>('DELETE', `/api/source/${kind}`),
  useDemo: () => request<AppState>('POST', '/api/source/demo'),
};
