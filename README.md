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
