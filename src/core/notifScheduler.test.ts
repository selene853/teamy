import { describe, it, expect } from 'vitest';
import { createNotifScheduler } from './notifScheduler.js';
import type { Notification, NotificationId, TeammateId } from '../types.js';

const DIGEST = 60 * 60_000;
const ACK = 2 * 60 * 60_000;
const T0 = new Date('2024-01-01T00:00:00Z');
const at = (ms: number) => new Date(T0.getTime() + ms);

function notif(id: string, over: Partial<Notification> = {}): Notification {
  return {
    id: id as NotificationId,
    recipientId: 'tm-1' as TeammateId,
    subject: 'cooperation',
    severity: 'low',
    body: 'b',
    relatedEntityId: 'e',
    createdAt: T0,
    ...over,
  };
}

describe('NotifScheduler', () => {
  it('always returns high-severity notifications as immediate until acknowledged', () => {
    const s = createNotifScheduler(DIGEST, ACK);
    s.enqueue(notif('h', { severity: 'high', subject: 'conflict' }));
    expect(s.flush(at(0)).immediate.map((n) => n.id)).toEqual(['h']);
    expect(s.flush(at(1000)).immediate.map((n) => n.id)).toEqual(['h']);
    expect(s.flush(at(2000)).deferred).toEqual([]);
  });

  it('stops returning a high notification once acknowledged', () => {
    const s = createNotifScheduler(DIGEST, ACK);
    s.enqueue(notif('h', { severity: 'high' }));
    s.flush(at(0));
    s.enqueue(notif('h', { severity: 'high', acknowledgedAt: at(10) }));
    const r = s.flush(at(20));
    expect(r.immediate).toEqual([]);
    expect(r.deferred).toEqual([]);
  });

  it('defers non-urgent notifications within the digest window and releases at the boundary', () => {
    const s = createNotifScheduler(DIGEST, ACK);
    s.enqueue(notif('a'));
    expect(s.flush(at(0)).immediate.map((n) => n.id)).toEqual(['a']); // first digest
    s.enqueue(notif('b'));
    const early = s.flush(at(DIGEST - 1));
    expect(early.immediate).toEqual([]);
    expect(early.deferred.map((n) => n.id)).toEqual(['b']);
    const onTime = s.flush(at(DIGEST));
    expect(onTime.immediate.map((n) => n.id)).toEqual(['b']);
    expect(onTime.deferred).toEqual([]);
  });

  it('an empty flush does not consume the digest window', () => {
    const s = createNotifScheduler(DIGEST, ACK);
    s.flush(at(0));
    s.enqueue(notif('a'));
    expect(s.flush(at(1000)).immediate.map((n) => n.id)).toEqual(['a']);
  });

  it('stamps renotifyAfter = createdAt + ackTimeoutMs on conflict notifications and re-delivers when due', () => {
    const s = createNotifScheduler(DIGEST, ACK);
    s.enqueue(notif('c', { subject: 'conflict', severity: 'medium' }));
    expect(s.flush(at(0)).immediate).toHaveLength(1); // digest flush
    // within digest window and before renotify: nothing
    expect(s.flush(at(1000)).immediate).toEqual([]);
    const due = s.flush(at(ACK));
    expect(due.immediate.map((n) => n.id)).toEqual(['c']);
    expect(due.immediate[0]?.renotifyAfter).toEqual(at(2 * ACK));
  });

  it('keeps retaining unacknowledged conflicts but drops them once acknowledged', () => {
    const s = createNotifScheduler(DIGEST, ACK);
    s.enqueue(notif('c', { subject: 'conflict', severity: 'low' }));
    s.flush(at(0));
    s.enqueue(notif('c', { subject: 'conflict', severity: 'low', acknowledgedAt: at(5) }));
    expect(s.flush(at(ACK)).immediate).toEqual([]);
  });
});
