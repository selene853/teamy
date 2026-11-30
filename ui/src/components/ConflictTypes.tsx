import { useState } from 'react';
import type { View } from '../actions';
import type { AppState } from '../types';
import { Card, Empty, StatCard } from './Common';

type ConflictType = string;

const SEVERITY_RULES: { level: 'Low' | 'Medium' | 'High'; rule: string }[] = [
  { level: 'Low', rule: 'One teammate and no work item in progress or blocked.' },
  { level: 'Medium', rule: 'Two teammates, or a work item that is in progress or blocked.' },
  { level: 'High', rule: 'Three or more teammates, or a blocked work item together with one in progress or blocked.' },
];

const WEEK = 7 * 24 * 3_600_000;

interface Props {
  state: AppState;
  onView(v: View): void;
}

export function ConflictTypes({ state, onView }: Props) {
  const [open, setOpen] = useState<ConflictType | null>(null);
  const types = state.conflictTypes;
  const builtIn = types.filter((t) => t.origin === 'built-in');
  const custom = types.filter((t) => t.origin === 'custom');
  const now = new Date(state.now).getTime();
  const count = (t: ConflictType, onlyThisWeek = false) =>
    state.conflicts.filter((c) => c.type === t && (!onlyThisWeek || now - new Date(c.detectedAt).getTime() < WEEK)).length;
  const openCount = (t: ConflictType) => state.conflicts.filter((c) => c.type === t && c.status !== 'resolved').length;
  const flagsThisWeek = types.reduce((n, t) => n + count(t.id, true), 0);

  return (
    <div className="page">
      <h2 className="page-title">Conflict types</h2>
      <p className="muted">
        Teamy flags a conflict when one of these rules matches. Each rule is a tested function in the agent core, and a person
        always approves the fix.
      </p>
      <div className="stats">
        <StatCard label="Built-in types" value={builtIn.length} tone="plain" />
        <StatCard label="Custom types" value={custom.length} tone="plain" />
        <StatCard label="Open conflicts" value={types.reduce((n, t) => n + openCount(t.id), 0)} tone="red" />
        <StatCard label="Flagged this week" value={flagsThisWeek} tone="blue" />
      </div>

      <Card title="Built-in">
        <table className="table">
          <thead>
            <tr>
              <th>Type</th>
              <th>What it flags</th>
              <th>Open</th>
              <th>Total</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {builtIn.map((t) => (
              <tr key={t.id}>
                <td>
                  <button className="link" aria-expanded={open === t.id} onClick={() => setOpen(open === t.id ? null : t.id)}>
                    {t.name}
                  </button>
                </td>
                <td className="wrap">{t.summary}</td>
                <td>{openCount(t.id)}</td>
                <td>{count(t.id)}</td>
                <td>
                  <span className="badge badge-info">ALWAYS ON</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {builtIn.filter((t) => t.id === open).map((t) => (
          <div key={t.id} className="type-detail">
            <h4>{t.name}</h4>
            <dl>
              <dt>When it flags</dt>
              <dd>{t.flags}</dd>
              <dt>Evidence shown</dt>
              <dd>{t.evidence}</dd>
              <dt>Proposed action</dt>
              <dd>{t.action}</dd>
            </dl>
            <button className="ghost soft" onClick={() => onView('conflicts')}>
              Open Conflicts
            </button>
          </div>
        ))}
      </Card>

      <Card title="Severity rules">
        <p className="muted">All types use the same scoring. Severity decides who must approve.</p>
        <table className="table">
          <thead>
            <tr>
              <th>Severity</th>
              <th>When</th>
              <th>Approvers</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>{SEVERITY_RULES[0]!.level}</td>
              <td className="wrap">{SEVERITY_RULES[0]!.rule}</td>
              <td>The affected teammates</td>
            </tr>
            <tr>
              <td>{SEVERITY_RULES[1]!.level}</td>
              <td className="wrap">{SEVERITY_RULES[1]!.rule}</td>
              <td>The affected teammates and the Team Lead</td>
            </tr>
            <tr>
              <td>{SEVERITY_RULES[2]!.level}</td>
              <td className="wrap">{SEVERITY_RULES[2]!.rule}</td>
              <td>The Team Lead, and the conflict is escalated at once</td>
            </tr>
          </tbody>
        </table>
        <p className="muted">The Team Lead&apos;s approval alone is enough to run a resolution.</p>
      </Card>

      <Card title="Custom">
        {custom.length === 0 ? (
          <Empty>No custom conflict types yet. Add one in Kiro with /new-conflict-type.</Empty>
        ) : (
        <table className="table">
          <thead>
            <tr>
              <th>Type</th>
              <th>What it flags</th>
              <th>Open</th>
              <th>Total</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {custom.map((t) => (
              <tr key={t.id}>
                <td>
                  <button className="link" aria-expanded={open === t.id} onClick={() => setOpen(open === t.id ? null : t.id)}>
                    {t.name}
                  </button>
                </td>
                <td className="wrap">{t.summary}</td>
                <td>{openCount(t.id)}</td>
                <td>{count(t.id)}</td>
                <td>
                  <span className="badge badge-info">ALWAYS ON</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        )}
        {custom.filter((t) => t.id === open).map((t) => (
          <div key={t.id} className="type-detail">
            <h4>{t.name}</h4>
            <dl>
              <dt>When it flags</dt>
              <dd>{t.flags}</dd>
              <dt>Evidence shown</dt>
              <dd>{t.evidence}</dd>
              <dt>Proposed action</dt>
              <dd>{t.action}</dd>
            </dl>
            <button className="ghost soft" onClick={() => onView('conflicts')}>
              Open Conflicts
            </button>
          </div>
        ))}
      </Card>

    </div>
  );
}
