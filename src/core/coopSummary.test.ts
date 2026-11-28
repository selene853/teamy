import { describe, it, expect } from 'vitest';
import { buildCoopSummary, WEEK_MS } from './coopSummary.js';
import type { CoopId, CoopOpportunity, TeammateId, WorkItemId } from '../types.js';

const to = new Date(Date.UTC(2025, 0, 15));
const from = new Date(to.getTime() - WEEK_MS);

function opp(id: string, status: CoopOpportunity['status'], impact: number, detectedAt: Date): CoopOpportunity {
  return {
    id: id as CoopId,
    status,
    involvedTeammates: ['alice' as TeammateId, 'bob' as TeammateId],
    relatedWorkItems: ['w' as WorkItemId],
    sharedContext: `ctx-${id}`,
    suggestedAction: 'sync',
    estimatedImpact: impact,
    detectedAt,
  };
}

describe('buildCoopSummary', () => {
  it('groups by status, ranks by impact and excludes opportunities outside the window', () => {
    const inside = new Date(from.getTime() + 1000);
    const s = buildCoopSummary(
      [
        opp('lo', 'open', 0.2, inside),
        opp('hi', 'accepted', 0.9, inside),
        opp('dis', 'dismissed', 0.5, inside),
        opp('old', 'accepted', 0.99, new Date(from.getTime() - 1)),
        opp('future', 'open', 0.99, to),
      ],
      from,
      to,
    );
    expect(s.identified.map((o) => o.id)).toEqual(['hi', 'dis', 'lo']);
    expect(s.accepted.map((o) => o.id)).toEqual(['hi']);
    expect(s.dismissed.map((o) => o.id)).toEqual(['dis']);
    expect(s.body).toContain('Identified (3)');
    expect(s.body).toContain('Accepted (1)');
    expect(s.body).toContain('Dismissed (1)');
    expect(s.body).toContain('ctx-hi');
  });

  it('produces an explicit empty report', () => {
    const s = buildCoopSummary([], from, to);
    expect(s.identified).toHaveLength(0);
    expect(s.body).toContain('Identified (0)');
    expect(s.body).toContain('- none');
  });
});
