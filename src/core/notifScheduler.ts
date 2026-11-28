/**
 * NotifScheduler — accumulates Notifications and routes them to `immediate`
 * or `deferred` on each `flush(now)` call.
 *
 * Rules (Requirements 5.4, 5.5, 5.6):
 *
 * 1. `severity === 'high'` notifications are always placed in `immediate`,
 *    on every `flush` call, until `acknowledgedAt` is set.
 *
 * 2. Non-high notifications are placed in `immediate` only when the elapsed
 *    time since the last digest flush is ≥ `notifDigestIntervalMs`.
 *    Otherwise they go into `deferred`.
 *
 * 3. Unacknowledged conflict notifications have `renotifyAfter` set to
 *    `createdAt + ackTimeoutMs`. When `flush` is called and `now ≥ renotifyAfter`
 *    for a conflict notification that is still unacknowledged, the notification
 *    is treated as due for immediate re-delivery (severity routing still applies).
 *
 * 4. `lastDigestAt` is updated to `now` whenever non-high (digest-eligible)
 *    notifications are flushed into `immediate` (i.e. the digest window opens).
 */

import type { Notification, NotificationId } from '../types.js';

// ---------------------------------------------------------------------------
// Interface
// ---------------------------------------------------------------------------

export interface NotifScheduler {
  /** Add a notification to the pending queue. */
  enqueue(notification: Notification): void;

  /**
   * Route pending notifications into `immediate` or `deferred`.
   *
   * - Notifications in `immediate` are considered dispatched; they are removed
   *   from the pending queue (unless they are unacknowledged high-severity
   *   conflict notifications that must keep re-appearing).
   * - Notifications in `deferred` remain in the queue for future flushes.
   * - Unacknowledged conflict notifications flushed into `immediate` have their
   *   `renotifyAfter` refreshed to `now + ackTimeoutMs`.
   */
  flush(now: Date): { immediate: Notification[]; deferred: Notification[] };
}

// ---------------------------------------------------------------------------
// Factory
// ---------------------------------------------------------------------------

export function createNotifScheduler(
  notifDigestIntervalMs: number,
  ackTimeoutMs: number,
): NotifScheduler {
  /**
   * The pending queue holds every enqueued notification that has not yet been
   * fully dispatched and acknowledged.
   * - High-severity unacknowledged notifications remain in the queue across
   *   flushes so they keep appearing in `immediate` until acknowledged.
   * - Non-high notifications are removed from the queue once placed in
   *   `immediate` (after the digest window elapses).
   */
  const queue = new Map<NotificationId, Notification>();

  /**
   * Tracks when the last digest (non-high batch) was flushed as `immediate`.
   * Starts at epoch 0 so the very first flush always treats the digest window
   * as elapsed.
   */
  let lastDigestAt: Date = new Date(0);

  return {
    enqueue(notification: Notification): void {
      // For conflict notifications, stamp renotifyAfter when first enqueued
      // (if not already set).
      let n = notification;
      if (n.subject === 'conflict' && n.renotifyAfter === undefined && n.acknowledgedAt === undefined) {
        n = { ...n, renotifyAfter: new Date(n.createdAt.getTime() + ackTimeoutMs) };
      }
      queue.set(n.id, n);
    },

    flush(now: Date): { immediate: Notification[]; deferred: Notification[] } {
      const immediate: Notification[] = [];
      const deferred: Notification[] = [];

      const elapsedSinceDigest = now.getTime() - lastDigestAt.getTime();
      const digestWindowOpen = elapsedSinceDigest >= notifDigestIntervalMs;
      let digestFlushed = false;

      for (const [id, notif] of queue) {
        // Skip acknowledged notifications — they are cleaned up and removed.
        if (notif.acknowledgedAt !== undefined) {
          queue.delete(id);
          continue;
        }

        if (notif.severity === 'high') {
          // Rule 1: high severity always goes to immediate.
          // Refresh renotifyAfter for unacknowledged conflict notifications.
          let updated = notif;
          if (notif.subject === 'conflict') {
            updated = { ...notif, renotifyAfter: new Date(now.getTime() + ackTimeoutMs) };
            queue.set(id, updated);
          }
          immediate.push(updated);
          // High-severity unacknowledged notifications remain in the queue.
        } else {
          // Non-high severity: check if this is a re-notify-due conflict notification.
          const isRenotifyDue =
            notif.subject === 'conflict' &&
            notif.renotifyAfter !== undefined &&
            now >= notif.renotifyAfter;

          if (digestWindowOpen || isRenotifyDue) {
            // Flush into immediate.
            let updated = notif;
            if (notif.subject === 'conflict') {
              // Refresh renotifyAfter since it's being re-delivered.
              updated = { ...notif, renotifyAfter: new Date(now.getTime() + ackTimeoutMs) };
            }
            immediate.push(updated);
            if (digestWindowOpen) digestFlushed = true;
            // Remove from queue — non-high notifications are one-shot once dispatched,
            // unless they are conflict notifications needing re-notify tracking.
            if (notif.subject === 'conflict') {
              queue.set(id, updated);
            } else {
              queue.delete(id);
            }
          } else {
            // Digest window not yet open — defer.
            deferred.push(notif);
          }
        }
      }

      // Advance lastDigestAt when the digest window was open during this flush.
      // This marks "a digest cycle ran at `now`" so that subsequent non-high
      // notifications are deferred for another full `notifDigestIntervalMs`.
      // Only advance when a non-high notification was actually flushed, so an
      // empty flush does not push back the next digest.
      if (digestWindowOpen && digestFlushed) {
        lastDigestAt = now;
      }

      return { immediate, deferred };
    },
  };
}
