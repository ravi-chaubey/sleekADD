# Decisions

| Date | Decision | By |
|---|---|---|
| 2026-12-28 | New, separate, open-source project | Owner |
| 2026-12-28 | Name: sleekADD (plugin `sleekadd`, commands `/sleekadd:...`, config `.sleekadd/`) | Owner |
| 2026-12-28 | Licence: Apache-2.0 | Owner |
| 2026-12-28 | sleekADD gives the framework, agents and setup; it does not write product code | Owner |
| 2026-12-28 | Architecture documents use OKF (Open Knowledge Format) in `docs/okf`; working state stays off main | Owner |
| 2026-12-28 | One context branch per project, inside that project's own repository; no separate context repository | Owner |
| 2026-12-28 | The context branch is an orphan branch without a pull request | Planner; owner may change it |
| 2026-12-28 | Node.js 20+, no runtime dependencies | Planner; owner may change it |
| 2026-12-28 | Setup runs in a fixed order: requirements, plan, design system, architecture, rules, release, communication, plugins and skills, shared knowledge | Owner |
| 2026-12-28 | The architect proposes monolith or microservices; a person approves | Owner agreed |
| 2026-12-28 | No fixed pull request line limit; each pull request builds, passes tests and is easy to review | Owner |
| 2026-12-28 | Agents never hold deploy keys; the pipeline's secret store does | Planner; owner may change it |
| 2026-12-28 | One editable model table with aliases: planners on opus (or fable), developers on sonnet, judges on opus medium, final judge on the top setting, test runner on haiku | Owner |
| 2026-12-28 | Proof goes in the pull request description, never in git: screenshots for UI, test logs for backend, server logs after deploy | Owner |
| 2026-12-28 | Agents run the app locally before a commit; setup writes run steps for web, Android emulator and iOS simulator | Owner |
| 2026-12-28 | Every agent answers people in 3W1H1I: What, Why, Where, How, Impact | Owner |
| 2026-12-28 | Human answers use choice prompts with fixed options | Owner |
| 2026-12-28 | Context and token budget with caps on summaries, briefs and reports | Owner |
| 2026-12-28 | Practices catalog: setup picks practices that fit the project; speed is measured with DORA metrics, not promised | Owner asked; metrics are the planner's |
| 2026-12-28 | Contract first: an agreed contract and a stub API let a client team start before the real API exists | Owner |
| 2026-12-28 | Health check command | Owner asked; planner shaped it |
| 2026-12-28 | Declutter command: measure start-up context, archive old context files, keep history in git | Owner asked; planner shaped it |
| 2026-12-28 | Shared lessons: optional at setup; a lesson binds all agents only after a person approves it | Owner |
| 2026-12-28 | Daily work plan is a proposal a lead confirms; sleekADD never sends messages on its own | Planner; owner may change it |
| 2026-12-28 | Version 1 uses background subagents in worktrees, not experimental agent teams | Planner; owner may change it |
