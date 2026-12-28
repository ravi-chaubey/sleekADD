# sleekADD

sleekADD is a Claude Code plugin for **agent-driven development** (ADD). It gives any person, team or company a
ready framework, so you do not design the process from scratch for each project.

sleekADD does **not** write your product code. It sets up the method, the project's agents, the rules, the hooks
and the checks. Your agents then write the code inside that framework. One installed plugin serves many projects.

## What you get

- **Guided setup** that detects your stack first, asks one question at a time in a fixed order, and shows every
  file before it writes anything.
- **Project agents** in `.claude/agents/`: manager, planner, architect, designer, developer, three reviewer
  judges, a final judge, a test runner, release and deployer, plus compliance agents chosen by your domain.
- **One model table** that sets the model and effort of each agent, with aliases (`opus`, `sonnet`, `haiku`).
- **Manager mode:** one live session gives ready tasks to sub-agents, checks their evidence, runs the judges and
  the tests, and asks a person only when a person must decide.
- **Plans that are always broken down:** goal, milestones, tasks and QA cases.
- **A context branch** in your own repository (`sleekadd/context`) for plans, decisions, handoffs, lessons and
  team status. Each team writes only its own folder and reads the others.
- **A board** (`BOARD.md`) made from those files: progress, blocked work, QA results, handoffs, lessons and the four
  DORA speed metrics. Version 1 has no deploy data per change, so lead time is "task start to done".
- **Shared state at once:** claims, task states, approvals, QA results, lessons and gate evidence are pushed to the
  context branch when they change. With no network, the change stays local and one warning says to run
  `context sync` later.
- **Clear handoffs** with fixed fields, so a person or team can continue work without a call.
- **Contract first:** a client team builds against a stub API while the provider team builds the real one.
- **Hooks** that load a short summary at session start and block pushes to main, force-pushes and commits with a
  likely secret.
- **Small context:** budgets for summaries, briefs and reports, and a declutter command.
- **Clear answers:** every agent answers people in the **3W1H1I** format: What, Why, Where, How, Impact.

## Agent or skill?

- An **agent** is a role. It runs as a sub-session with its own model, tools and limits, for example the developer
  or the security reviewer. Agents live in `.claude/agents/<name>.md` in your project.
- A **skill** is a method. It is a set of step-by-step instructions that a person or an agent follows for one job,
  for example "build one task". It loads only when needed. The `/sleekadd:...` commands are skills.

## Install

You need Claude Code, Node.js 20 or later, git, and a git remote for your project (for example GitHub).

In Claude Code:

```text
/plugin marketplace add ravi-chaubey/sleekADD
/plugin install sleekadd@sleekadd
```

Then restart Claude Code in your project, so the session-start hook can load. Check the install:

```text
/sleekadd:health
```

**For a team:** setup writes `.claude/settings.json` with the marketplace and the plugin. When a teammate opens the
project and trusts it, Claude Code offers to install sleekADD for them.

## Set up a project

Open Claude Code in your project folder and run:

```text
/sleekadd:setup
```

Setup first reads the repository: languages, frameworks, test, lint and build commands, formatters, linters,
design-system signs, CI, existing agents and the git remote. Then it asks, one question at a time, with choice
prompts. The detected value is always the first option.

1. **Requirements:** what you build, for whom, the limits, the domain and the regions you serve. Setup saves the
   text as `requirements.md` on the context branch.
2. **Plan:** the first goal, its milestones, tasks and QA cases. The planner drafts; you confirm. At the end of
   setup, every complete task is ready, so you do not need `/sleekadd:plan` again right away.
3. **Design system:** use the one it found, point to one, or let the designer list what is needed. Then the
   designer drafts UI notes or wireframes.
4. **Architecture:** the architect proposes a monolith or microservices, with reasons. You approve, and it records
   the decision.
5. **Risk:** the high-risk areas and their paths, and the person who approves high-risk changes.
6. **Engineering rules:** setup shows the practices that fit your project as one list, for example tests first,
   SOLID, KISS, YAGNI, trunk-based work, feature flags, contract tests, observability, OWASP basics, accessibility
   or mobile practices. You keep all, remove some or add some. If the project has no formatter and no linter,
   setup can add "Add formatter and linter config" as the first task of the plan. Pull requests stay small and easy
   to review; there is no fixed line limit.
7. **Release:** GitOps or not, your pipeline, and your secret store. Agents never hold deploy keys.
8. **Communication:** your communication medium, and each team with its lead and the paths it owns. Setup writes a
   checklist of tools to connect.
9. **Plugins and skills:** what the project needs; setup writes missing project skills.
10. **Shared knowledge:** "Would you like to share knowledge with the teams?" If yes, agents record lessons that all
    teams can learn from. A lesson becomes a rule only after a person approves it.
11. **Compliance:** setup suggests compliance packs from your domain and regions (HIPAA, health data, PCI DSS,
    GDPR, DPDP, SOC 2). You confirm them. These are engineering checklists, not legal advice.

If your repository is public, setup warns you first: the context branch is public too.

Setup then shows every file it will write, marked NEW, SAME or CHANGED. You give one yes for the list of new
files, and one yes for each changed file. Setup never changes an existing file without a yes for that file. At the end it creates the context branch, runs the
health check, prints the command reference below, and reminds you that you can run `/sleekadd:adjust`, or just
ask, to change an agent or a skill later.

## Command reference

| Command | When to use it | What it does |
|---|---|---|
| `/sleekadd:setup` | You start a new project, or add sleekADD to one | Detects the project, asks questions in a fixed order, shows a preview, then writes the setup |
| `/sleekadd:manage` | You want one session to run the whole plan | Runs the manager: gives ready tasks to agents, checks results, asks people when needed |
| `/sleekadd:plan` | You have a goal and need tasks | Breaks the goal into milestones, tasks and QA cases for a person to confirm |
| `/sleekadd:build` | A task is ready to build | Builds one task: tests first, then code, runs the app and the gate |
| `/sleekadd:verify` | A task is built and needs review | Judges review the change and the test runner runs the real tests |
| `/sleekadd:release` | Done work is ready to ship | Prepares release notes, checks and a rollback plan; never deploys without approval |
| `/sleekadd:board` | You want to see the state of all work | Makes the shared board again and gives its link |
| `/sleekadd:daily` | A new work day starts | Proposes today's work for each person, for a lead to confirm |
| `/sleekadd:handoff` | You stop work or pass it to someone | Saves the working state with fixed fields to the context branch |
| `/sleekadd:resume` | You start a session or take over work | Loads the saved state and names the next step |
| `/sleekadd:learn` | An agent or a person made a mistake or found something new | Records a lesson for all teams, or turns the mistake into a test or a rule |
| `/sleekadd:health` | Something does not work as expected | Checks setup, hooks, branch, config and tools and names the fix for each failure |
| `/sleekadd:declutter` | Sessions start slowly or context is too large | Finds files over budget and old context, shows a plan and removes old files only after a yes |
| `/sleekadd:adjust` | An agent or a skill must change | Asks what you need to change, shows the new file as a diff and writes it only after a yes |

Setup also writes `.sleekadd/guide.md` in your project: the same commands, plus your own agents and skills with
their models. `/sleekadd:adjust` keeps it up to date.

## How work flows

1. `/sleekadd:plan` breaks a goal into tasks. A task is ready only when it has an owner, a team, done criteria, a
   risk level, its dependencies and a QA case for each done criterion.
2. `/sleekadd:manage` moves planned tasks to ready when their dependencies are done, picks ready tasks whose files
   do not overlap, and starts one developer sub-agent per task, each in its own git worktree, with a short brief.
   One manager can run a plan that spans teams (`--team all`). The brief names each dependency's branch and commit,
   and says to merge it first when it is not in the base yet.
3. The developer writes tests first, then code. It runs the app locally, runs the gate (your typecheck, lint, test
   and build commands), and opens a pull request with proof in the description: screenshots for UI, test logs for
   backend, server logs after a deploy. Proof is never committed, and logs are masked first.
4. The test runner runs the real tests with the gate on the pull request commit. The gate saves its evidence and a
   copy on the context branch, so any clone can read it. The manager reads that evidence; it does not run the gate
   again. Fresh reviewer judges (correctness, security, maintainability, and any compliance packs)
   review the change. The final judge decides. One proven bug is enough to send it back.
5. A high compliance finding waits for a named person: the task cannot be done until that person records a
   compliance approval for the current commit. A new finding on a later commit needs a new decision.
6. After a pass, the manager asks you to merge the pull request. sleekADD never merges. A task is done only after
   QA passes and a named person confirms the merge (`--merged-by`). The board shows who confirmed it, and lists
   verified tasks that wait for a merge.
7. After three failed rounds, or for a design approval, a high-risk change or a release, the manager asks a person
   with a choice prompt. Silence or an agent's report is never approval.
8. The board updates after every state change, QA result, approval and handoff. It shows each task's branch and
   pull request.

## Where things live

**Main branch (lasting facts only):**

```text
.sleekadd/config.json        project, teams, commands, models, risk areas, approvers, release, communication
.sleekadd/rules.md           engineering rules: one code pattern for the whole team
.sleekadd/run.md             how to run the app locally: web, Android emulator, iOS simulator
.sleekadd/setup.md           setup summary and the checklist of tools to connect
.sleekadd/guide.md           the team guide: commands, agents, skills, when to use which
.sleekadd/templates/         the decision record template
.claude/agents/              the project's agents
.claude/settings.json        registers the plugin for the team
.github/pull_request_template.md   the 3W1H1I summary and the proof section
docs/okf/                    architecture as an Open Knowledge Format bundle
CLAUDE.md                    a short block that points to the files above
```

**Context branch `sleekadd/context` (working state):** requirements, the plan (`plan/`), decisions, contracts,
releases, `manager/<team>.json`, and for each team `teams/<team>/status.md`, handoffs, lessons and daily plans,
plus the generated `index.md` and `BOARD.md`. It is an orphan branch in your own repository. It is never merged
and has no pull request. sleekADD works on it in a separate clone under `~/.sleekadd/contexts/`, so your working
tree is never switched.

## Docs first

Every agent answers from the project docs and names the doc it used. It reads `docs/okf/index.md` first and opens
only the doc it needs. When code or a decision changes, the doc changes in the same pull request. When a doc and
the code disagree, the agent says so.

## Hooks

| Event | What it does | Can it block? |
|---|---|---|
| Session start | Prints a short summary of your team's state; sets `SLEEKADD_CLI` for agents | Never |
| Before a Bash command | Blocks `git push` to main or master, any force-push, and a commit whose staged changes hold a likely secret | Only in these cases |
| Stop | Names the commits of your branch that no handoff covers yet | Never |

A hook stays silent and succeeds when Node, the config, git or the network is missing.

## Safety limits

- sleekADD never merges a pull request, deploys or force-pushes on its own. A person merges.
- Agents never hold deploy keys. Your pipeline's secret store holds them.
- Secret checks reduce risk. They do not promise that no secret can pass.
- A plugin runs on each person's machine, so it guides but cannot fully enforce. Turn on branch protection and
  required CI checks in your git host.
- Approver and merge names (`--by`, `--merged-by`) are typed text. The plugin cannot check who a person is. For real
  control, use branch protection and required reviews in your git host.
- Known limits in version 1: contracts cover HTTP APIs only (for an in-process module, the provider task goes
  first, or the client codes against a function signature agreed in the task file). One handoff covers one task.
- No telemetry. sleekADD makes no network calls except git to your remote, and an optional read-only `gh` check of
  repository visibility.

## Command line

Skills and agents call one script for every exact step. In a Claude Code session it is available as
`node "$SLEEKADD_CLI" <command>`. Run `node "$SLEEKADD_CLI" help` to list every command.

## Update or remove

```text
/plugin marketplace update sleekadd
/plugin uninstall sleekadd@sleekadd
```

Removing the plugin leaves your project files and the context branch in place. They are plain Markdown and JSON.

## Licence

[Apache-2.0](LICENSE).
