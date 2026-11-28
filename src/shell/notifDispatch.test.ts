import { describe, it, expect, vi } from 'vitest';
import { createNotifDispatch } from './notifDispatch.js';
import { createAuditWriter } from './auditWriter.js';
import { AuditActionType } from '../types.js';
import type { Notification, Teammate, TeammateId, NotificationId } from '../types.js';

const notif: Notification = {
  id: 'n1' as NotificationId,
  recipientId: 't1' as TeammateId,
  subject: 'conflict',
  severity: 'high',
  body: 'x',
  relatedEntityId: 'c1',
  createdAt: new Date(0),
};
const mate = (over: Partial<Teammate> = {}): Teammate => ({
  id: 't1' as TeammateId,
  name: 'A',
  preferredChannel: 'in_app',
  secondaryChannel: 'email',
  role: 'teammate',
  ...over,
});
const ok = async () => ({ ok: true }) as const;
const fail = async () => ({ ok: false, error: 'boom' }) as const;

describe('NotifDispatch.send', () => {
  it('delivers via primary and does not touch secondary', async () => {
    const audit = createAuditWriter();
    const email = vi.fn(ok);
    const d = createNotifDispatch({ in_app: ok, email }, audit);
    const r = await d.send(notif, mate());
    expect(r.ok && r.channel).toBe('in_app');
    expect(email).not.toHaveBeenCalled();
    expect(audit.query({})).toHaveLength(1);
  });

  it('falls back to secondary and logs both attempts', async () => {
    const audit = createAuditWriter();
    const d = createNotifDispatch({ in_app: fail, email: ok }, audit);
    const r = await d.send(notif, mate());
    expect(r.ok && r.channel).toBe('email');
    const types = audit.query({}).map((e) => e.actionType);
    expect(types).toEqual([AuditActionType.NotificationFailed, AuditActionType.NotificationSent]);
  });

  it('treats a throwing primary as failure', async () => {
    const audit = createAuditWriter();
    const d = createNotifDispatch(
      { in_app: async () => { throw new Error('down'); }, email: ok },
      audit,
    );
    const r = await d.send(notif, mate());
    expect(r.ok && r.channel).toBe('email');
    expect(audit.query({})[0]?.detail).toContain('down');
  });

  it('reports failure when all channels fail', async () => {
    const audit = createAuditWriter();
    const d = createNotifDispatch({ in_app: fail, email: fail }, audit);
    const r = await d.send(notif, mate());
    expect(r.ok).toBe(false);
    expect(r.attempts).toHaveLength(2);
    expect(audit.query({}).every((e) => e.outcome === 'failure')).toBe(true);
  });

  it('uses only the configured channel when no secondary exists', async () => {
    const audit = createAuditWriter();
    const email = vi.fn(ok);
    const d = createNotifDispatch({ in_app: fail, email }, audit);
    const r = await d.send(notif, { id: 't1' as TeammateId, name: 'A', preferredChannel: 'in_app', role: 'teammate' });
    expect(r.ok).toBe(false);
    expect(email).not.toHaveBeenCalled();
  });

  it('fails an attempt when the channel has no sender', async () => {
    const audit = createAuditWriter();
    const d = createNotifDispatch({ email: ok }, audit);
    const r = await d.send(notif, mate());
    expect(r.ok && r.channel).toBe('email');
  });
});
