/**
 * Pure Cooperation_Summary report builder (Requirement 2.6).
 * Lists identified, accepted and dismissed opportunities detected in a window.
 */

import type { CoopOpportunity } from '../types.js';

export const WEEK_MS = 7 * 24 * 3_600_000;

export interface CoopSummary {
  from: Date;
  to: Date;
  /** Every opportunity detected in the window, highest impact first. */
  identified: CoopOpportunity[];
  accepted: CoopOpportunity[];
  dismissed: CoopOpportunity[];
  body: string;
}

function line(o: CoopOpportunity): string {
  return `- ${o.id} [impact ${o.estimatedImpact.toFixed(2)}] ${o.sharedContext} (${o.involvedTeammates.join(', ')})`;
}

function section(title: string, list: CoopOpportunity[]): string {
  return [`${title} (${list.length})`, ...(list.length ? list.map(line) : ['- none'])].join('\n');
}

/** Opportunities with `from <= detectedAt < to` are included. */
export function buildCoopSummary(opps: Iterable<CoopOpportunity>, from: Date, to: Date): CoopSummary {
  const identified = [...opps]
    .filter((o) => o.detectedAt.getTime() >= from.getTime() && o.detectedAt.getTime() < to.getTime())
    .sort((a, b) => b.estimatedImpact - a.estimatedImpact);
  const accepted = identified.filter((o) => o.status === 'accepted');
  const dismissed = identified.filter((o) => o.status === 'dismissed');
  const body = [
    `Cooperation summary ${from.toISOString()} to ${to.toISOString()}`,
    section('Identified', identified),
    section('Accepted', accepted),
    section('Dismissed', dismissed),
  ].join('\n\n');
  return { from, to, identified, accepted, dismissed, body };
}
