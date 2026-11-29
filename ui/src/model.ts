import { ago } from './format';
import type { AppNotification, AppState, Conflict, Opportunity, WorkItem } from './types';

export type ItemKind = 'conflict' | 'opportunity' | 'report';

export interface InboxItem {
  key: string;
  kind: ItemKind;
  id: string;
  title: string;
  subtitle: string;
  note: string;
  tag: 'high' | 'medium' | 'low' | 'coop' | 'report';
  done: boolean;
  rank: number;
  at: string;
}

export interface Lookup {
  name: (id: string) => string;
  item: (id: string) => WorkItem | undefined;
}

export function makeLookup(s: AppState): Lookup {
  const names = new Map(s.teammates.map((t) => [t.id, t.name]));
  const items = new Map(s.workItems.map((w) => [w.id, w]));
  return { name: (id) => names.get(id) ?? id, item: (id) => items.get(id) };
}

/** The server builds titles from the conflict type registry. */
export function conflictTitle(c: Conflict, _l: Lookup): string {
  return c.title;
}

function conflictNote(c: Conflict, now: number): string {
  if (c.status === 'resolved') return c.resolvedAt ? `Resolved ${ago(c.resolvedAt, now)}` : 'Resolved';
  const r = c.resolution;
  const parts: string[] = [];
  if (c.status === 'escalated' && c.escalatedAt) parts.push(`Escalated ${ago(c.escalatedAt, now)}`);
  if (r?.status === 'awaiting_approval') parts.push(`${r.approvals.length} of ${r.requiredApprovers.length} approved`);
  else if (r) parts.push(`Resolution ${r.status}`);
  return parts.join(' · ') || `Detected ${ago(c.detectedAt, now)}`;
}

const SEVERITY_RANK = { high: 0, medium: 2, low: 3 } as const;

function conflictItem(c: Conflict, l: Lookup, now: number): InboxItem {
  const done = c.status === 'resolved';
  return {
    key: `conflict:${c.id}`,
    kind: 'conflict',
    id: c.id,
    title: conflictTitle(c, l),
    subtitle: `${c.severity[0]!.toUpperCase()}${c.severity.slice(1)} · ${c.affectedTeammates.map(l.name).join(', ')}`,
    note: conflictNote(c, now),
    tag: c.severity,
    done,
    rank: SEVERITY_RANK[c.severity] + (done ? 10 : 0),
    at: c.detectedAt,
  };
}

function oppItem(o: Opportunity, l: Lookup): InboxItem {
  const done = o.status !== 'open';
  return {
    key: `opportunity:${o.id}`,
    kind: 'opportunity',
    id: o.id,
    title: `${o.involvedTeammates.map(l.name).join(' + ')} could work together`,
    subtitle: `Cooperation · impact ${o.estimatedImpact.toFixed(2)}`,
    note: done ? (o.status === 'accepted' ? 'Accepted' : 'Dismissed') : o.sharedContext,
    tag: 'coop',
    done,
    rank: 1 + (done ? 10 : 0) + (1 - o.estimatedImpact) * 0.9,
    at: o.detectedAt,
  };
}

function reportItem(n: AppNotification): InboxItem {
  return {
    key: `report:${n.id}`,
    kind: 'report',
    id: n.id,
    title: 'Weekly cooperation summary',
    subtitle: 'Report',
    note: n.body.split('\n')[0] ?? '',
    tag: 'report',
    done: false,
    rank: 5,
    at: n.createdAt,
  };
}

export function buildItems(s: AppState, kinds: ItemKind[]): InboxItem[] {
  const l = makeLookup(s);
  const now = new Date(s.now).getTime();
  const out: InboxItem[] = [];
  if (kinds.includes('conflict')) out.push(...s.conflicts.map((c) => conflictItem(c, l, now)));
  if (kinds.includes('opportunity')) out.push(...s.opportunities.map((o) => oppItem(o, l)));
  if (kinds.includes('report')) {
    out.push(...s.notifications.filter((n) => n.subject === 'report').map(reportItem));
  }
  return out.sort((a, b) => a.rank - b.rank || new Date(b.at).getTime() - new Date(a.at).getTime());
}


export function findingText(c: Conflict, _l: Lookup): string {
  return c.finding;
}
