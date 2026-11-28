import { useMemo, useState } from 'react';
import type { Actions } from '../actions';
import { ago } from '../format';
import { buildItems, makeLookup, type InboxItem, type ItemKind } from '../model';
import type { AppState } from '../types';
import { Badge, Empty } from './Common';
import { ConflictDetail, OpportunityDetail, ReportDetail } from './Detail';

type Filter = 'open' | 'done' | 'all';

interface Props {
  state: AppState;
  title: string;
  kinds: ItemKind[];
  query: string;
  selectedKey: string | null;
  onSelect(key: string | null): void;
  actions: Actions;
  busy: boolean;
}

function matches(item: InboxItem, q: string): boolean {
  if (!q) return true;
  const hay = `${item.title} ${item.subtitle} ${item.note}`.toLowerCase();
  return q
    .toLowerCase()
    .split(/\s+/)
    .every((t) => hay.includes(t));
}

export function InboxView({ state, title, kinds, query, selectedKey, onSelect, actions, busy }: Props) {
  const [filter, setFilter] = useState<Filter>('open');
  const all = useMemo(() => buildItems(state, kinds), [state, kinds]);
  const visible = all.filter(
    (i) => (filter === 'all' || (filter === 'open' ? !i.done : i.done)) && matches(i, query),
  );
  const selected = all.find((i) => i.key === selectedKey) ?? null;
  const lookup = makeLookup(state);
  const now = new Date(state.now).getTime();
  const counts = { open: all.filter((i) => !i.done).length, done: all.filter((i) => i.done).length, all: all.length };

  return (
    <div className="inbox">
      <section className="list-pane" aria-label={title}>
        <header className="list-head">
          <h3>{title}</h3>
          <div className="chips" role="tablist">
            {(['open', 'done', 'all'] as Filter[]).map((f) => (
              <button
                key={f}
                role="tab"
                aria-selected={filter === f}
                className={`chip ${filter === f ? 'on' : ''}`}
                onClick={() => setFilter(f)}
              >
                {f === 'open' ? 'Open' : f === 'done' ? 'Done' : 'All'} {counts[f]}
              </button>
            ))}
          </div>
        </header>
        <div className="list">
          {visible.length === 0 && <Empty>{query ? 'Nothing matches your search.' : 'Nothing here. All clear.'}</Empty>}
          {visible.map((item) => (
            <button
              key={item.key}
              className={`row tag-${item.tag} ${item.key === selectedKey ? 'selected' : ''} ${item.done ? 'done' : ''}`}
              onClick={() => onSelect(item.key)}
            >
              <span className="row-top">
                <Badge tag={item.tag} />
                <span className="row-time">{ago(item.at, now)}</span>
              </span>
              <span className="row-title">{item.title}</span>
              <span className="row-sub">{item.subtitle}</span>
              <span className="row-note">{item.note}</span>
            </button>
          ))}
        </div>
      </section>

      <section className="detail-pane" aria-label="Details">
        {!selected && <Empty>Select an item to see what the agent found and what it proposes.</Empty>}
        {selected?.kind === 'conflict' && (
          <ConflictDetail
            state={state}
            lookup={lookup}
            conflict={state.conflicts.find((c) => c.id === selected.id)!}
            itemKey={selected.key}
            actions={actions}
            busy={busy}
          />
        )}
        {selected?.kind === 'opportunity' && (
          <OpportunityDetail
            lookup={lookup}
            opp={state.opportunities.find((o) => o.id === selected.id)!}
            itemKey={selected.key}
            actions={actions}
            busy={busy}
          />
        )}
        {selected?.kind === 'report' && (
          <ReportDetail note={state.notifications.find((n) => n.id === selected.id)!} />
        )}
      </section>
    </div>
  );
}
