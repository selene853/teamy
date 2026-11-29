import type { AssistantAction } from './types';

export type View = 'inbox' | 'overview' | 'conflicts' | 'cooperation' | 'conflict-types' | 'reports' | 'notifications' | 'audit' | 'settings';

export interface ChatMessage {
  from: 'agent' | 'user';
  text: string;
  actions?: AssistantAction[];
  suggestions?: string[];
}

export interface Actions {
  approve(resolutionId: string): Promise<void>;
  reject(resolutionId: string): Promise<void>;
  accept(oppId: string): Promise<void>;
  dismiss(oppId: string): Promise<void>;
  ask(key: string, kind: string | undefined, id: string | undefined, text: string): Promise<void>;
  notify(key: string, action: AssistantAction): Promise<void>;
  openItem(key: string): void;
}
