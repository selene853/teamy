---
inclusion: fileMatch
fileMatchPattern: "src/core/conflict*.ts"
---
# Adding a conflict type to Teamy

A conflict type is one definition in `src/core/conflictTypes.ts`. The engine, the resolution engine, the assistant, the API and the dashboard all read from it. Follow these rules for every new type.

## Rules for a detector
- It is a pure function in `src/core/conflictDetectors.ts`. No clock reads other than the `now` argument, no network, no files, no randomness.
- It has the signature `(snapshot, existing, escalationThresholdMs, now) => Conflict[]` and returns only conflicts that are not already in `existing`. Deduplicate with `registryKey(type, itemIds)`.
- It only looks at open work items (skip `closed`), unless the rule is specifically about closed ones.
- It uses only fields that `WorkItem` really has. If it needs new data, add an optional field to `WorkItem` in `src/types.ts`, fill it in the connector, and make the detector do nothing when the field is missing. Keep line numbers or flags, not file contents.
- Severity comes from `scoreSeverity`. A type may raise it, never lower it, and must say so in its `flags` text.
- It must be explainable in plain words from the conflict and its work items alone. No LLM calls, no guessing.

## Rules for the definition
Every field of `ConflictTypeDef` is shown to people, so write for the Team Lead:
- `origin`: `'custom'` for every type added with this steering doc. Only the four types that ship with Teamy are `'built-in'`. The dashboard lists custom types in its Custom section.
- `summary`: one sentence, what Teamy found.
- `flags`: the exact condition, including any token or data requirement.
- `evidence`: what the warning shows.
- `action`: what to do next, in general terms.
- `reason`: finishes the sentence "Teamy flagged this because ...".
- `headline` and `finding`: use only `ExplainContext` (`name`, `item`). Name the people and the item numbers. If an item is missing, return the generic fallback instead of throwing.
- `proposeAction`: the text a resolution proposal carries. It must start with "Resolve ...".
Every warning must answer: what happened, why it matters, what to do next.

## Steps, in order
1. Add the id to `ConflictType` in `src/types.ts`. The compiler then reports every place that needs the new type.
2. Write the detector in `src/core/conflictDetectors.ts`.
3. Add the definition to `src/core/conflictTypes.ts` and to `CONFLICT_TYPES` and `CONFLICT_TYPE_LIST`.
4. Write tests (see below).
5. If it needs demo data, add it to the seed in `server/runtime.ts` so the dashboard and demo show it. Do not change the existing seeded conflicts.
6. Add a criterion to Requirement 3 in `.kiro/specs/teammate-ai-agent/requirements.md`, and a correctness property to `design.md` with a "Validates" line.
7. Update the type table in `README.md`.
8. Run `npm test` and `npm run typecheck`. Both must pass.

## Tests every detector needs
- A case that flags, a case that does not, and a case already in the registry that is not reported again.
- Closed items, a single person, and missing data must not flag.
- A fast-check property that states the rule (for example: flags exactly when the condition holds, and does not depend on the order of the items).
- `conflictTypes.test.ts` already checks that every type is registered and describable. Do not weaken it.

## Do not
- Do not read or store code, comments or secrets from the workspace.
- Do not write to the workspace or to GitHub. Teamy is read-only.
- Do not add a type that cannot be explained with evidence.
- Do not rename or change the behavior of existing types.
