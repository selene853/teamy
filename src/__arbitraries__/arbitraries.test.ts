import { describe, it, expect } from 'vitest';
import * as fc from 'fast-check';
import {
  arbAgentConfig,
  arbAuditEntry,
  arbAuditFilter,
  arbConflict,
  arbCoopOpportunity,
  arbNotification,
  arbPendingResolution,
  arbTeammate,
  arbWorkItem,
  arbWorkItemEvent,
  arbWorkspaceSnapshot,
} from './index';
import { CONFIG_BOUNDS, AgentConfig } from '../types';

const outOfBounds = (c: AgentConfig) =>
  (Object.keys(CONFIG_BOUNDS) as Array<keyof AgentConfig>).some(
    (k) => c[k] < CONFIG_BOUNDS[k][0] || c[k] > CONFIG_BOUNDS[k][1],
  );

describe('shared arbitraries', () => {
  it('arbWorkItem produces valid items', () => {
    fc.assert(
      fc.property(arbWorkItem(), (w) => {
        expect(w.id.length).toBeGreaterThan(0);
        expect(['open', 'in_progress', 'closed', 'blocked']).toContain(w.status);
        expect(Number.isNaN(w.lastModifiedAt.getTime())).toBe(false);
      }),
      { numRuns: 100 },
    );
  });

  it('arbWorkItemEvent produces well-formed events', () => {
    fc.assert(
      fc.property(arbWorkItemEvent(), (e) => {
        if (e.type === 'deleted') expect(typeof e.id).toBe('string');
        else expect(typeof e.item.id).toBe('string');
      }),
    );
  });

  it('arbTeammate produces valid teammates', () => {
    fc.assert(
      fc.property(arbTeammate(), (t) => {
        expect(['teammate', 'team_lead']).toContain(t.role);
        expect(['in_app', 'email', 'webhook']).toContain(t.preferredChannel);
      }),
    );
  });

  it('arbConflict has consistent timestamps and honours overrides', () => {
    fc.assert(
      fc.property(arbConflict(), (c) => {
        expect(c.escalationDeadline.getTime()).toBeGreaterThan(c.detectedAt.getTime());
        expect(c.affectedWorkItems.length).toBeGreaterThan(0);
        if (c.status === 'resolved') expect(c.resolvedAt).toBeDefined();
      }),
    );
    fc.assert(
      fc.property(arbConflict({ status: 'open' }), (c) => c.status === 'open'),
    );
  });

  it('arbCoopOpportunity has impact in [0,1]', () => {
    fc.assert(
      fc.property(arbCoopOpportunity(), (o) => o.estimatedImpact >= 0 && o.estimatedImpact <= 1),
    );
  });

  it('arbNotification respects severity override', () => {
    fc.assert(fc.property(arbNotification('high'), (n) => n.severity === 'high'));
    fc.assert(fc.property(arbNotification(), (n) => n.body !== undefined));
  });

  it('arbPendingResolution and arbAuditEntry produce valid values', () => {
    fc.assert(fc.property(arbPendingResolution(), (r) => r.requiredApprovers.length > 0));
    fc.assert(
      fc.property(arbAuditEntry(), (a) => ['success', 'failure'].includes(a.outcome)),
    );
  });

  it('arbAuditFilter keeps from <= to', () => {
    fc.assert(
      fc.property(arbAuditFilter(), (f) => !(f.from && f.to) || f.from <= f.to),
    );
  });

  it('arbAgentConfig respects inBounds flag', () => {
    fc.assert(fc.property(arbAgentConfig(true), (c) => !outOfBounds(c)));
    fc.assert(fc.property(arbAgentConfig(false), (c) => outOfBounds(c)));
  });

  it('arbWorkspaceSnapshot keys match item ids', () => {
    fc.assert(
      fc.property(arbWorkspaceSnapshot(), (m) => {
        for (const [k, v] of m) expect(v.id).toBe(k);
      }),
    );
  });
});
