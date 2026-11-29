# Teamy demo video script

Target length: 2:45 (limit 3:00). Platform: macOS, recorded from the real running app on seeded demo data.

## What is true in the app (checked against the code and the running demo)
- `npm run dev` starts the API (8787) and UI (5173). Demo data is seeded, no login.
- "Simulate teammate activity" makes Priya start editing `src/auth/session.ts`, which Ben and Dev are already changing. The agent then finds two new medium-severity resource conflicts: Ben + Priya ("Harden session expiry" / "Fix session cookie flags") and Dev + Priya ("Add session refresh" / "Fix session cookie flags").
- A resolution runs as soon as the Team Lead approves, or when every required approver has approved. For medium conflicts the required approvers are the affected teammates plus the Team Lead, and for high conflicts only the Team Lead. The conflict detail shows "What the agent found", "Approvals" (who has approved), "Timeline", and Approve and Reject buttons, plus a "Why was this flagged?" button.
- The demo data includes a "Line overlap" conflict: Ben (lines 40-62) and Dev (lines 55-80) both edit `src/auth/session.ts`. Priya's simulated change edits lines 8-14 of the same file, so it is flagged as a resource conflict but not as a line overlap. This contrast is worth one sentence if time allows. The "Conflict types" page lists all four rules. Line overlap on real GitHub data needs a token.
- When a resolution runs, it marks the affected work items in progress, sets the conflict to resolved and writes "Resolution executed" and "Conflict resolved" to the audit log.
- Use the simulated conflict for the approval step too, so the video tells one story.
- `npm test`: 14 test files, 158 tests, all passing on the last run.
- Teamy never writes to GitHub. The token is never shown in the UI.

## Timed script

| Time | On screen | Narration |
| --- | --- | --- |
| 0:00-0:15 | Dashboard Overview with the conflicts count and the ghost in the corner. | A merge conflict is the most expensive way to learn that two teammates collided. On a project team, nobody's job is to watch for it. Teamy's job is. |
| 0:15-0:30 | Overview and sidebar. Point at the source tag "Demo data". | Teamy is an AI teammate. It reads your team's GitHub issues and pull requests, read-only, and flags conflicts, cooperation chances and stalled work. A human always decides. |
| 0:30-0:50 | Click **Reset demo data**, then **Simulate teammate activity**. Open the new conflict in Conflicts. | Watch. Priya starts editing the session file that Ben and Dev are already changing. Within one inspection cycle Teamy flags it: two resource conflicts, medium severity. |
| 0:50-1:15 | Conflict detail: "What the agent found", click **Why was this flagged?**, then show the proposal and the Approvals list (pending). | Every warning says what happened, why, and what to do. Ask why, and the assistant explains from live data, no guessing. Teamy proposes a fix but applies nothing until a human approves. |
| 1:15-1:40 | On the same conflict, click **Approve** as the Team Lead. Show the Timeline and the status change. | As Team Lead, I approve. The timeline shows the resolution executed and the conflict resolved. |
| 1:40-1:50 | Audit log view. | Every step lands in an append-only audit log. |
| 1:50-2:00 | Cooperation view, one opportunity, point at the explanation and **Dismiss**. | Teamy also finds chances to cooperate, with the reason and a suggested action. Dismiss one and it never comes back. |
| 2:00-2:15 | Click the ghost (orange or red state), the dashboard opens on the alert. Hover for status. | Teamy Ghost lives on your desktop. It glows orange when approvals wait, and turns red for high severity. Click it and you land on the evidence and the Approve button. |
| 2:15-2:22 | Settings, "GitHub connection" card with an `owner/name` typed and the token field empty. | To use a real repo, enter its name. The connection is read-only. |
| 2:22-2:42 | Kiro segment (see below). | See the Kiro segment. |
| 2:42-2:45 | Repo page or terminal showing `npm install` and `npm run dev`. | Three commands to try it. Teamy, open source under MIT. |

## Kiro segment (2:22-2:42, 20 seconds, one beat per product)

| Time | On screen | Caption | Narration |
| --- | --- | --- | --- |
| 2:22-2:27 | Kiro IDE with the project open and the `.kiro/specs/teammate-ai-agent/` files. | "Specs: 7 requirements, 16 properties" | We built Teamy in Kiro, starting from one spec. |
| 2:27-2:33 | Terminal: `npm test`, ending on "158 passed". | "Property-based tests: fast-check" | The spec's sixteen correctness properties run as property-based tests. |
| 2:33-2:39 | `.kiro/hooks/` file list. | "6 hooks" | Six hooks automate the Devpost write-up, the demo script, adding new conflict types, publishing and Figma. |
| 2:39-2:42 | `.kiro/settings/mcp.json` showing the Figma power. | "Power: Figma MCP. Steering: new-conflict-type" | One steering doc guides new conflict types. |

Run `npm test` before recording so it passes on camera. The commands to type on camera: `npm test`, `ls .kiro/hooks`, `ls .kiro/specs/teammate-ai-agent`.

## Narration word count
Narration (both tables) is counted below. At about 150 words per minute, 2:45 allows about 410 words.

About 268 words including the Kiro segment rows. The 2:22-2:42 row of the first table only points to the segment, so its words are slightly over-counted. That is about 1.8 minutes at 150 words per minute, which fits in 2:45.

## Pre-recording checklist
- [ ] `npm install`, then `npm run dev`. Open http://localhost:5173.
- [ ] Click **Reset demo data** right before recording.
- [ ] Run `npm test` once so it passes.
- [ ] Start the ghost: `npm run pet`. Check it shows up and reacts.
- [ ] Close unrelated windows, quit Slack and mail, turn on Do Not Disturb.
- [ ] Set the screen to 1920x1080.
- [ ] Settings: leave the GitHub token field empty. Never show a token.
- [ ] Use no music, or only music you have the rights to. Show no third-party logos.
- [ ] Keep Figma and the hook runs off camera.

## Recording and upload (macOS)
1. QuickTime Player > File > New Screen Recording, or Cmd+Shift+5. Record the full screen with the microphone on.
2. Record in one or two takes. Trim to 3:00 or less (QuickTime: Edit > Trim).
3. Export at 1080p.
4. Upload to YouTube as Public (or Unlisted with no password). Paste the URL into the Devpost form.

## Kiroween compliance
- Video under 3 minutes: script is 2:45.
- Public on YouTube: you must upload it (not done).
- Shows the project running on the device it was built for: screen recording of the macOS app.
- No copyrighted material: none in the script.
- Public GitHub repo with an MIT LICENSE and `.kiro/` committed: `LICENSE` and `.kiro/hooks/` still need to be committed and pushed.

## Social Blitz post draft
The post must start with the hashtag. It uses only facts from the repo.

> #KiroweenHackathon26 We built Teamy in Kiro: an AI teammate that watches a team's GitHub work, flags conflicts before they collide, and waits for a human to approve every fix. The spec-first workflow gave us 16 correctness properties that we run as property-based tests. Open source, MIT: https://github.com/selene853/teamy

## Bonus Blog outline
Title: "Building Teamy, a conflict-spotting teammate, with Kiro specs and property-based tests"
1. This post was written as part of the Kiroween 2026 hackathon.
2. The problem: teammates collide on the same file or ticket and nobody notices until the merge.
3. Spec first: 7 requirements, a pure-core and I/O-shell design, 16 correctness properties.
4. Property-based tests with fast-check, and what they cover.
5. Hooks that generate the Devpost write-up and demo script from the code.
6. Real data lessons: GitHub's rate limit and the missing "last editor" field.
7. Teamy Ghost: a desktop pet that points you to the evidence.
8. Try it: `npm install`, `npm run dev`.

## Screenshots for the Devpost gallery (3:2, PNG or JPG, under 5 MB each)
No headless browser (Chrome or Playwright) is installed, so these must be taken by hand: Cmd+Shift+4, then Space to capture a window, or resize the browser to 1500x1000 first. Save into `devpost-media/` using these names.

1. `01-overview.png`: Overview with the summary cards. Caption: "Overview of everything the agent is watching."
2. `02-conflict-evidence.png`: a conflict detail with "What the agent found" and Approvals. Caption: "Each warning shows the evidence and who must approve."
3. `03-approve-timeline.png`: the simulated conflict after Approve, with the Timeline. Caption: "Approve, then the timeline records the result."
4. `04-inbox.png`: Inbox triage. Caption: "Inbox triage for the Team Lead."
5. `05-cooperation.png`: a cooperation opportunity. Caption: "Cooperation chances with a reason and suggested action."
6. `06-assistant.png`: the assistant panel after "Why was this flagged?". Caption: "A rule-based assistant explains from live data."
7. `07-audit-log.png`: the audit log. Caption: "An append-only audit log of every decision."
8. `08-ghost-states.png`: the ghost in orange or red next to the dashboard. Caption: "Teamy Ghost on the desktop."
9. `09-conflict-types.png`: the Conflict types page with one type expanded. Caption: "Every rule, its evidence and its proposed action."
10. `10-settings-github.png`: Settings GitHub card with no token entered. Caption: "Read-only GitHub connection."

After saving, check sizes with `sips -g pixelWidth -g pixelHeight devpost-media/*.png` and `ls -l devpost-media`.

## What you must do by hand
Record the video, upload it to YouTube, paste the URL into Devpost, take and upload the screenshots, commit and push `LICENSE` and `.kiro/hooks/`. Devpost cannot be edited from here.
