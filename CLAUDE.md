# Rules for agents in this repository

This repository builds the sleekADD plugin. It is public.

1. Read `docs/STATUS.md`, then the current task in `docs/briefs/v1.md`, then the parts of `docs/SPEC.md` it names.
2. Tests first: write the listed tests, see them fail for the right reason, then write the code.
3. One task per branch (`task/<number>-<name>`) and one pull request per task, into `develop`.
4. The agent that wrote a change does not review it. Use a fresh reviewer that sees the brief and the diff.
5. Merge into `develop` only when `node --test` passes and the review has no open confirmed finding.
   From the task that adds the plugin manifest, `claude plugin validate .` must also pass.
6. Never merge into or push to `main`. The owner decides that.
7. Never force-push, change repository visibility, publish a package or plugin, add a paid service, or change
   repository access. Never commit secrets, personal data or chat logs.
8. If the spec is unclear, choose the simplest reversible option, record it in `docs/DECISIONS.md`, and continue.
   If the choice is costly to reverse, write it under "Needs the owner" in `docs/STATUS.md` and take other work.
9. Stop a task after three failed fix rounds. Record the failure and evidence; do not weaken a test to pass.
10. Update `docs/STATUS.md` in every pull request: done, evidence, next step, open problems.
11. Write docs in short sentences and simple words.
