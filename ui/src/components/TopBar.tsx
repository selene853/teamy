import { ago, inFuture } from '../format';
import type { AppState } from '../types';

interface Props {
  state: AppState;
  query: string;
  onQuery(q: string): void;
  onRun(): void;
  onToggleAgent(): void;
  assistantOpen: boolean;
  onToggleAssistant(): void;
  busy: boolean;
}

export function TopBar({ state, query, onQuery, onRun, onToggleAgent, assistantOpen, onToggleAssistant, busy }: Props) {
  const { agent } = state;
  const now = new Date(state.now).getTime();
  const status = !agent.enabled
    ? 'Agent paused'
    : agent.lastRunAt
      ? `Agent active · checked ${ago(agent.lastRunAt, now)}${agent.nextRunAt ? ` · next ${inFuture(agent.nextRunAt, now)}` : ''}`
      : 'Agent active';

  return (
    <header className="topbar">
      <input
        className="search"
        placeholder="Search conflicts, people, items"
        value={query}
        onChange={(e) => onQuery(e.target.value)}
        aria-label="Search"
      />
      <div className="topbar-right">
        <span className={`source-tag ${state.source.kind}`} title="Where work items come from">
          {state.source.kind === 'github' ? `GitHub · ${state.source.label}` : state.source.kind === 'figma' ? `Figma · ${state.source.label}` : state.source.kind === 'gitlab' ? `GitLab · ${state.source.label}` : state.source.kind === 'multi' ? `${state.sources.length} sources · ${state.source.label}` : state.source.label}
        </span>
        <span className="agent-status">
          <span className={`dot ${agent.enabled ? 'on' : 'off'}`} />
          {status}
        </span>
        <button className="ghost" disabled={busy || !agent.enabled} onClick={onRun}>
          Run inspection
        </button>
        <button className="ghost" disabled={busy} onClick={onToggleAgent}>
          {agent.enabled ? 'Pause agent' : 'Resume agent'}
        </button>
        <button className={`primary pill ${assistantOpen ? 'pressed' : ''}`} onClick={onToggleAssistant} aria-pressed={assistantOpen}>
          Ask Teamy
        </button>
      </div>
    </header>
  );
}
