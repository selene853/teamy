import { useMemo, useState } from 'react';
import { dateTime, words } from '../format';
import { makeLookup } from '../model';
import type { AppState } from '../types';
import { Card, Empty } from './Common';

export function AuditLog({ state, query }: { state: AppState; query: string }) {
  const l = makeLookup(state);
  const [type, setType] = useState('all');
  const [failed, setFailed] = useState(false);
  const types = useMemo(() => [...new Set(state.audit.map((e) => e.actionType))].sort(), [state.audit]);
  const q = query.toLowerCase();
  const rows = state.audit.filter(
    (e) =>
      (type === 'all' || e.actionType === type) &&
      (!failed || e.outcome === 'failure') &&
      (!q || `${e.detail} ${e.actionType} ${e.actorId} ${e.affectedTeammates.join(' ')}`.toLowerCase().includes(q)),
  );

  return (
    <div className="page">
      <h2 className="page-title">Audit log</h2>
      <p className="muted">Every action the agent and its users have taken. Entries cannot be edited or removed.</p>
      <Card
        title={`${rows.length} entr${rows.length === 1 ? 'y' : 'ies'}`}
        action={
          <span className="filters">
            <label className="check-label">
              <input type="checkbox" checked={failed} onChange={(e) => setFailed(e.target.checked)} /> Failures only
            </label>
            <select value={type} onChange={(e) => setType(e.target.value)} aria-label="Action type">
              <option value="all">All actions</option>
              {types.map((t) => (
                <option key={t} value={t}>
                  {words(t)}
                </option>
              ))}
            </select>
          </span>
        }
      >
        {rows.length === 0 && <Empty>No entries match.</Empty>}
        <table className="table">
          <thead>
            <tr>
              <th>Time</th>
              <th>Actor</th>
              <th>Action</th>
              <th>Detail</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((e) => (
              <tr key={e.id} className={e.outcome === 'failure' ? 'row-bad' : ''}>
                <td className="nowrap">{dateTime(e.timestamp)}</td>
                <td className="nowrap">{e.actorId === 'agent' ? 'Agent' : l.name(e.actorId)}</td>
                <td className="nowrap">{words(e.actionType)}</td>
                <td className="wrap">{e.detail}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
