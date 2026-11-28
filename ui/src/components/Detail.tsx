import type { Actions } from '../actions';
import { clock, cap, dateTime, inFuture, words } from '../format';
import { conflictTitle, findingText, TYPE_LABEL, type Lookup } from '../model';
import type { AppNotification, AppState, Conflict, Opportunity } from '../types';
import { Badge } from './Common';

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="section">
      <h4>{title}</h4>
      {children}
    </div>
  );
}

export function ConflictDetail(props: {
  state: AppState;
  lookup: Lookup;
  conflict: Conflict;
  itemKey: string;
  actions: Actions;
  busy: boolean;
}) {
  const { state, lookup, conflict: c, itemKey, actions, busy } = props;
  const r = c.resolution;
  const now = new Date(state.now).getTime();
  const timeline = state.audit
    .filter((e) => e.conflictId === c.id)
    .slice()
    .reverse();
  const awaiting = r?.status === 'awaiting_approval' && c.status !== 'resolved';
  const leadApproved = r?.approvals.includes(state.teamLeadId);

  return (
    <article>
      <h2>{conflictTitle(c, lookup)}</h2>
      <div className="meta-line">
        <Badge tag={c.severity} />
        <span>
          {TYPE_LABEL[c.type]} · detected {dateTime(c.detectedAt)}
        </span>
        <span className={`status status-${c.status}`}>{cap(words(c.status))}</span>
      </div>

      <Section title="What the agent found">
        <p>{findingText(c, lookup)}</p>
        <ul className="work-items">
          {c.affectedWorkItems.map((id) => {
            const w = lookup.item(id);
            if (!w) return null;
            return (
              <li key={id}>
                <strong>#{w.id}</strong> {w.title}
                <span className="muted">
                  {' '}
                  · {lookup.name(w.assigneeId)} · {words(w.status)} · {w.resourceKey}
                </span>
              </li>
            );
          })}
        </ul>
      </Section>

      <Section title="Proposed resolution">
        {r ? (
          <div className="proposal">
            <p>{r.proposedAction}</p>
            <p className="muted">
              {c.severity === 'high'
                ? 'High severity: escalated to the Team Lead. Automated action is paused until you decide.'
                : c.severity === 'medium'
                  ? 'Medium severity: sent to the affected teammates with a copy to the Team Lead.'
                  : 'Low severity: sent to the affected teammates for their approval.'}
            </p>
          </div>
        ) : (
          <p className="muted">No proposal yet.</p>
        )}
      </Section>

      {r && (
        <Section title="Approvals">
          <ul className="approvals">
            {r.requiredApprovers.map((id) => (
              <li key={id} className={r.approvals.includes(id) ? 'ok' : ''}>
                <span className="check" aria-hidden>
                  {r.approvals.includes(id) ? '✓' : '○'}
                </span>
                {lookup.name(id)}
                {id === state.teamLeadId ? ' (you)' : ''}
                <span className="muted">{r.approvals.includes(id) ? ' approved' : ' pending'}</span>
              </li>
            ))}
          </ul>
          {c.status !== 'resolved' && (
            <p className="muted">Escalation deadline {inFuture(c.escalationDeadline, now)}.</p>
          )}
        </Section>
      )}

      <Section title="Timeline">
        {timeline.length === 0 ? (
          <p className="muted">No events yet.</p>
        ) : (
          <ol className="timeline">
            {timeline.map((e) => (
              <li key={e.id}>
                <span className="t-time">{clock(e.timestamp)}</span>
                <span className={e.outcome === 'failure' ? 'bad' : ''}>{e.detail}</span>
              </li>
            ))}
          </ol>
        )}
      </Section>

      <div className="button-row">
        {awaiting && r ? (
          <>
            <button className="primary" disabled={busy || !!leadApproved} onClick={() => actions.approve(r.id)}>
              Approve
            </button>
            <button className="ghost" disabled={busy} onClick={() => actions.reject(r.id)}>
              Reject
            </button>
          </>
        ) : (
          r && <span className="muted">Resolution {words(r.status)}.</span>
        )}
        <button className="ghost soft" onClick={() => actions.ask(itemKey, 'conflict', c.id, 'Why was this flagged?')}>
          Ask why
        </button>
      </div>
    </article>
  );
}

export function OpportunityDetail(props: {
  lookup: Lookup;
  opp: Opportunity;
  itemKey: string;
  actions: Actions;
  busy: boolean;
}) {
  const { lookup, opp: o, itemKey, actions, busy } = props;
  return (
    <article>
      <h2>{o.involvedTeammates.map(lookup.name).join(' + ')} could work together</h2>
      <div className="meta-line">
        <Badge tag="coop" />
        <span>
          Impact {o.estimatedImpact.toFixed(2)} · detected {dateTime(o.detectedAt)}
        </span>
        <span className={`status status-${o.status}`}>{cap(o.status)}</span>
      </div>
      <Section title="What the agent found">
        <p>{cap(o.sharedContext)}.</p>
        <ul className="work-items">
          {o.relatedWorkItems.map((id) => {
            const w = lookup.item(id);
            return w ? (
              <li key={id}>
                <strong>#{w.id}</strong> {w.title}
                <span className="muted"> · {lookup.name(w.assigneeId)} · {w.codebaseArea}</span>
              </li>
            ) : null;
          })}
        </ul>
      </Section>
      <Section title="Suggested action">
        <p>{o.suggestedAction}</p>
      </Section>
      <div className="button-row">
        {o.status === 'open' ? (
          <>
            <button className="primary" disabled={busy} onClick={() => actions.accept(o.id)}>
              Connect them
            </button>
            <button className="ghost" disabled={busy} onClick={() => actions.dismiss(o.id)}>
              Dismiss
            </button>
          </>
        ) : (
          <span className="muted">{cap(o.status)}. Dismissed ideas are not suggested again.</span>
        )}
        <button className="ghost soft" onClick={() => actions.ask(itemKey, 'opportunity', o.id, 'Why suggest this?')}>
          Ask why
        </button>
      </div>
    </article>
  );
}

export function ReportDetail({ note }: { note: AppNotification }) {
  return (
    <article>
      <h2>Weekly cooperation summary</h2>
      <div className="meta-line">
        <Badge tag="report" />
        <span>{dateTime(note.createdAt)}</span>
      </div>
      <pre className="report">{note.body}</pre>
    </article>
  );
}
