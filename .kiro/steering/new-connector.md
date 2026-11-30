---
inclusion: fileMatch
fileMatchPattern: "src/shell/*Connector*.ts"
---
# Adding a source connector to Teamy

A connector turns one platform (GitHub, Figma, ...) into Teamy work items. Teamy reads demo data, or any number of connectors at the same time. `src/shell/multiSource.ts` merges them; a connector only describes its own platform and never needs to know about the others. Use `src/shell/githubConnector.ts` and `src/shell/figmaConnector.ts` as the reference implementations.

## Rules for a connector

- It lives in `src/shell/<platform>Connector.ts` and exports `create<Platform>Connector(opts): WorkspaceConnector` (from `src/shell/workspaceSync.ts`): `subscribe` (a no-op if the platform is polled) and `fetchAll(): Promise<WorkItem[]>`.
- **Read-only.** Only GET requests (or the platform's read-only query endpoint). Never write, comment, label or react on the platform.
- **Credentials** come in through options and are sent only in a request header. Never put them in a URL, a log, an error message or the UI. They stay in memory.
- **Options** always include `fetchImpl?: typeof fetch`, `apiUrl?: string` and `now?: () => Date`, so tests never touch the network or the clock. Add caps (pages, files, days) that keep one poll inside the platform's rate limit.
- **Errors** throw a `<Platform>Error` with a plain sentence for: unreachable, bad token (401/403), not found (404), rate limited (429, with the reset time if the platform gives one). WorkspaceSync handles retries and back-off, so the connector does not retry by itself.
- **Mapping.** Fill every `WorkItem` field from real platform data, and write the mapping as a table in the file's header comment (field, taken from). Pick fields so the existing conflict types work unchanged:
  - `resourceKey`: the thing two people should not edit at once (file, document, board).
  - `assigneeId` and `lastModifiedBy`: the platform's stable lowercase user handle.
  - `codebaseArea`: a path-like grouping prefixed with the platform (`figma/<project>`), so `PROJECT_SCOPE` works.
  - `status`: `closed` for finished work. Skip items with no recent activity rather than inventing activity.
  - Optional fields (`changedFiles`, `figmaRefs`) only when the platform really provides them.
  - Item ids are unique and stable between polls.
- **Privacy.** Keep ids, names, timestamps and positions (lines, frames). Never keep file contents, design content, comment or message text, or version labels. If the platform cannot provide a field, say so in the README limits. Do not guess.
- Parsing helpers (source or URL parsing, diff parsing) are pure, exported and tested on their own.

## Steps, in order

1. Write `src/shell/<platform>Connector.ts`, including a pure `parse<Platform>Source(input)` that accepts the short form and the platform's web URL.
2. Write `src/shell/<platform>Connector.test.ts` (see below).
3. Wire it as a source:
   - `server/runtime.ts`: a `<Platform>Source` type, a field on `SourceOptions`, the kind in `PlatformKind`, its name in `PLATFORM_NAMES` and a new unique two-letter tag in `PLATFORM_TAGS` (`gh`, `fg`, `gl` are taken). Push it onto `platforms` in `createRuntime` like the others. All configured sources run side by side; there is no precedence.
   - `server/index.ts`: read `<PLATFORM>_SOURCE` and `<PLATFORM>_TOKEN` at startup in its own `if` block (independent of the other sources), add `POST /api/source/<platform>`, and add the kind to the `DELETE /api/source/(...)` pattern. The POST route test-connects with the smallest possible read, then sets only its own key: `sourceOpts = { ...sourceOpts, <platform>: ... }`, so the other sources stay connected.
   - UI: `ui/src/types.ts` (the kind in `source.kind` and `ConnectedSource.kind`), `ui/src/api.ts` (`connect<Platform>`, and the kind in `disconnectSource`), `ui/src/components/Settings.tsx` (a `<Platform>Card` like `GitLabCard`: `connected` comes from `state.sources`, Disconnect calls `api.disconnectSource('<platform>')`, and it shows `mine.error`), and the text in `TopBar.tsx`, `Sidebar.tsx` and `App.tsx` that names a single platform.
4. Update Requirement 1.7 in `.kiro/specs/teammate-ai-agent/requirements.md` so it lists the new source.
5. Add the new tag to the id list in the README's "Several sources at once" section.
6. README: a "Connect to <Platform>" section with how to connect, the token scopes, the field mapping table and the limits. Add the environment variables to the Deploy notes.
7. Run `npm test`, `npm run typecheck` and `npm run build:ui`. All three must pass.

## Tests every connector needs

- The mapping: a fake `fetchImpl` with realistic responses gives the expected work items (ids, assignee, last changed, area, resource).
- Stale or out-of-window data is skipped, and the caps hold (count the calls).
- The token goes only in the header. Assert it is not in any URL.
- No content leaks: put secret-looking text in the fake comments, messages or labels and assert it is not in `JSON.stringify(items)`.
- Each error status gives its plain message, and a network failure gives the "Could not reach" message.
- The source parser accepts the short form and the URL, and rejects anything else.
- An engine test: connector items fed to `createConflictEngine` produce the conflict types the mapping is meant to trigger.
- A multi-source test: the connector's items merged with another source through `createMultiConnector` keep unique ids, and the same path in both sources is not a resource or line overlap conflict.

## Do not

- Do not change the meaning of existing `WorkItem` fields, existing connectors, or existing conflict types. If the platform needs a new optional field, add it to `WorkItem` and make sure every detector ignores it when missing.
- Do not namespace ids inside the connector. Return the platform's own ids; `multiSource.ts` adds the tag only when several sources run, so single-source ids stay unchanged.
- Do not make one source depend on another, or let one source's failure stop the others. A connector throws; `multiSource.ts` keeps its last good items.
- Do not add a platform SDK dependency. Use `fetch`.
- Do not store tokens on disk or send them to the UI.
