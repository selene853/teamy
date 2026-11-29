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

Limits to know about:

- **Rate limit.** Without a token GitHub allows 60 requests an hour, so Teamy reads only the 100 most recent open and 100 recent closed items and skips per-pull-request file lookups. With a token it reads up to 500 of each and looks up files for 30 open pull requests, which is what lets it spot two pull requests editing the same file.
- **Last editor.** GitHub's issue list does not say who last edited an item, so the assignee is used. As a result, any dependency between two different people is flagged as a dependency conflict.
- **Polling.** Changes are picked up on each inspection (every 5 minutes by default), not pushed.
- **Token storage.** The token stays in the server's memory. It is not written to disk and is never sent back to the UI.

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

It checks `http://localhost:8787` every 30 seconds. Set `TEAMY_API` or `TEAMY_UI` to point it elsewhere. To see what it would show without opening a window, run `swift run --package-path pet -c release TeamyGhost --status`.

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
