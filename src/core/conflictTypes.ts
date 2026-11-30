/**
 * Conflict type registry. One definition per conflict type holds everything the
 * agent, the API and the dashboard need to know about it: how to detect it,
 * what to propose, and how to explain it in plain words.
 *
 * To add a type: add its id to `ConflictType` in types.ts, write a detector
 * (a pure function), then add one definition below. The engine, the resolution
 * engine, the assistant and the dashboard read from this registry.
 */
import type { Conflict, ConflictType, TeammateId, WorkItem, WorkItemId } from '../types.js';
import type { ConflictRegistry } from '../types.js';
import {
  detectConcurrentEdits,
  detectDecisionConflicts,
  detectDependencyConflicts,
  detectDesignClashes,
  detectLineOverlaps,
  detectOutOfScope,
  findLineOverlap,
  findSharedDesign,
  findOutOfScopePath,
  parseScope,
} from './conflictDetectors.js';

/** What a definition may look up while it explains a conflict. */
export interface ExplainContext {
  name(id: TeammateId | string): string;
  item(id: WorkItemId | string): WorkItem | undefined;
}

export type DetectFn = (
  snapshot: ReadonlyMap<WorkItemId, WorkItem>,
  existing: ConflictRegistry,
  escalationThresholdMs: number,
  now: Date,
) => Conflict[];

export interface ConflictTypeDef {
  id: ConflictType;
  /** 'built-in' for the types that ship with Teamy, 'custom' for types added with /new-conflict-type. */
  origin: 'built-in' | 'custom';
  /** Short name, for example "Resource". */
  name: string;
  /** Label used on a conflict, for example "Resource conflict". */
  label: string;
  /** One sentence for lists. */
  summary: string;
  /** When the detector flags a conflict. */
  flags: string;
  /** What the warning shows as evidence. */
  evidence: string;
  /** The proposed action, in general terms. */
  action: string;
  /** Finishes the sentence "Teamy flagged this because ...". */
  reason: string;
  detect: DetectFn;
  /** The action text attached to a resolution proposal. */
  proposeAction(conflict: Conflict): string;
  /** Short title for lists. */
  headline(conflict: Conflict, ctx: ExplainContext): string;
  /** The evidence sentence shown in the detail view. */
  finding(conflict: Conflict, ctx: ExplainContext): string;
}

function firstTwo(c: Conflict, ctx: ExplainContext): [WorkItem | undefined, WorkItem | undefined] {
  const [a, b] = c.affectedWorkItems;
  return [a ? ctx.item(a) : undefined, b ? ctx.item(b) : undefined];
}

const NO_ITEMS = 'Teamy found overlapping changes between these work items.';

const resource: ConflictTypeDef = {
  id: 'resource',
  origin: 'built-in',
  name: 'Resource',
  label: 'Resource conflict',
  summary: 'Two teammates change the same file.',
  flags: 'Two open work items share the same resource (for example a file) and were last changed by different people.',
  evidence: 'The shared resource, both work items and both people.',
  action: 'Coordinate with teammates to merge or serialise the changes.',
  reason: 'two teammates changed the same file',
  detect: detectConcurrentEdits,
  proposeAction: (c) =>
    `Resolve concurrent edit conflict on shared resource: ` +
    `coordinate with teammates to merge or serialise changes on work items [${c.affectedWorkItems.join(', ')}].`,
  headline(c, ctx) {
    const [a] = c.affectedWorkItems;
    const file = (a && ctx.item(a)?.resourceKey) || 'the same file';
    return `Both editing ${file}`;
  },
  finding(c, ctx) {
    const [a, b] = firstTwo(c, ctx);
    if (!a || !b) return NO_ITEMS;
    return `${ctx.name(a.lastModifiedBy)} (#${a.id}) and ${ctx.name(b.lastModifiedBy)} (#${b.id}) are both changing ${a.resourceKey}.`;
  },
};

const decision: ConflictTypeDef = {
  id: 'decision',
  origin: 'built-in',
  name: 'Decision',
  label: 'Decision conflict',
  summary: 'Same area, different versions of one dependency.',
  flags:
    'Two open work items in the same area carry different versions of the same family, such as api-v2 and api-v3. The families checked are api, schema, runtime and db.',
  evidence: 'The area, both work items and the two conflicting version keywords.',
  action: 'Align on one target version before continuing.',
  reason: 'work items in the same area target different versions of the same dependency',
  detect: detectDecisionConflicts,
  proposeAction: (c) =>
    `Resolve decision conflict: align on the target API/schema version ` +
    `across work items [${c.affectedWorkItems.join(', ')}] before proceeding.`,
  headline(c) {
    const [a, b] = c.affectedWorkItems;
    return `Conflicting decisions: #${a} vs #${b}`;
  },
  finding(c, ctx) {
    const [a, b] = firstTwo(c, ctx);
    if (!a || !b) return NO_ITEMS;
    const versions = (w: WorkItem) => w.keywords.filter((k) => /-v\d/.test(k)).join(', ');
    return `#${a.id} and #${b.id} both work in ${a.codebaseArea} but target different versions of the same dependency (${versions(a)} vs ${versions(b)}).`;
  },
};

const dependency: ConflictTypeDef = {
  id: 'dependency',
  origin: 'built-in',
  name: 'Dependency',
  label: 'Dependency conflict',
  summary: 'An item depends on one that was closed, blocked or changed by someone else.',
  flags:
    'An open work item lists a dependency that is now closed or blocked, or is owned by another person who is not the depender.',
  evidence: 'The depender, the dependency, its status and who changed it.',
  action: 'Notify the depender and re-check the dependency chain.',
  reason: 'an item depends on another item that was closed, blocked or changed by someone else',
  detect: detectDependencyConflicts,
  proposeAction: (c) =>
    `Resolve dependency conflict: notify the depender and re-evaluate ` +
    `the work item dependency chain for [${c.affectedWorkItems.join(', ')}].`,
  headline(c) {
    const [a, b] = c.affectedWorkItems;
    return `Dependency issue: #${a} depends on #${b}`;
  },
  finding(c, ctx) {
    const [a, b] = firstTwo(c, ctx);
    if (!a || !b) return NO_ITEMS;
    const what =
      b.status === 'closed' ? 'closed' : b.status === 'blocked' ? 'blocked' : `changed by ${ctx.name(b.lastModifiedBy)}`;
    return `#${a.id} depends on #${b.id}, which was ${what} without ${ctx.name(a.assigneeId)} being told.`;
  },
};

const overlap: ConflictTypeDef = {
  id: 'overlap',
  origin: 'built-in',
  name: 'Line overlap',
  label: 'Line overlap conflict',
  summary: 'Two changes edit the same lines of one file.',
  flags:
    'Two open pull requests, last changed by different people, edit overlapping lines of the same file. Needs a GitHub token, because the line ranges come from the pull request diffs.',
  evidence: 'The file and the line ranges each change edits. Teamy keeps line numbers only, not the code.',
  action: 'Agree who edits those lines first, or merge the two changes by hand.',
  reason: 'two changes edit overlapping lines of the same file, so they will probably conflict when merged',
  detect: detectLineOverlaps,
  proposeAction: (c) =>
    `Resolve line overlap: agree who changes the shared lines first, then rebase the other change, ` +
    `for work items [${c.affectedWorkItems.join(', ')}].`,
  headline(c, ctx) {
    const [a, b] = firstTwo(c, ctx);
    const o = a && b ? findLineOverlap(a, b) : undefined;
    return o ? `Same lines in ${o.filename}` : 'Overlapping line changes';
  },
  finding(c, ctx) {
    const [a, b] = firstTwo(c, ctx);
    if (!a || !b) return NO_ITEMS;
    const o = findLineOverlap(a, b);
    if (!o) return NO_ITEMS;
    const lines = (r: readonly [number, number]) => (r[0] === r[1] ? `line ${r[0]}` : `lines ${r[0]}-${r[1]}`);
    return `${ctx.name(a.lastModifiedBy)} (#${a.id}) edits ${lines(o.a)} and ${ctx.name(b.lastModifiedBy)} (#${b.id}) edits ${lines(o.b)} of ${o.filename}.`;
  },
};

/** The in-scope areas, read from the PROJECT_SCOPE environment variable at detection time. */
function projectScope(): string[] {
  return parseScope(process.env['PROJECT_SCOPE']);
}
const scope: ConflictTypeDef = {
  id: 'scope',
  origin: 'custom',
  name: 'Out of scope',
  label: 'Out-of-scope conflict',
  summary: 'Open work touches an area outside the project scope.',
  flags:
    'An open work item has a codebase area, or (with a GitHub token) a changed file, outside every area listed in the PROJECT_SCOPE environment variable (comma-separated paths such as src/payments,src/auth). Does nothing when PROJECT_SCOPE is not set. It checks location only, not whether the change fits the brief. Severity comes from the standard scoring and is never lowered.',
  evidence: 'The work item, the teammate, the area or file outside scope, and the in-scope list it was checked against.',
  action: 'Check the change against the project brief, then widen the scope or move the change.',
  reason: 'a work item touches an area outside the project scope the Team Lead listed',
  detect: (snapshot, existing, ms, now) => detectOutOfScope(snapshot, existing, ms, now, projectScope()),
  proposeAction: (c) =>
    `Resolve out-of-scope change: check the work in [${c.affectedWorkItems.join(', ')}] against the project brief, ` +
    `then either widen the project scope or move the change.`,
  headline(c, ctx) {
    const a = c.affectedWorkItems[0] ? ctx.item(c.affectedWorkItems[0]) : undefined;
    const path = a ? findOutOfScopePath(a, projectScope()) : undefined;
    return path ? `Outside scope: ${path}` : 'Outside project scope';
  },
  finding(c, ctx) {
    const a = c.affectedWorkItems[0] ? ctx.item(c.affectedWorkItems[0]) : undefined;
    if (!a) return 'Teamy found work outside the project scope.';
    const sc = projectScope();
    const path = findOutOfScopePath(a, sc);
    if (!path) return `#${a.id} is outside the project scope.`;
    return `${ctx.name(a.lastModifiedBy)} (#${a.id}) is changing ${path}, which is outside the project scope (${sc.join(', ')}).`;
  },
};
const design: ConflictTypeDef = {
  id: 'design',
  origin: 'custom',
  name: 'Design clash',
  label: 'Design clash conflict',
  summary: 'Two people work from the same Figma file or frame.',
  flags:
    'Two open work items, last changed by different people, point at the same Figma frame, or one points at the whole file. From the Figma source the frames come from open comments (needs a Figma token); from GitHub they come from Figma links in the description. Links to different frames of one file do not count. Severity comes from the standard scoring and is never lowered.',
  evidence: 'The Figma file (and frame if both name one), both work items and both people. Teamy keeps file and frame ids only, not design content or comment text.',
  action: 'Agree who owns the design change, or split the work by frame, before both edit it.',
  reason: 'two people work on the same Figma design, so their changes may contradict each other',
  detect: detectDesignClashes,
  proposeAction: (c) =>
    `Resolve design clash: agree who owns the shared Figma design, or split it by frame, ` +
    `for work items [${c.affectedWorkItems.join(', ')}].`,
  headline(c, ctx) {
    const [a, b] = firstTwo(c, ctx);
    const s = a && b ? findSharedDesign(a, b) : undefined;
    const name = s?.a.fileName ?? s?.b.fileName;
    return s ? `Same Figma design${name ? `: ${name}` : ''}` : 'Shared Figma design';
  },
  finding(c, ctx) {
    const [a, b] = firstTwo(c, ctx);
    if (!a || !b) return NO_ITEMS;
    const s = findSharedDesign(a, b);
    if (!s) return NO_ITEMS;
    const name = s.a.fileName ?? s.b.fileName;
    const what = `${name ? `the Figma file "${name}"` : `Figma file ${s.fileKey}`}${s.nodeId ? ` (frame ${s.nodeId})` : ''}`;
    return `${ctx.name(a.lastModifiedBy)} (#${a.id}) and ${ctx.name(b.lastModifiedBy)} (#${b.id}) both work on ${what}.`;
  },
};
/** Typed as a Record so a type missing from the registry is a compile error. */
export const CONFLICT_TYPES: Record<ConflictType, ConflictTypeDef> = { resource, decision, dependency, overlap, scope, design };

/** Registration order is also detection order. */
export const CONFLICT_TYPE_LIST: ConflictTypeDef[] = [resource, decision, dependency, overlap, scope, design];

export function conflictTypeDef(id: ConflictType): ConflictTypeDef {
  return CONFLICT_TYPES[id];
}

/** The parts of a definition that are safe to send to the dashboard (no functions). */
export interface ConflictTypeInfo {
  id: ConflictType;
  origin: 'built-in' | 'custom';
  name: string;
  label: string;
  summary: string;
  flags: string;
  evidence: string;
  action: string;
}

export function describeConflictTypes(): ConflictTypeInfo[] {
  return CONFLICT_TYPE_LIST.map(({ id, origin, name, label, summary, flags, evidence, action }) => ({
    id,
    origin,
    name,
    label,
    summary,
    flags,
    evidence,
    action,
  }));
}
