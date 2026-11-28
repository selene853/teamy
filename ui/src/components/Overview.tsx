import type { Actions, View } from '../actions';
import { ago, clock, words } from '../format';
import { conflictTitle, makeLookup } from '../model';
import type { AppState } from '../types';
import { Badge, Card, Empty } from './Common';
import { SummaryCards } from './SummaryCards';

interface Props {
  state: AppState;
  actions: Actions;
  onView(v: View): void;
  busy: boolean;
}

export function Overview({ state, actions, onView, busy }: Props) {
  const l = makeLookup(state);
  const now = new Date(state.now).getTime();
  const pending = state.conflicts.filter((c) => c.status !== 'resolved' && c.resolution?.status === 'awaiting_approval');
  const waiting = new Map<string, number>();
  for (const c of pending) {
    for (const a of c.resolution!.requiredApprovers) {
      if (!c.resolution!.approvals.includes(a)) waiting.set(a, (waiting.get(a) ?? 0) + 1);
    }
  }
  const topCoop = state.opportunities
    .filter((o) => o.status === 'open')
    .sort((a, b) => b.estimatedImpact - a.estimatedImpact)
    .slice(0, 3);
  const urgent = pending
    .slice()
    .sort((a, b) => (a.severity === 'high' ? -1 : 0) - (b.severity === 'high' ? -1 : 0))
    .slice(0, 4);
  const rep = state.agent.lastReport;

  return (
    <div className="page">
      <h2 className="page-title">Team overview</h2>
      <SummaryCards state={state} />
      <div className="grid-2">
        <Card title="Conflicts needing a decision" action={<button className="link" onClick={() => onView('conflicts')}>View all</button>}>
          {urgent.length === 0 && <Empty>No conflicts are waiting on approval.</Empty>}
          {urgent.map((c) => (
            <button key={c.id} className="mini-row" onClick={() => actions.openItem(`conflict:${c.id}`)}>
              <Badge tag={c.severity} />
              <span className="mini-main">
                <strong>{conflictTitle(c, l)}</strong>
                <span className="muted">{c.affectedTeammates.map(l.name).join(', ')}</span>
              </span>
            </button>
          ))}
        </Card>

        <Card title="Cooperation opportunities" action={<button className="link" onClick={() => onView('cooperation')}>View all</button>}>
          {topCoop.length === 0 && <Empty>No open opportunities.</Empty>}
          {topCoop.map((o) => (
            <div key={o.id} className="coop-row">
              <button className="mini-row" onClick={() => actions.openItem(`opportunity:${o.id}`)}>
                <span className="mini-main">
                  <strong>{o.involvedTeammates.map(l.name).join(' + ')}</strong>
                  <span className="muted">{o.sharedContext}</span>
                </span>
              </button>
              <span className="button-row compact">
                <button className="primary small" disabled={busy} onClick={() => actions.accept(o.id)}>
                  Connect
                </button>
                <button className="ghost small" disabled={busy} onClick={() => actions.dismiss(o.id)}>
                  Dismiss
                </button>
              </span>
            </div>
          ))}
        </Card>

        <Card title="Waiting on people">
          {waiting.size === 0 && <Empty>Nobody is blocking an approval.</Empty>}
          {[...waiting.entries()].map(([id, n]) => (
            <p key={id} className="line">
              <strong>{l.name(id)}</strong>
              <span className="muted">
                {' '}
                · {n} approval{n === 1 ? '' : 's'} pending
              </span>
            </p>
          ))}
        </Card>

        <Card title="Last inspection">
          {!rep ? (
            <Empty>The agent has not run yet.</Empty>
          ) : rep.skipped ? (
            <p className="line">Skipped: {rep.skipped}.</p>
          ) : (
            <>
              <p className="line">
                {rep.newConflicts} new conflict{rep.newConflicts === 1 ? '' : 's'}, {rep.newOpportunities} new
                opportunit{rep.newOpportunities === 1 ? 'y' : 'ies'}, {rep.escalated} escalated,{' '}
                {rep.dispatched} notification{rep.dispatched === 1 ? '' : 's'} sent.
              </p>
              {rep.pollFailed && <p className="line bad">The workspace could not be reached.</p>}
              {state.agent.lastRunAt && <p className="muted">{ago(state.agent.lastRunAt, now)}</p>}
            </>
          )}
        </Card>

        <div className="span-2">
          <Card title="Recent activity" action={<button className="link" onClick={() => onView('audit')}>View full audit log</button>}>
            {state.audit.length === 0 && <Empty>No activity yet.</Empty>}
            <ul className="activity">
              {state.audit.slice(0, 8).map((e) => (
                <li key={e.id}>
                  <span className="t-time">{clock(e.timestamp)}</span>
                  <span className={e.outcome === 'failure' ? 'bad' : ''}>
                    <span className="muted">{words(e.actionType)}: </span>
                    {e.detail}
                  </span>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </div>
    </div>
  );
}
