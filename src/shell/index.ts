// Shell layer — I/O adapters (WorkspaceSync, NotifDispatch, AuditWriter)

export { createAuditWriter, InMemoryAuditWriter, matchesFilter } from './auditWriter.js';
export type { AuditWriter, AuditFilter } from './auditWriter.js';

export {
  createWorkspaceSync,
  backoffDelayMs,
  BACKOFF_BASE_MS,
  BACKOFF_CAP_MS,
  UNAVAILABLE_THRESHOLD,
} from './workspaceSync.js';
export type {
  WorkspaceConnector,
  WorkspaceSync,
  WorkspaceSyncDeps,
  PollResult,
} from './workspaceSync.js';

export { createNotifDispatch, ChannelNotifDispatch } from './notifDispatch.js';
export type {
  NotifDispatch,
  Channel,
  ChannelSender,
  ChannelSenders,
  DeliveryAttempt,
  DispatchResult,
} from './notifDispatch.js';
export { createGitHubConnector, parseRepo, GitHubError, REPO_PATTERN } from './githubConnector.js';
export type { GitHubConnectorOptions } from './githubConnector.js';
