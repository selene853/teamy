/**
 * Rule-based assistant. It answers from live agent data (no LLM): who is
 * affected, why something was flagged, what needs attention.
 */
import type { Conflict, CoopOpportunity, PendingResolution, TeammateId } from '../src/types.js';
import type { Runtime } from './runtime.js';

export interface AssistantContext {
  kind?: 'conflict' | 'opportunity';
  id?: string;
}

export interface AssistantAction {
  label: string;
  kind: 'notify';
  teammateId: string;
  text: string;
  relatedEntityId: string;
}

export interface AssistantReply {
  answer: string;
  actions: AssistantAction[];
  suggestions: string[];
}

const TYPE_REASON: Record<Conflict['type'], string> = {
  resource: 'two teammates changed the same file',
  decision: 'work items in the same area target different versions of the same dependency',
  dependency: 'an item depends on another item that was closed, blocked or changed by someone else',
};

const SEVERITY_REASON: Record<Conflict['severity'], string> = {
  high: 'It is high because a blocked item is in play, or three or more teammates are affected.',
  medium: 'It is medium because two teammates are affected or an item is in progress.',
  low: 'It is low because one teammate is affected and nothing is in progress or blocked.',
};

export function answer(rt: Runtime, question: string, ctx: AssistantContext): AssistantReply {
  const q = question.toLowerCase();
  const name = (id: string) => rt.getTeammates().find((t) => t.id === id)?.name ?? id;
  const items = new Map(rt.getItems().map((i) => [i.id as string, i]));
  const itemLabel = (id: string) => `#${id} ${items.get(id)?.title ?? ''}`.trim();

  const conflict =
    ctx.kind === 'conflict' && ctx.id ? rt.cycle.getConflicts().get(ctx.id as Conflict['id']) : undefined;
  const opp =
    ctx.kind === 'opportunity' && ctx.id ? rt.cycle.getOpportunities().get(ctx.id as CoopOpportunity['id']) : undefined;
  const resolution = conflict
    ? [...rt.cycle.getResolutions().values()].find((r: PendingResolution) => r.conflictId === conflict.id)
    : undefined;

  if (conflict) {
    const people = conflict.affectedTeammates.map(name);
    const notifyActions = (who: TeammateId[]): AssistantAction[] =>
      who.map((t) => ({
        label: `Notify ${name(t)}`,
        kind: 'notify',
        teammateId: t,
        text: `Heads up from the Team Lead about conflict ${conflict.id}: ${conflict.affectedWorkItems.map(itemLabel).join(' and ')}.`,
        relatedEntityId: conflict.id,
      }));
    const suggestions = ['Who is affected?', 'Why was this flagged?', 'What happens if I approve?'];

    if (/who|affect|involved/.test(q)) {
      const linked = conflict.affectedWorkItems.map(itemLabel).join('; ');
      return {
        answer: `${people.join(', ')} are affected. Work items: ${linked}.`,
        actions: notifyActions(conflict.affectedTeammates),
        suggestions,
      };
    }
    if (/why|flag|detect|reason/.test(q)) {
      return {
        answer: `Teamy flagged this because ${TYPE_REASON[conflict.type]}. ${SEVERITY_REASON[conflict.severity]}`,
        actions: [],
        suggestions,
      };
    }
    if (/approve|happen|execute|apply/.test(q)) {
      const approvers = resolution?.requiredApprovers.map(name).join(', ') ?? 'none';
      return {
        answer: resolution
          ? `Approving records your approval. Required approvers: ${approvers}. Once the Team Lead or every required approver approves, the agent executes the plan and marks the affected items in progress. Current status: ${resolution.status.replace('_', ' ')}.`
          : 'There is no resolution proposal for this conflict yet.',
        actions: [],
        suggestions,
      };
    }
    if (/deadline|escalat|when/.test(q)) {
      return {
        answer: `Status is ${conflict.status.replace('_', ' ')}. Escalation deadline: ${conflict.escalationDeadline.toISOString()}.`,
        actions: [],
        suggestions,
      };
    }
    return {
      answer: `This is a ${conflict.severity} ${conflict.type} conflict between ${people.join(' and ')}. Ask who is affected, why it was flagged, or what approving does.`,
      actions: [],
      suggestions,
    };
  }

  if (opp) {
    const people = opp.involvedTeammates.map(name).join(' and ');
    const suggestions = ['Why suggest this?', 'Who is involved?'];
    if (/who|involved/.test(q)) {
      return { answer: `${people}. Related items: ${opp.relatedWorkItems.map(itemLabel).join('; ')}.`, actions: [], suggestions };
    }
    return {
      answer: `${opp.sharedContext}. Suggested action: ${opp.suggestedAction}. Estimated impact ${opp.estimatedImpact.toFixed(2)} out of 1.`,
      actions: opp.involvedTeammates.map((t) => ({
        label: `Notify ${name(t)}`,
        kind: 'notify' as const,
        teammateId: t,
        text: `Cooperation idea: ${opp.suggestedAction}`,
        relatedEntityId: opp.id,
      })),
      suggestions,
    };
  }

  // General questions
  const open = [...rt.cycle.getConflicts().values()].filter((c) => c.status !== 'resolved');
  const high = open.filter((c) => c.severity === 'high');
  const pending = [...rt.cycle.getResolutions().values()].filter((r) => r.status === 'awaiting_approval');
  const coop = [...rt.cycle.getOpportunities().values()].filter((o) => o.status === 'open');
  const suggestions = ['What needs me?', 'Give me a status summary'];
  if (/need|attention|urgent|first/.test(q)) {
    return {
      answer: high.length
        ? `${high.length} high-severity conflict${high.length > 1 ? 's need' : ' needs'} you first. Then ${pending.length} resolution${pending.length === 1 ? '' : 's'} awaiting approval.`
        : `Nothing is high severity. ${pending.length} resolution${pending.length === 1 ? ' is' : 's are'} awaiting approval.`,
      actions: [],
      suggestions,
    };
  }
  return {
    answer: `${open.length} open conflict${open.length === 1 ? '' : 's'} (${high.length} high), ${pending.length} awaiting approval, ${coop.length} cooperation opportunit${coop.length === 1 ? 'y' : 'ies'}. Select a conflict to ask about it.`,
    actions: [],
    suggestions,
  };
}
