import type { View } from '../actions';
import type { AppState } from '../types';

const NAV: { view: View; label: string }[] = [
  { view: 'inbox', label: 'Inbox' },
  { view: 'overview', label: 'Overview' },
  { view: 'conflicts', label: 'Conflicts' },
  { view: 'cooperation', label: 'Cooperation' },
  { view: 'conflict-types', label: 'Conflict types' },
  { view: 'reports', label: 'Reports' },
  { view: 'notifications', label: 'Notifications' },
  { view: 'audit', label: 'Audit log' },
  { view: 'settings', label: 'Settings' },
];

export function needsMeCount(s: AppState): number {
  return s.conflicts.filter((c) => c.status !== 'resolved' && c.resolution?.status === 'awaiting_approval').length;
}

interface Props {
  state: AppState;
  view: View;
  onView(v: View): void;
  onSimulate(): void;
  onReset(): void;
  busy: boolean;
  collapsed: boolean;
  onToggle(): void;
}

export function Sidebar({ state, view, onView, onSimulate, onReset, busy, collapsed, onToggle }: Props) {
  const openConflicts = state.conflicts.filter((c) => c.status !== 'resolved').length;
  const openCoop = state.opportunities.filter((o) => o.status === 'open').length;
  const badge = (v: View): number | undefined =>
    v === 'inbox' ? needsMeCount(state) : v === 'conflicts' ? openConflicts : v === 'cooperation' ? openCoop : undefined;
  const lead = state.teammates.find((t) => t.id === state.teamLeadId);

  return (
    <aside className={`sidebar ${collapsed ? 'collapsed' : ''}`}>
      <button className="sidebar-toggle" onClick={onToggle} aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} aria-expanded={!collapsed}>
        {collapsed ? '›' : '‹'}
      </button>
      <div className="brand">Teamy</div>
      <nav>
        {NAV.map((n) => {
          const count = badge(n.view);
          return (
            <button key={n.view} className={`nav ${view === n.view ? 'active' : ''}`} onClick={() => onView(n.view)}>
              <span>{n.label}</span>
              {count ? <span className={`nav-count ${n.view === 'inbox' ? 'alert' : ''}`}>{count}</span> : null}
            </button>
          );
        })}
      </nav>
      <div className="demo-tools">
        <span className="demo-label">Demo tools</span>
        <button className="ghost" disabled={busy || state.source.kind !== 'demo'} onClick={onSimulate} title={state.source.kind !== 'demo' ? 'Only available with demo data' : undefined}>
          Simulate teammate activity
        </button>
        <button className="ghost" disabled={busy} onClick={onReset}>
          {state.source.kind === 'demo' ? 'Reset demo data' : state.source.kind === 'figma' ? 'Re-sync from Figma' : state.source.kind === 'gitlab' ? 'Re-sync from GitLab' : state.source.kind === 'multi' ? 'Re-sync all sources' : 'Re-sync from GitHub'}
        </button>
      </div>
      <div className="me">
        <span className="avatar">{(lead?.name ?? 'T')[0]}</span>
        <span>{lead?.name ?? 'Team Lead'}</span>
      </div>
    </aside>
  );
}
