/**
 * NotifDispatch — delivers Notifications via the teammate's primary channel,
 * falling back to the secondary channel on failure.
 *
 * Requirements: 5.1, 5.2, 5.3
 *
 * - Only the teammate's configured channels are used (5.2).
 * - Every attempt (success or failure) is written to the audit log (5.3).
 * - Channel transports are injected via a ChannelSender map (5.1).
 */

import { randomUUID } from 'node:crypto';
import { AuditActionType } from '../types.js';
import type {
  AuditId,
  DeliveryResult,
  Notification,
  Teammate,
} from '../types.js';
import type { AuditWriter } from './auditWriter.js';

export type Channel = Teammate['preferredChannel'];

/** Transport for one channel. May return a failed result or throw. */
export type ChannelSender = (
  notification: Notification,
  teammate: Teammate,
) => Promise<DeliveryResult>;

export type ChannelSenders = Partial<Record<Channel, ChannelSender>>;

export interface DeliveryAttempt {
  channel: Channel;
  ok: boolean;
  error?: string;
}

export type DispatchResult =
  | { ok: true; channel: Channel; attempts: DeliveryAttempt[] }
  | { ok: false; error: string; attempts: DeliveryAttempt[] };

export interface NotifDispatch {
  send(notification: Notification, teammate: Teammate): Promise<DispatchResult>;
}

export class ChannelNotifDispatch implements NotifDispatch {
  constructor(
    private readonly senders: ChannelSenders,
    private readonly audit: AuditWriter,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async send(notification: Notification, teammate: Teammate): Promise<DispatchResult> {
    const channels: Channel[] = [teammate.preferredChannel];
    if (
      teammate.secondaryChannel !== undefined &&
      teammate.secondaryChannel !== teammate.preferredChannel
    ) {
      channels.push(teammate.secondaryChannel);
    }

    const attempts: DeliveryAttempt[] = [];

    for (const channel of channels) {
      const attempt = await this.tryChannel(channel, notification, teammate);
      attempts.push(attempt);
      this.record(notification, teammate, attempt);
      if (attempt.ok) {
        return { ok: true, channel, attempts };
      }
    }

    return {
      ok: false,
      error: `All channels failed: ${attempts.map((a) => `${a.channel}: ${a.error}`).join('; ')}`,
      attempts,
    };
  }

  private async tryChannel(
    channel: Channel,
    notification: Notification,
    teammate: Teammate,
  ): Promise<DeliveryAttempt> {
    const sender = this.senders[channel];
    if (!sender) {
      return { channel, ok: false, error: `channel not configured: ${channel}` };
    }
    try {
      const result = await sender(notification, teammate);
      return result.ok
        ? { channel, ok: true }
        : { channel, ok: false, error: result.error };
    } catch (err) {
      return {
        channel,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  private record(
    notification: Notification,
    teammate: Teammate,
    attempt: DeliveryAttempt,
  ): void {
    this.audit.append({
      id: randomUUID() as AuditId,
      timestamp: this.now(),
      actionType: attempt.ok
        ? AuditActionType.NotificationSent
        : AuditActionType.NotificationFailed,
      actorId: 'agent',
      affectedWorkItems: [],
      affectedTeammates: [teammate.id],
      outcome: attempt.ok ? 'success' : 'failure',
      detail: attempt.ok
        ? `Notification ${notification.id} delivered via ${attempt.channel}`
        : `Notification ${notification.id} failed via ${attempt.channel}: ${attempt.error}`,
    });
  }
}

export function createNotifDispatch(
  senders: ChannelSenders,
  audit: AuditWriter,
  now?: () => Date,
): NotifDispatch {
  return new ChannelNotifDispatch(senders, audit, now);
}
