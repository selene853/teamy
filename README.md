# Teamy

A teammate AI agent that watches a shared workspace, detects conflicts, finds cooperation opportunities and keeps the Team Lead informed.

## Run the UI

```sh
npm install
npm run dev
```

This starts two processes:

- API on http://localhost:8787. It runs the real `InspectionCycle` on seeded demo data.
- UI on http://localhost:5173. Open this one.

Use **Simulate teammate activity** in the sidebar to make the agent find a new conflict, and **Reset demo data** to start over.

## Connect to GitHub

By default the agent runs on demo data. To read a real repository:

- **From the UI:** open Settings, then "GitHub connection", enter `owner/name` and, optionally, a token.
- **At startup:** `GITHUB_REPO=owner/name GITHUB_TOKEN=... npm run dev`

Issues and pull requests become work items. The connection is read-only: Teamy never writes to GitHub. Notifications appear inside Teamy only.

How GitHub data maps to the agent:

| Work item field | Taken from |
| --- | --- |
| status | closed, a `blocked` label, a pull request or `in progress` label, otherwise open |
| assignee | first assignee, else the author |
| dependencies | `depends on #12`, `blocked by #12`, `requires #12` in the body |
| area | an `area:...` label, else the folders of the pull request's biggest changed file |
| keywords | labels and significant title words |
| changed lines | with a token, the line ranges of each open pull request's diff (line numbers only, never the code) |

Limits to know about:

- **Rate limit.** Without a token GitHub allows 60 requests an hour, so Teamy reads only the 100 most recent open and 100 recent closed items and skips per-pull-request file lookups. With a token it reads up to 500 of each and looks up files for 30 open pull requests, which is what lets it spot two pull requests editing the same file.
- **Line overlap needs a token.** The "Line overlap" conflict type compares the lines two open pull requests edit. Without a token Teamy does not read pull request files, so it only sees shared files. GitHub leaves out the diff for very large or binary files, and those files fall back to the shared-file check.
- **Last editor.** GitHub's issue list does not say who last edited an item, so the assignee is used. As a result, any dependency between two different people is flagged as a dependency conflict.
- **Polling.** Changes are picked up on each inspection (every 5 minutes by default), not pushed.
- **Token storage.** The token stays in the server's memory. It is not written to disk and is never sent back to the UI.

## Deploy
The API server also serves the built dashboard, so one Node service runs the whole app. The repo includes a Render Blueprint (`render.yaml`).
1. Push the repo to GitHub.
2. In Render, choose **New > Blueprint**, pick the repo and apply. Render builds with `npm ci --include=dev && npm run build:ui` and starts `npm run server`.
3. Open the `https://teamy-<id>.onrender.com` URL Render shows. That is the link for Devpost.
Notes:
- **No setup needed.** The app runs on demo data. To read a real repository, add `GITHUB_REPO` (and optionally `GITHUB_TOKEN`) as environment variables in Render.
- **Free plan sleeps.** After about 15 minutes idle the first request takes 30 to 60 seconds. Open the link yourself shortly before judging, or use a paid plan.
- **State is in memory.** A restart or redeploy resets the demo data, and **Simulate teammate activity** changes are shared by everyone using the link.
- **Locally:** `npm run build:ui && npm run server`, then open http://localhost:8787.
## Conflict types
Teamy flags five kinds of conflict. The **Conflict types** page in the dashboard lists them with the rule, the evidence and the proposed action.
| Type | Flags |
| --- | --- |
| Resource | two people last changed work items that share a file |
| Decision | work items in the same area target different versions of one dependency (`api-v2` vs `api-v3`, also `schema`, `runtime`, `db`) |
| Dependency | an item depends on one that was closed, blocked or changed by someone else |
| Line overlap | two open pull requests edit overlapping lines of the same file (needs a GitHub token) |
| Out of scope | an open work item's area (or, with a token, a changed file) is outside every path in the `PROJECT_SCOPE` environment variable, for example `PROJECT_SCOPE=src/payments,src/auth`. Does nothing when unset. Checks location only |
Each type is one definition in `src/core/conflictTypes.ts`: its detector, the proposed action and the plain-language explanation. The engine, the resolution engine, the assistant and the dashboard all read from that registry. To add a type:
1. Add its id to `ConflictType` in `src/types.ts`.
2. Write a pure detector in `src/core/conflictDetectors.ts`.
3. Add one definition to `src/core/conflictTypes.ts`. The compiler reports an error until you do.
4. Add tests, then run `npm test` and `npm run typecheck`.
In Kiro you can skip the manual steps: type `/new-conflict-type <your idea>`. The hook follows the steering doc in `.kiro/steering/new-conflict-type.md` and writes the detector, definition, tests, demo data and docs for you.
## Teamy Ghost (desktop pet)

A small ghost that floats above your windows on macOS and reacts to the dashboard. Start Teamy first (`npm run dev`), then:

```sh
npm run pet
```

It needs macOS 13 or later and Apple's Swift tools (Xcode or the Command Line Tools). The first build takes a minute.

| Dashboard state | The ghost |
| --- | --- |
| Nothing needs you | Floats and blinks |
| Conflicts awaiting approval | Bobs faster with an orange glow and says how many |
| High-severity conflict | Turns red, shakes and looks alarmed |
| New cooperation opportunity | Glows blue, smiles and announces it for a few seconds |
| Agent paused or Teamy not running | Goes pale and sleeps |

- **Click** opens the dashboard at what it's alerting about.
- **Drag** moves it. It remembers where you put it.
- **Hover** shows the current status.
- **Right-click** offers Check now, Snooze for 1 hour, and Quit.

It checks `http://localhost:8787` every 30 seconds. Set `TEAMY_API` or `TEAMY_UI` to point it elsewhere.
To run the pet against a deployed Teamy, point both variables at the deployed URL (the server serves the API and the dashboard from the same address):
```sh
TEAMY_API=https://<your-app>.onrender.com TEAMY_UI=https://<your-app>.onrender.com npm run pet
```
The pet is a native macOS app, so it is not part of the website. Run it locally, or show it in the demo video. To see what it would show without opening a window, run `swift run --package-path pet -c release TeamyGhost --status`.

## Other scripts

| Script | Purpose |
| --- | --- |
| `npm test` | Run the unit and property tests |
| `npm run typecheck` | Typecheck the core, server and UI |
| `npm run build:ui` | Build the UI for production |

## Layout

- `src/` core logic (`core`), I/O adapters (`shell`) and the orchestrator (`agent`)
- `server/` demo API and rule-based assistant
- `ui/` React + Vite front end
