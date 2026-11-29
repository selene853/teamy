import { StatCard } from './Common';
import { needsMeCount } from './Sidebar';
import type { AppState } from '../types';

export function SummaryCards({ state }: { state: AppState }) {
  const open = state.conflicts.filter((c) => c.status !== 'resolved').length;
  const coop = state.opportunities.filter((o) => o.status === 'open').length;
  const threshold = state.config.inactivityThresholdMs;
  const now = new Date(state.now).getTime();
  const lastByPerson = new Map<string, number>();
  for (const w of state.workItems) {
    if (w.status === 'closed') continue;
    const t = new Date(w.lastModifiedAt).getTime();
    const prev = lastByPerson.get(w.assigneeId);
    lastByPerson.set(w.assigneeId, prev === undefined ? t : Math.max(prev, t));
  }
  const inactive = [...lastByPerson.values()].filter((t) => now - t > threshold).length;

  return (
    <div className="stats">
      <StatCard label="Open conflicts" value={open} tone="red" ghost />
      <StatCard label="Awaiting approval" value={needsMeCount(state)} tone="amber" ghost />
      <StatCard label="Cooperation opportunities" value={coop} tone="blue" ghost />
      <StatCard label="Inactive teammates" value={inactive} tone="plain" ghost />
    </div>
  );
}
