# Status

Updated: 2026-12-28

- **Done:** spec and version 1 brief. No code yet.
- **Next:** Task 1 in `docs/briefs/v1.md`.
- **Order:** Task 1; Tasks 2 and 3 in parallel; Task 4; Task 4B (plan breakdown, QA plan, board);
  Task 4C (manager engine); Task 5.

## Handoff to the build agent

- **Goal:** build version 1 from `docs/briefs/v1.md`, with work continuing while the owner is away.
- **Start:** branch from `develop`. Follow `CLAUDE.md`.
- **Done means:** all tasks in the order above, including 4B and 4C, are merged into `develop`, all automatic checks pass, and one pull request from
  `develop` to `main` is open for the owner, with test results and known gaps. Then stop.
- **Do not run** the full two-person model run (done criterion 2) without the owner's yes. List it as not done.
- **Known trap:** this repository builds the plugin. Do not create the plugin's own `add/context` branch here;
  tests make temporary repositories.

## Needs the owner

- Licence (suggested: Apache-2.0) and final GitHub owner. Neither blocks the build.
