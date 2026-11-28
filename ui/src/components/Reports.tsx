import { dateTime } from '../format';
import { makeLookup } from '../model';
import type { AppState } from '../types';
import { Card, Empty, StatCard } from './Common';

const WEEK = 7 * 24 * 3_600_000;

export function Reports({ state }: { state: AppState }) {
  const l = makeLookup(state);
  const now = new Date(state.now).getTime();
  const week = state.opportunities.filter((o) => now - new Date(o.detectedAt).getTime() < WEEK);
  const by = (s: string) => week.filter((o) => o.status === s);
  const sorted = week.slice().sort((a, b) => b.estimatedImpact - a.estimatedImpact);
  const detected = state.conflicts.filter((c) => now - new Date(c.detectedAt).getTime() < WEEK);
  const sent = state.notifications.filter((n) => n.subject === 'report');

  return (
    <div className="page">
      <h2 className="page-title">Weekly cooperation summary</h2>
      <p className="muted">Last 7 days. The agent also sends this report to the Team Lead every week.</p>
      <div className="stats">
        <StatCard label="Opportunities identified" value={week.length} tone="blue" />
        <StatCard label="Accepted" value={by('accepted').length} tone="plain" />
        <StatCard label="Dismissed" value={by('dismissed').length} tone="plain" />
        <StatCard label="Conflicts detected" value={detected.length} tone="red" />
      </div>
      <Card title="Opportunities by impact">
        {sorted.length === 0 && <Empty>No opportunities this week.</Empty>}
        <table className="table">
          <thead>
            <tr>
              <th>Impact</th>
              <th>People</th>
              <th>Why</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((o) => (
              <tr key={o.id}>
                <td>{o.estimatedImpact.toFixed(2)}</td>
                <td>{o.involvedTeammates.map(l.name).join(' + ')}</td>
                <td>{o.sharedContext}</td>
                <td>{o.status}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <Card title="Reports delivered">
        {sent.length === 0 && <Empty>No weekly report has been sent yet. The first one goes out a week after the agent starts.</Empty>}
        {sent.map((n) => (
          <details key={n.id}>
            <summary>{dateTime(n.createdAt)}</summary>
            <pre className="report">{n.body}</pre>
          </details>
        ))}
      </Card>
    </div>
  );
}
