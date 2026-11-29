# Devpost answers

## Project name
Teamy

## Elevator pitch
Teamy is an AI teammate that watches your team's GitHub work, flags conflicts before they collide, spots chances to cooperate, and keeps the Team Lead informed.

## About the project

## Inspiration
Team leads spend a lot of manual effort keeping people unblocked and aware of each other's work. Two people edit the same file, someone depends on a ticket that was closed, or two pull requests target different versions of the same dependency, and nobody notices until the merge. This hurts most on small project teams, such as student teams, where nobody's job is coordination. We wanted a teammate that does this watching continuously, so the Team Lead only has to decide, not hunt. Our requirements describe it as an autonomous coordinator that reduces manual overhead while keeping every member informed and unblocked.

## What it does
Picture two teammates on a project. One changes a file, and another teammate's pull request touches the same file. Teamy notices on its next inspection cycle (every 5 minutes by default), shows the Team Lead a warning, proposes a fix, waits for approval, and records the outcome.

For every warning, the detail view has a "What the agent found" section that says what was found and which items and teammates are involved. A "Why was this flagged?" button asks the assistant for the reasoning, and an Approve button lets the Team Lead act. Cooperation suggestions can be dismissed, and dismissed ideas are not suggested again.

What Teamy does on each inspection cycle:

- **Detects conflicts** of four types: two teammates changing the same file (resource), two open pull requests editing the same lines of a file (line overlap, with a GitHub token), work items in the same area targeting different versions of the same dependency (decision), and an item that depends on another item that was closed, blocked or changed by someone else (dependency). A "Conflict types" page lists each rule, its evidence and its proposed action. Each conflict gets a severity of low, medium or high, and unresolved conflicts escalate after a configurable threshold.
- **Finds cooperation opportunities** between teammates, each with a shared-context explanation, a suggested action and an estimated impact between 0 and 1.
- **Proposes resolutions** and waits for a human. A resolution runs only after the Team Lead approves, or after every required approver has approved. Nothing is applied without approval.
- **Keeps an append-only audit log** of every action and decision, including when a conflict is resolved.
- **Reads real GitHub repositories, read-only.** Issues and pull requests become work items. Teamy never writes to GitHub.
- **Answers questions** through a rule-based assistant panel that uses live agent data and no LLM, so each answer traces back to what the agent found.
- **Shows a dashboard** with overview, inbox triage, reports, notifications and the audit log. A "Simulate teammate activity" button makes the agent find a new conflict in demo data, and "Reset demo data" starts over.
- **Appears as Teamy Ghost**, a macOS desktop pet. It floats above your windows and reacts to dashboard state: orange glow when approvals are waiting, red and shaking on a high-severity conflict, blue glow for a new cooperation opportunity, asleep when the agent is paused. Clicking it opens the dashboard at the item it is alerting about, where the evidence and the Approve button are.

**Try it in three commands:** `npm install`, `npm run dev`, then open http://localhost:5173. It runs on seeded demo data with no account needed. To use a real repository, enter `owner/name` (and optionally a token) under Settings.

## How we built it
- **Spec first, in Kiro.** We wrote requirements (7 requirements), a design and a task list (`.kiro/specs/teammate-ai-agent/`) before writing code. The design defines 16 correctness properties, such as "conflict registry status transitions are forward-only" and "the audit log is append-only". We test them with property-based tests (fast-check) next to unit tests (vitest).
- **Pure core, impure shell.** `src/core` holds stateless logic: work item index, conflict engine, cooperation engine, resolution engine, notification scheduler, event bus and config store. `src/shell` holds the I/O adapters: GitHub connector, workspace sync, notification dispatch and audit writer. `src/agent` holds the `InspectionCycle` that ties them together.
- **API.** A Node.js and TypeScript server in `server/` runs the real `InspectionCycle` on seeded demo data or on a connected GitHub repository.
- **UI.** A React and Vite front end in `ui/`.
- **Desktop pet.** A Swift package in `pet/` that uses SwiftUI and AppKit and polls the API every 30 seconds.
- We built it in four steps: the agent core, the UI, the GitHub connector, then the desktop pet with dashboard deep links.

## Challenges we ran into
- **GitHub's rate limit.** Without a token GitHub allows 60 requests an hour. Teamy then reads only the 100 most recent open and 100 recent closed items and skips per-pull-request file lookups. Those lookups are what reveal two pull requests editing the same file, so with a token the connector reads up to 500 items of each kind and looks up files for 30 open pull requests.
- **Missing "last editor" data.** GitHub's issue list does not say who last edited an item, so we use the assignee. As a result, any dependency between two different people is flagged as a dependency conflict, which can over-report. We documented this limit in the README instead of hiding it.
- **Mapping GitHub onto work items.** Status, assignee, dependencies, area and keywords all had to be derived from labels, pull request state, issue text such as "depends on #12", and changed file paths.
- **Keeping secrets safe.** The token stays in the server's memory, is not written to disk and is never sent back to the UI.
- **Showing agent state outside the browser.** The pet had to translate dashboard state into a few clear visual signals and link back to the right place in the dashboard.

## Accomplishments that we're proud of
- A tested core: conflict, cooperation, resolution and scheduling logic is covered by unit tests and property-based tests against 16 written correctness properties.
- The agent runs end to end on seeded demo data and on a live GitHub repository, with an approval step and an audit trail.
- A strictly read-only GitHub connector, so connecting a real repository carries no risk of changing it.
- A desktop pet that turns agent state into something you notice without opening the dashboard, while the evidence stays one click away.
- Setup is three commands, and the project is open source under the MIT license.

## What we learned
- Writing the spec and correctness properties first made the core easy to test exhaustively, because the logic is pure functions with the I/O kept in a thin shell.
- Property-based tests catch edge cases that hand-picked examples miss.
- Real-world data is thinner than a design assumes. Fields such as "last editor" are missing from GitHub's API, so heuristics need to be documented and their false positives understood.
- API rate limits shape the product. We had to decide what to read first and what to skip.
- A rule-based assistant over live data gives answers that are traceable to the agent's own findings.

## What's next for Teamy
- Push updates instead of polling on each inspection.
- Identify the real last editor of a work item, to cut false dependency conflicts.
- Read from more workspace sources beyond GitHub through the same connector interface.

## Built with
kiro, typescript, node.js, react, vite, vitest, fast-check, swift, swiftui, appkit, macos, github-api, html, css

## "Try it out" links
https://github.com/selene853/teamy

## Kiroween category
Frankenstein: Teamy stitches a TypeScript agent core, a Node.js API, a React dashboard, a read-only GitHub connector and a native Swift desktop ghost into one working app.

## Explain how your project meets the main technology requirement
Teamy was built with Kiro. Each product we used and what it does in the project:

- **Kiro IDE:** the environment where we planned and built Teamy, from the spec through the agent core, the API, the UI and the desktop pet. We did not use the Kiro CLI, Web or Crew apps for this project.
- **Specs (spec-driven development):** one spec in `.kiro/specs/teammate-ai-agent/`. `requirements.md` has 7 requirements with acceptance criteria. `design.md` defines the pure-core and impure-shell architecture, the data models and 16 correctness properties. `tasks.md` has 17 checked-off implementation tasks. The spec set the architecture before any code existed.
- **Property-based testing (PBT):** the 16 correctness properties from the design are tested with fast-check, using shared arbitraries in `src/__arbitraries__/`. They cover idempotent work item events, bounded exponential back-off, forward-only conflict status changes, escalation, opportunity ranking and suppression, the notification digest window, config validation and the append-only audit log. These run next to the vitest unit tests.
- **Agent hooks:** 6 hooks in `.kiro/hooks/`. `/project-overview` and `/demo-video` generate the Devpost answers and the demo script from the real code and the Kiroween rules. `/new-conflict-type` walks Kiro through adding a conflict type, so anyone can reuse our process. `push-to-github` publishes the project. `figma-ui-capture` and `figma-ui-sync` connect the UI to Figma.
- **MCP and powers:** the Figma power is configured in Kiro's MCP settings (`https://mcp.figma.com/mcp`) and is used by the two Figma hooks. We added no other MCP servers.
- **Steering docs:** one doc, `.kiro/steering/new-conflict-type.md`. Kiro loads it whenever it works on the conflict engine files. It sets the rules for a detector (pure, evidence in plain words, read-only) and the order of the steps, and the `/new-conflict-type` hook follows it.
- **Custom agents:** we did not use custom agents in this project.

## Project story
Teamy started from one question: what if a team's coordination work, noticing who is about to collide with whom, could be done by a teammate that never gets tired? A Team Lead usually finds out about a clash late, in a merge conflict or a stalled ticket. We wanted the agent to find it first, explain it, and leave the decision to a human.

We wrote the spec before the code. The requirements describe an agent that monitors work items, finds conflicts and cooperation opportunities, proposes resolutions and records everything in an audit log. The design turned that into a pure core of stateless functions and a thin I/O shell, with 16 properties that must always hold. That choice let us test the hard logic, such as conflict detection, severity, escalation and notification timing, without any network or UI.

With the core in place we gave it a face. The first demo was a dashboard on seeded data, with a "Simulate teammate activity" button so anyone can watch the agent find a new conflict. Then we pointed the agent at real GitHub repositories through a read-only connector. Real data was messier than our demo data: GitHub does not say who last edited an item, and the unauthenticated rate limit allows only 60 requests an hour. We worked around both and wrote the limits down in the README.

Last, we built Teamy Ghost, a small desktop pet for macOS. A dashboard is only useful if someone opens it, so the ghost sits on the desktop and changes color and mood when something needs the Team Lead. Clicking it opens the dashboard at the exact conflict, where the evidence and the Approve button are. The ghost adds personality, but the decision always happens where the evidence is.

Teamy is open source under the MIT license. Start it with `npm install` and `npm run dev`.

## Kiroween checklist
- Public GitHub repo: https://github.com/selene853/teamy is the origin remote. Check it is set to public in the GitHub settings before submitting.
- Open-source license: `LICENSE` (MIT) now exists in the repo root. It is not yet committed and pushed, so GitHub's About section will not show it until it is.
- `.kiro/` committed and not ignored: `.gitignore` does not exclude `.kiro/`. `.kiro/specs/` is tracked. `.kiro/hooks/` is not yet committed and must be committed and pushed.
- New project: all four commits are dated 2026-11-28, inside the Submission Period (Oct 30 to Dec 4, 2026, 2:00 pm PT).
- Working app: `npm install` then `npm run dev` runs on seeded demo data without a login. The macOS pet needs macOS 13 or later with Swift tools.
- Demo video: not recorded yet. It must be under 3 minutes, public on YouTube, show the app running on macOS, and use no copyrighted music or third-party logos. `/demo-video` prepares the script.
- Language: all materials are in English.
- Team size: no more than 3 people.

## Bonus prizes
- **Best Demo:** applies automatically to submissions with a top Presentation score.
- **Social Blitz:** needs a public post that starts with #KiroweenHackathon26, shares your favorite thing about Kiro and how it changed your development, and its link in the form.
- **Bonus Blog:** needs a public blog post about Kiro and this build that says it was written for the Kiroween 2026 hackathon, published before Dec 4, 2026.
- **Best Student Project, Best Startup Project, Best Ghost of Kiroween Past, Best Kiro Crew App:** these depend on facts about the team that the repo does not show (student status, a startup, 2025 registration, a Kiro Crew app). Enter them in the form only if they are true for you.
