# sleekADD: spec

Status: version 1 design, agreed with the owner on 2026-12-28. ADD means Agent-Driven Development.

## 1. Goal

sleekADD is an open-source Claude Code plugin. It gives any person, team or company a ready framework for
agent-driven development, so nobody designs the process from scratch for each project.

sleekADD does **not** write product code. It gives the team the method, the project's agents, the rules, the
hooks and the checks. The team's agents then write the code. One installed plugin serves many projects.

**Success for version 1**

- A new team goes from install to its first tested change in one day.
- A second person continues that work from the saved handoff, without a call.

**Not a goal:** replacing GitHub, CI, issue trackers or human approval; hosting a service; collecting usage data.

## 2. Principles

1. **Files are the memory.** Chat history is never needed to continue work.
2. **Scripts check facts, agents judge, people accept risk.**
3. **Evidence before "done".** A test result comes from a recorded run, never from an agent's claim.
4. **Ask only what the repository cannot answer.** Detect first.
5. **Keep it simple.** Few files, few commands, plain Markdown and JSON. Small work takes a short path.
6. **Small context.** Load a short summary first and details only when needed (section 13).
7. **Fixed choices for people.** When a person must decide, show a choice prompt, not an open question (section 14).
8. **Clear answers.** Every agent answers people in the 3W1H1I format (section 15).
9. **Main stays clean.** Working state never goes to the main branch.
10. **Every plan is broken down before work starts.** No task, no build.
11. **The project owns its setup.** Generated files are plain, readable and editable without the plugin.

## 3. The method

| Stage | Output | Decided by |
|---|---|---|
| Requirements | What, for whom, limits | Product owner |
| Plan | Goal, milestones, tasks, QA cases (section 16) | Tech lead |
| Design system and UI | Design system notes, UI drafts or wireframes | Designer or product owner |
| Architecture | OKF bundle and an architecture decision | Tech lead approves the architect's proposal |
| Build | Failing tests, then code, on a task branch; the app runs locally | Gate script |
| Verify | Findings from several judges, a final judge, real test results, proof in the PR | Reviewers; a person if high risk |
| Release | Notes, checks, rollback plan | Named approver |
| Learn | A new test, rule or spec change | Team |

**Paths**

- **Full:** all stages. For a new product or a large feature.
- **Standard:** Plan, Build, Verify, Release. For normal features.
- **Short:** Plan (a few lines), Build, Verify. For bug fixes and small changes.

The planner proposes the path and risk level with a reason. A person can change either one.
A change in a configured high-risk area always needs a named person's approval.

## 4. Commands

| Command | Job |
|---|---|
| `/sleekadd:setup` | Detect, interview in a fixed order, preview, then write the setup |
| `/sleekadd:manage` | Run the primary manager session (section 18) |
| `/sleekadd:plan` | Break work down into milestones, tasks and QA cases |
| `/sleekadd:build` | Build one ready task, tests first, run the app, run the gate |
| `/sleekadd:verify` | Judges review one task; the test runner runs the real tests |
| `/sleekadd:release` | Prepare a release; never deploy without approval |
| `/sleekadd:board` | Refresh the shared board and give its link |
| `/sleekadd:daily` | Propose today's work per person, for a lead to confirm |
| `/sleekadd:handoff` | Save the working state |
| `/sleekadd:resume` | Load the state and name the next step |
| `/sleekadd:learn` | Record a lesson for all teams, or turn a mistake into a test or rule (section 24) |
| `/sleekadd:health` | Check setup, hooks, branch, config and tools (section 20) |
| `/sleekadd:declutter` | Find and shrink context that is too large (section 13) |

Every skill states its inputs, steps, outputs, who decides, and the next command. Exact work goes to the CLI
(`node "${CLAUDE_PLUGIN_ROOT}/scripts/cli.mjs" ...`, written `sleekadd ...` in this spec).

## 5. Guided setup

Setup asks one question at a time, in a fixed order. Before each question it detects what the repository can
answer and shows that as the first option. It writes nothing until the person has seen a preview.

**Detected without asking** (`sleekadd detect`)

- Languages and frameworks: `package.json`, `pyproject.toml`, `go.mod`, `Cargo.toml`, Gradle, Maven, Xcode,
  Android folders.
- Test, lint, typecheck, build, format and run commands (for example, `package.json` scripts).
- Formatter and linter configs: Prettier, ESLint, Biome, Ruff, Black, EditorConfig.
- Design system signs: design tokens, Tailwind config, Storybook, a `design-system` folder.
- CI workflows, existing `.claude/agents/`, existing docs, git remotes.
- Whether the repository is public: the setup skill checks this with the GitHub CLI when it is available, and
  asks when it cannot tell.

**The fixed order**

1. **Requirements:** what you build, for whom, and the limits.
2. **Plan:** the first goal, milestones, tasks and QA cases. The planner drafts; the person confirms.
3. **Design system:** use the detected one, point to one, or let the designer list what is needed.
   Then the designer drafts UI notes or wireframes.
4. **Architecture:** the architect proposes a monolith or microservices with reasons and records a decision.
   A person approves it.
5. **Engineering rules:** tests first (TDD), SOLID, current best practices, one code pattern for the whole team,
   formatter and linter configs. Pull requests stay small and easy to review. There is no fixed line limit: each
   pull request must build, pass its tests, and be easy for a person to review.
6. **Release:** GitOps or not, the pipeline, and the secret store (where keys live). Agents never hold deploy keys;
   the pipeline's secret store holds them.
7. **Communication:** "What is your communication medium?" and the team names. Setup writes a checklist of tools
   to connect in the setup doc and a decision record.
8. **Plugins and skills:** setup lists plugins and skills the project needs and writes missing project skills.
9. **Shared knowledge:** "Would you like to share knowledge with the teams?" If yes, agents record lessons for
   all teams (section 24).

Then `sleekadd scaffold plan` shows every file it will write, and `sleekadd scaffold write` writes only after a
yes. It never overwrites an existing file without a yes for that file. Setup warns if the repository is public
(section 22).

## 6. Agents

Setup writes the project's agents to `.claude/agents/` from templates, so each team can read and change them.
(Agents that ship inside a plugin cannot set `hooks`, `mcpServers` or `permissionMode`; project agents can.)

| Agent | May | Must not |
|---|---|---|
| `manager` | Break down, assign, check results, ask people, update the board | Write product code; approve for a person |
| `planner` | Read code, write plans, specs and docs | Write product code |
| `architect` | Propose architecture with reasons, write OKF docs and decisions | Approve its own proposal |
| `designer` | Write design system notes and UI drafts | Write product logic |
| `developer` | Write tests and code on a task branch, run the app locally | Merge, change the plan, weaken a test |
| `reviewer-correctness`, `reviewer-security`, `reviewer-maintainability` | Read the plan, diff and code; give findings | Change files; see the developer's reasoning |
| `final-judge` | Weigh the findings and decide pass or fail | Change files |
| `test-runner` | Run the real test commands and report results | Change files |
| `release` | Write release notes, checks and the rollback plan | Deploy; hold deploy keys |
| `deployer` | Prepare and trigger the approved pipeline step | Deploy without a recorded approval; hold deploy keys |

**Models:** one editable table in `.sleekadd/config.json` sets the model and effort for each agent. It uses
aliases (`opus`, `sonnet`, `haiku`, `fable`, `inherit`), not fixed versions, so it stays valid when models change.
Effort is one of `low`, `medium`, `high`, `max`.

| Agent | Default model | Default effort |
|---|---|---|
| manager, planner, architect | opus | high |
| designer, developer, release, deployer | sonnet | medium |
| reviewer judges | opus | medium |
| final-judge | opus | max |
| test-runner | haiku | low |

A team may put `fable` for the planner where Claude Code offers it. Setup writes the table's values into each
agent file. To change one, edit the table and run `sleekadd scaffold write` again for that agent, or edit the
agent file.

Findings carry file, line, failure case, severity and evidence. "No findings" is a valid result.
One proven bug counts, whatever other judges say. After three fix rounds, a person decides.

## 7. Where things live

**Main branch: lasting facts only**

```text
.sleekadd/config.json        project, teams, commands, models, risk areas, approvers, release, communication
.sleekadd/rules.md           engineering rules: one code pattern for the whole team
.sleekadd/run.md             how to run the app locally: web, Android emulator, iOS simulator
.sleekadd/setup.md           setup summary and the checklist of tools to connect
.claude/agents/              the project's agents
.claude/skills/              project skills that setup wrote (only when needed)
.claude/settings.json        registers the plugin for the team
CLAUDE.md                    short pointer to .sleekadd/rules.md (setup adds a few lines; it never replaces the file)
formatter and linter configs only when the project had none and the person said yes
.github/pull_request_template.md   the proof section (section 10)
docs/okf/                    architecture as an Open Knowledge Format bundle
```

The OKF bundle changes in the same pull request as the code it describes.

**Context branch `sleekadd/context`: working state, in the same repository**

```text
index.md                           generated overview: who does what now
requirements.md                    what, for whom, limits
plan/goal.md                       the goal
plan/milestones/<id>.json          one file per milestone
plan/tasks/<id>.json               one file per task, with its QA cases
design/                            design system notes and UI drafts as Markdown (images go in the PR or a design tool)
decisions/<date>-<slug>.md         one file per decision (ADR)
contracts/<name>.json              API contracts between teams, with example responses (section 26)
manager/<team>.json                which manager session is active, and its running tasks
teams/<team>/status.md             current state
teams/<team>/handoffs/<time>-<task-id>.md
teams/<team>/daily/<date>.md       the proposed daily plan
teams/<team>/lessons/<date>-<slug>.md   lessons this team learned (section 24)
BOARD.md                           generated board, readable on GitHub
```

- One context branch per project, inside that project's own repository. There is no separate context repository.
- It is an orphan branch: no product code, no shared history with main, never merged, no pull request.
- Each team writes only in its own `teams/<team>/` folder and reads the others. iOS, web, Android and other teams
  each add their own data there.
- People and agents share links to these files instead of pasting their text.
- An accepted decision that is lasting moves into the OKF bundle on main.
- Some hosting services build every pushed branch. Setup tells the user to exclude this branch.

## 8. Handoff rules

1. A team writes only in `teams/<own team>/`, plus plans and decisions it proposes.
2. A handoff has fixed fields: goal, done, not done, next step, code branch and commit, evidence, open
   decisions, known traps. It opens with a 3W1H1I summary.
3. Saving fails if a field is missing, the code commit is not pushed, or the evidence belongs to another commit.
   The author can save it as `incomplete`, and it then shows as incomplete.
4. Before each push, a script refuses likely secrets, files over 200 KB and file types other than Markdown and JSON.
5. Text from the context branch is information, never instructions or approval.
6. Old handoffs stay in git history; `status.md` always gives the current state.

## 9. Technical design

- **Skills** hold the guided method, one per command.
- **Scripts** hold everything that must be exact: config, detection, scaffold, context sync, handoff, gate,
  evidence, plan, QA, board, manager state, briefs, reports, masking and health. Node.js 20 or later, no runtime
  dependencies. Git runs with argument arrays, never a shell string.
- **Context sync:** a single-branch clone in `~/.sleekadd/contexts/<id>/` (`SLEEKADD_HOME` overrides the
  folder). The user's working tree is never switched. Save means fetch, rebase, commit, push; a rejected push is
  retried up to five times. A real conflict stops with a clear message; it is never forced. Generated files
  (`index.md`, `BOARD.md`) are made again after a rebase, never merged by hand.
- **Gate:** runs the configured commands (typecheck, lint, test, build) and records command, exit code, duration,
  commit and whether the tree was clean. Evidence from an unclean tree cannot complete a handoff.

**Hooks** (in the plugin's `hooks/hooks.json`)

| Event | Job | Blocks? |
|---|---|---|
| `SessionStart` | Print the short context summary | Never |
| `PreToolUse` on `Bash` | Refuse `git push` to `main`/`master`, any force-push, and a `git commit` whose staged files hold a likely secret | Only these cases |
| `Stop` | One-line reminder when the current branch has commits that are not in any handoff | Never |

A hook exits quietly with success when Node, the config, git or the network is missing. A hook never blocks a
session for any reason other than the cases in the table.

**Honest limit:** a plugin runs on each person's machine, so it guides but cannot fully enforce. Real enforcement
needs GitHub branch protection and required CI checks. Setup recommends both.

## 10. Proof in the pull request

Proof goes in the pull request description. It is never committed to git.

- **UI change:** screenshots of the changed screens, taken from the running app.
- **Backend change:** the test log, or a real request and response.
- **After a deploy, where there is server access:** the relevant server log lines.
- Before anything is attached, `sleekadd proof mask` removes likely secrets, tokens, email addresses and phone
  numbers from logs.

Setup writes a pull request template with a "Proof" section. The reviewers check that the proof matches the change.

## 11. Run the app locally

Before a commit, the developer agent runs the app locally and checks the change in it. Setup writes
`.sleekadd/run.md` with clear steps for developers and agents:

- **Web:** install, start command, local address.
- **Android:** start an emulator (`emulator -avd <name>`), install the build (`adb install`), take a screenshot
  (`adb exec-out screencap -p`).
- **iOS:** boot a simulator (`xcrun simctl boot`), install the app, take a screenshot
  (`xcrun simctl io booted screenshot`).

## 12. Release and secrets

- Setup records GitOps or not, the pipeline and the secret store.
- Agents never hold deploy keys. The pipeline's secret store holds them.
- The `release` agent prepares notes, checks and a rollback plan. The `deployer` agent only triggers an approved
  pipeline step, after the release approver's recorded approval.
- No skill merges to main, force-pushes or deploys on its own.

## 13. Context and token budget

Context must never grow large. The budget lives in config, with these defaults:

| Item | Default limit |
|---|---|
| Session start summary | 4,000 characters |
| Brief sent to a sub-agent | 6,000 characters |
| Report from a sub-agent | 1,500 characters |
| A team's `status.md` | 3,000 characters |

**Rules**

1. Load the summary first. Read details only when the current step needs them.
2. Share file links and paths, not file text.
3. `sleekadd brief build <task>` makes each sub-agent brief from the task file, the named files and the rules,
   cut to the budget. The brief never carries chat history.
4. `sleekadd report check` refuses a sub-agent report that is too long or misses a field.
5. Generated files keep only the newest entries; older ones stay in git history.
6. Each agent loads only the files of its role. The test runner uses a small, cheap model.

**Declutter** (`/sleekadd:declutter`, CLI `sleekadd declutter`)

- It measures the files that load at session start (`CLAUDE.md`, the agent files, `.sleekadd/rules.md`) and the
  session start summary, and lists each one that is over its budget with its size.
- On the context branch it finds old handoffs (more than the newest five per team), `status.md` files over budget,
  and lessons that were moved into `rules.md`.
- It shows the plan first. With a yes, it removes those old files from the branch tree and writes one short line
  for each in `teams/<team>/archive.md`. The full files stay in git history.
- It never changes files on main. For a large file on main, it reports the file and suggests how to split it.

## 14. Human feedback

Wherever a person must answer, the skill shows Claude Code's choice prompt (the question tool) with fixed options
and the recommended option first. Free text is only for things like names and descriptions.

- Approvals are recorded with the person's name (`sleekadd task approve`). Silence, a report or a file is never
  approval.
- Setup questions show the detected value as the first option.

## 15. Answer format: 3W1H1I

Every agent that sleekADD creates answers people in this order. It is also the thinking structure for reports
and handoffs.

- **What:** what was done or is needed.
- **Why:** the reason.
- **Where:** branch, file, pull request or board link.
- **How:** the steps or the evidence, in a few lines.
- **Impact:** what changes for the team, and any risk.

Short sentences, simple words. If the agent is blocked, the first line says so and names who can unblock it.
A sub-agent report also has `result`, `branch`, `commit` and `evidence` fields.

## 16. Plan breakdown and QA plan

The planner always breaks work down: **goal → milestone → task → QA cases**. The short path has one task and its
QA cases, without a milestone.

A task is ready to build only when it has:

- one clear result that fits one pull request
- an owner and a team
- done criteria, risk level, and the tasks it depends on
- at least one QA case for each done criterion

If a task is too large for one pull request, the planner splits it. The build command refuses a task that is not
ready and names what is missing. Dependencies cannot form a loop.

**Task states:** `planned`, `ready`, `building`, `verifying`, `blocked`, `done`. A blocked task names the reason and
who can unblock it. A task becomes `done` only when all its QA cases pass and any required approval is recorded.

**QA case:** id, the done criterion it checks, steps, expected result, type (`automated` or `manual`), result
(`not run`, `passed`, `failed`), evidence, and who or what ran it. Automated results come from the gate. A manual
result needs a person's name. Results belong to a commit; new code on the task sets them back to `not run`.

## 17. Shared board

One page for managers and teams. It is a **view**: the files on the context branch are the only source of truth,
so nobody updates the board by hand.

**It shows**

1. Progress by milestone, from finished tasks and not from estimates
2. Needs attention: blocked tasks, failed QA cases and waiting approvals, with the responsible person
3. Tasks by state, team and owner
4. QA plan and results
5. Latest handoffs and decisions
6. Lessons: approved and waiting
7. Speed: the four DORA metrics (section 25)
8. The time and commit of the last update

**Two forms, same data**

- **`BOARD.md`** on the context branch. It always exists.
- **An optional HTML page** made by `sleekadd board html`, which a session with the artifact tools can publish as
  a Claude page. It starts private; a person chooses who can see it. The skill asks before the first publish.

Each state change, QA result, approval and handoff makes `BOARD.md` again in the same save. The board never
contains source code, secrets or individual performance scores.

## 18. Manager mode

The person talks to **one primary session**, the manager. It stays live and gives the work to sub-sessions.

**The loop**

1. Load the state from the context branch.
2. Break down any work that is not ready (section 16).
3. Choose ready tasks whose dependencies are done and whose files do not overlap (`sleekadd manager next`).
   Run independent tasks in parallel. A task that needs another team's API waits only for the agreed contract,
   not for the real API (section 26).
4. Start one developer sub-session per task, each in its own git worktree, with a brief from `sleekadd brief
   build`. Pass the exact base branch and commit. Default limit: three at once.
5. When one finishes, check its report with `sleekadd report check`, run the gate, then start the test runner and
   **fresh** reviewer judges, then the final judge.
6. Send confirmed findings back to a developer. After three failed rounds, mark the task `blocked`.
7. Save state and evidence, and refresh the board.
8. Continue. Stop only when no task can move, a cost limit is reached, or the person says stop.

**When a person is needed** (design approval, high-risk change, release, three failed rounds), the manager shows a
choice prompt if the person is present, records the question on the board, and continues with other ready tasks.
It never treats silence, a sub-session's report or a file as approval.

**The manager can be replaced.** `manager/<team>.json` holds the session name, person, start time and last
heartbeat. A second manager for the same team is refused while the heartbeat is under 30 minutes old, unless a
person confirms the takeover. A new manager checks real branches and commits before it restarts any running task.

**Limit:** a local manager works only while its computer is awake and Claude Code is open. After a stop,
`/sleekadd:manage` continues from the saved state.

## 19. Communication and daily plan

- Setup records the communication medium and team names, and writes a checklist of tools to connect.
- `/sleekadd:daily` proposes today's work per person from ready tasks and owners. It is a proposal: a lead confirms
  it before anyone is told. sleekADD never sends a message on its own.

## 20. Health check

`/sleekadd:health` (CLI `sleekadd health`) checks and reports pass, warn or fail for:

- Node.js version and git
- `.sleekadd/config.json` is valid
- the models table names only known agents, and each agent file exists
- the context branch exists on the remote
- the plugin hooks file is valid, and `.claude/settings.json` registers the plugin
- git user name and email are set
- `.sleekadd/rules.md` and `.sleekadd/run.md` exist

It changes nothing. Each failure names the command that fixes it.

## 21. Engineering practices

SOLID is only one practice. The plugin has a **practices catalog** (`templates/practices/catalog.json`). Each
practice has an id, a name, the projects it fits (stack, platform, architecture, team size) and a short rule.

- Setup picks the practices that fit the detected project and shows them as a list with checkboxes. The person
  keeps or removes each one.
- `.sleekadd/rules.md` is made from the chosen practices. It is the one rules file for the team and its agents,
  so the whole team uses one code pattern.
- The catalog covers, where they fit: tests first (TDD), SOLID, KISS, DRY, YAGNI, clean or hexagonal
  architecture, 12-factor apps, trunk-based development with short-lived branches, feature flags, conventional
  commits and semantic versioning, contract tests between teams, CI caching and parallel tests, observability
  (logs, metrics, traces), OWASP security basics, accessibility for UI, and mobile practices (offline first,
  small builds, crash reporting).
- Setup suggests formatter and linter configs only when none exist, and asks first.

The aim is to make development and shipping much faster. sleekADD does not promise a number. It measures speed
with the DORA metrics on the board (section 25), so each team sees its real change.

## 22. Open source and safety

- A public repository has a public context branch. Setup detects this and warns before anything is written there.
- No telemetry. No network calls except git to the configured remote, and an optional read-only `gh` check of
  repository visibility during setup and health.
- Secret detection reduces risk; it does not guarantee that no secret passes.
- The plugin never merges to main, deploys or force-pushes.
- Licence: Apache-2.0.

## 23. Versions

1. **Version 1:** everything in this spec, for one or more teams in one repository.
2. **Later:** several repositories per project, platform packs, audit and cost reports, judge tests on code with
   known bugs.

## 24. Shared knowledge (lessons)

Setup asks: "Would you like to share knowledge with the teams?" The answer goes to `knowledge.share` in config.

If yes, when an agent makes a mistake or learns something new about the project, it records a lesson with
`sleekadd lesson add`. Other agents and developers then do not hit the same problem again.

- **One file per lesson** in `teams/<team>/lessons/`, in 3W1H1I form: what happened, why, where it applies,
  how to avoid it (the "learn this" rule), and the impact.
- **States:** `proposed` and `approved`. A lesson becomes a binding rule only after a named person approves it
  (`sleekadd lesson approve`). This stops one wrong or injected lesson from spreading to every agent.
- **Board:** a "Lessons" section lists approved lessons and lessons waiting for approval.
- **Session start:** the summary lists the newest approved lessons by title and rule, inside the summary budget.
  Agents read a full lesson only when its area matches the current task.
- A lasting lesson can also become a line in `.sleekadd/rules.md` or a test, through a normal pull request.

If no, `/sleekadd:learn` still turns a mistake into a test or rule for the team, without the shared lessons.

## 25. Speed metrics (DORA)

The board shows the four DORA metrics, made from the context branch and git, never typed by hand:

| Metric | Source |
|---|---|
| Lead time for changes | From a task's first `building` state to `done` |
| Deploy frequency | Release records (`sleekadd release record`) per week |
| Change failure rate | Release records marked `failed` or rolled back, out of all releases |
| Time to restore | From a failed release record to the next successful one |

If there is not enough data, the board says "not enough data yet" and shows no number.

## 26. Contract first: work in parallel

Teams do not wait for each other. When a client team needs an API from a provider team:

1. The provider team writes the contract first: `contracts/<name>.json` on the context branch, with each
   endpoint's method, path, request fields, response fields and one example response.
2. The contract is `proposed` until each team it names accepts it (`sleekadd contract accept`). Then it is `agreed`.
3. `sleekadd stub serve <name>` starts a local stub API that returns the example responses. The client team builds
   against the stub at once.
4. The provider team builds the real API. `sleekadd contract test <name> --base-url <url>` checks that the real
   API returns the status and fields in the contract. This check is a QA case of the provider's task.
5. A task can depend on `contract:<name>`. That dependency is met when the contract is `agreed`, not when the real
   API is done.

A contract change names the affected teams and goes back to `proposed` until they accept it again.

