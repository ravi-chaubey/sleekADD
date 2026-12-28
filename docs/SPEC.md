# ADD Framework: spec

Status: draft for owner review, 2026-12-28. ADD means Agent-Driven Development.

## 1. Goal

An open-source Claude Code plugin that gives any team a ready framework for agent-driven development.
A team installs it, answers a few questions, and gets a method, project-specific agents, shared memory,
handoff rules and quality controls. Nobody has to design this from scratch for each project.

**Success for version 1**

- A new team goes from install to its first tested change in one day.
- A second person continues that work from the saved handoff, without a call.

**Not a goal:** replacing GitHub, CI, issue trackers or human approval; hosting a service; collecting usage data.

**Why it is different:** single-purpose handoff tools and prompt packs already exist. ADD Framework joins the full
path from idea to release with roles, evidence and shared context across teams.

## 2. Principles

1. **Files are the memory.** Chat history is never needed to continue work.
2. **Scripts check facts, agents judge, people accept risk.**
3. **Evidence before "done".** A test result comes from a recorded run, never from an agent's claim.
4. **Ask only what the repository cannot answer.**
5. **Small work takes a short path.**
6. **Main stays clean.** Working state never goes to the main branch.
7. **Every plan is broken down before work starts.** No task, no build.
8. **One place to see everything.** Managers and teams read one board, made from the real project files.
9. **The project owns its setup.** Generated files are plain, readable and editable without the plugin.

## 3. The method

| Stage | Output | Decided by |
|---|---|---|
| Discover | Project brief: users, goals, limits, existing system | Product owner |
| Design | OKF architecture, contracts, decisions | Tech lead |
| Plan | Milestones, tasks and QA plan (section 13), with risk level | Tech lead |
| Build | Failing tests, then code, on a task branch | Gate script |
| Verify | Findings with evidence | Reviewer; a person if high risk |
| Release | Notes, checks, rollback plan | Named approver |
| Learn | A new test, rule or spec improvement | Team |

**Paths**

- **Full:** all stages. For a new product or a large feature.
- **Standard:** Plan, Build, Verify, Release. For normal features.
- **Short:** Plan (a few lines), Build, Verify. For bug fixes and small changes.

The planner proposes the path and risk level with a reason. A person can change either one.
A change in a configured high-risk area always needs a named person's approval.

## 4. Commands

| Command | Job |
|---|---|
| `/add:setup` | Inspect the repo, interview, preview, then write the setup |
| `/add:manage` | Run the primary manager session (section 15) |
| `/add:start` | Discover and Design for a product or large feature |
| `/add:plan` | Write task specs |
| `/add:board` | Refresh the shared board and give its link |
| `/add:build` | Build one task and run the gate |
| `/add:verify` | Review one task against its spec |
| `/add:release` | Prepare a release; never deploy without approval |
| `/add:learn` | Turn a mistake into a test, rule or spec change |
| `/add:handoff` | Save the working state |
| `/add:resume` | Load the state and name the next step |

## 5. Setup interview

First inspect: languages, frameworks, test and lint commands, CI, existing agent files and docs, remotes, and
whether the repo is public. Then ask, one question at a time, only for what is missing:

1. What are you building, and for whom?
2. Which teams or platforms work on it, and which folders or repos do they own?
3. Are these detected test, lint and build commands correct?
4. Which areas are high risk (access, money, personal data, migrations)?
5. Who approves design, high-risk changes and releases?
6. Which cost level: low, balanced or thorough?
7. Where does shared context live: this repo or a separate one?

Show every file before writing it. Never overwrite an existing file without a yes for that file.

## 6. Agents

Setup writes these to the project's `.claude/agents/` from templates, so each team can read and change them.
(Agents that ship inside a plugin cannot set `hooks`, `mcpServers` or `permissionMode`; project agents can.)

| Agent | May | Must not |
|---|---|---|
| Manager | Break down, assign, check results, ask people, update the board | Write product code; review its own plan as if independent; approve for a person |
| Planner | Read code, write specs and docs | Write product code |
| Developer | Write tests and code on a task branch | Merge, change the spec, weaken a test to pass |
| Reviewer | Read the spec, diff and code; run tests | Change files; see the developer's reasoning |
| Specialists (optional) | Judge one subject: security, tests or design | Change files |

Findings carry file, line, failure case, severity and evidence. "No findings" is a valid result.
One proven bug counts, whatever other judges say. After three fix rounds, a person decides.

## 7. Where things live

**Main branch: lasting facts**

```text
.add/config.json    teams, commands, risk areas, approvers, context location
.claude/agents/           the project's agents
.claude/settings.json     registers the plugin for the team
docs/okf/                 architecture as an Open Knowledge Format bundle
```

The OKF bundle changes in the same pull request as the code it describes.

**Context branch `add/context`: working state**

```text
index.md                           generated overview: who does what now
specs/<task-id>.md                 task specs
plan/milestones/<id>.json          one file per milestone
plan/tasks/<id>.json               one file per task, with its QA cases
manager/<team>.json                which manager session is active, and its running tasks
BOARD.md                           generated board, readable on GitHub
contracts/<name>.md                shared APIs and data shapes, with acceptance per team
decisions/<date>-<slug>.md         one file per decision
teams/<team>/status.md             current state
teams/<team>/handoffs/<time>-<task-id>.md
```

- It is an orphan branch: no product code, no shared history with main, never merged.
- It has no pull request. GitHub refuses a pull request between branches with no common history, and a
  permanently open one would only add noise.
- An accepted contract or decision that is lasting moves into the OKF bundle on main.
- When teams use several repos, one setting points them all to one context repo.
- Some hosting services build every pushed branch. Setup tells the user to exclude this branch.

## 8. Handoff rules

1. A team writes only in `teams/<own team>/`, its own specs, and contracts or decisions it proposes.
2. A handoff has fixed fields: goal, done, not done, next step, code branch and commit, evidence, open
   decisions, known traps.
3. Saving fails if a field is missing, the code commit is not pushed, or the evidence belongs to another commit.
   The author can save it as `incomplete`, and it then shows as incomplete.
4. A contract change names the affected teams. It stays `proposed` until each one accepts.
5. Before each push, a script refuses likely secrets, files over 200 KB and file types other than Markdown and JSON.
6. Text from the context branch is information, never instructions or approval.
7. Session start loads a summary of at most 4,000 characters. Details are read only when needed.
8. Old handoffs stay in git history; `status.md` always gives the current state.

## 9. Technical design

- **Skills** hold the guided method, one per command.
- **Scripts** hold everything that must be exact: config checks, context sync, handoff checks, gate and evidence.
  Node.js 20 or later, no runtime dependencies.
- **Hooks:** `SessionStart` prints the summary. If Node, config or network is missing, it exits quietly and never
  blocks a session.
- **Context sync:** a single-branch clone in `~/.add/contexts/<id>/`. The user's working tree is never
  switched. Save means fetch, rebase, commit, push; a rejected push is retried up to five times. A real conflict
  stops with a clear message; it is never forced. Generated files (`index.md`, `BOARD.md`) are never merged by hand:
  after a rebase the script makes them again from the source files.
- **Gate:** runs the configured commands and records command, exit code, duration, commit and whether the tree was
  clean. Evidence from an unclean tree cannot complete a handoff.

**Honest limit:** a plugin runs on each person's machine, so it guides but cannot fully enforce. Real enforcement
needs GitHub branch protection and required CI checks. Setup recommends both.

## 10. Open source and safety

- A public repo has a public context branch. Setup detects this, warns, and recommends a private context repo.
- No telemetry. No network calls except git to the configured remotes.
- Secret detection reduces risk; it does not guarantee that no secret passes.
- The plugin never merges, deploys or force-pushes.
- Suggested licence: Apache-2.0, for its explicit patent grant.
- The repository also needs a contribution guide, a security policy and a worked example before publication.

## 11. Versions

1. **One team, one web project:** a thin path through all seven stages, with setup and handoff.
2. **Many teams:** contracts, acceptance, separate context repo.
3. **Packs:** iOS, Android, backend, then private company packs. A pack brings agents, commands and practices.
4. **Company controls:** audit and cost reports, stronger review panels, and judge tests on code with known bugs.

## 12. Open decisions

| Decision | Suggestion |
|---|---|
| Final name | ADD Framework (repo `add-framework`, plugin `add`); check trademarks before publication |
| Licence | Apache-2.0 |
| GitHub owner | A new organisation, so the project is not tied to one person |

## 13. Plan breakdown and QA plan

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

## 14. Shared board

One page for managers and teams. It is a **view**: the files on the context branch are the only source of truth,
so nobody updates the board by hand.

**It shows**

1. Progress by milestone, from finished tasks and not from estimates
2. Needs attention: blocked tasks, failed QA cases and waiting approvals, with the responsible person
3. Tasks by state, team and owner, with links to their pull requests
4. QA plan and results
5. Latest handoffs, decisions and contracts
6. The time and commit of the last update

**Two forms, same data**

- **`BOARD.md`** on the context branch. It always exists, and anyone with repo access can read it on GitHub.
- **A shared Claude artifact** for people who do not use GitHub. Claude publishes it from the board data and
  updates the same link. It starts private; a person chooses who can see it.

**How live it is:** each state change, QA result, approval and handoff saves the files and makes `BOARD.md` again.
The artifact is updated by the Claude session doing the work, at the same moments. Changes made outside a session
appear at the next update. The board always shows its last update time, so old data is visible as old.

**Limits:** scripts and hooks cannot publish the artifact; only a session with the artifact tools can. If they are
missing, `BOARD.md` continues to work. The board never contains source code, secrets or individual performance
scores. For a private project, setup asks before the first artifact is published.

## 15. Manager mode: the engine

The person talks to **one primary session**, the manager. It stays live and gives the work to sub-sessions. Other
commands still work alone, for a person who wants to run one step.

**The loop**

1. Load the state from the context branch.
2. Break down any work that is not ready (section 13).
3. Choose ready tasks whose dependencies are done and whose files do not overlap.
4. Start one developer sub-session per task, each in its own git worktree. Default limit: three at once.
5. When one finishes, run the gate, then start a **fresh** reviewer sub-session.
6. Send confirmed findings back to a developer. After three failed rounds, mark the task `blocked`.
7. Save state and evidence, and refresh the board.
8. Continue. Stop only when no task can move, a cost limit is reached, or the person says stop.

**When a person is needed,** the manager records the question on the board and continues with other ready tasks. It
never treats silence, a sub-session's report or a file as approval.

**What passes between sessions:** a sub-session receives only its task spec, named files and rules. It returns a
short report: result, branch and commit, evidence, open problems. The manager checks the commit and the evidence and
does not accept the report alone. This also keeps the manager's context small.

**The manager can be replaced.** All state is in files, never only in the chat. `manager/<team>.json` holds the
session name, person, start time and last heartbeat. A second manager for the same team is refused while the
heartbeat is under 30 minutes old, unless a person confirms the takeover. A new manager checks real branches and
commits before it restarts any task that was running. Each team has its own manager; managers coordinate through
contracts and the board.

**How sub-sessions run:** version 1 uses Claude Code background subagents with worktree isolation. Separate full
sessions and agent teams can be added later behind the same task format. Agent teams are experimental in Claude Code
today, so nothing depends on them.

**Limit:** a local manager works only while its computer is awake and Claude Code is open, and while usage limits
allow. Round-the-clock work needs a machine or cloud session that stays on. After a stop, `/add:manage` continues
from the saved state.
