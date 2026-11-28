import { useState } from 'react';
import { ago, cap } from '../format';
import { makeLookup } from '../model';
import type { AppState } from '../types';
import { Card, Empty } from './Common';

export function Notifications({ state, query }: { state: AppState; query: string }) {
  const l = makeLookup(state);
  const now = new Date(state.now).getTime();
  const [who, setWho] = useState('all');
  const q = query.toLowerCase();
  const rows = state.notifications.filter(
    (n) => (who === 'all' || n.recipientId === who) && (!q || `${n.body} ${l.name(n.recipientId)} ${n.subject}`.toLowerCase().includes(q)),
  );

  return (
    <div className="page">
      <h2 className="page-title">Notifications</h2>
      <p className="muted">Everything the agent has delivered, newest first.</p>
      <Card
        title={`${rows.length} notification${rows.length === 1 ? '' : 's'}`}
        action={
          <select value={who} onChange={(e) => setWho(e.target.value)} aria-label="Recipient">
            <option value="all">Everyone</option>
            {state.teammates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        }
      >
        {rows.length === 0 && <Empty>No notifications.</Empty>}
        <table className="table">
          <tbody>
            {rows.map((n) => (
              <tr key={n.id}>
                <td className="nowrap">{ago(n.createdAt, now)}</td>
                <td className="nowrap">{l.name(n.recipientId)}</td>
                <td className="nowrap">
                  <span className={`badge badge-${n.severity}`}>{cap(n.subject)}</span>
                </td>
                <td className="wrap">{n.body}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
