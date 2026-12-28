import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SleekError } from '../lib/errors.mjs';
import { findTask, contractState } from '../lib/plan.mjs';
import { buildBrief, RULES_FILE } from '../lib/brief.mjs';
import { currentBranch, git, gitOut } from '../lib/git.mjs';
import { DEFAULT_BUDGET } from '../lib/config.mjs';
import { COMMIT } from '../lib/qa.mjs';
import { listAllHandoffs } from '../lib/handoff.mjs';
import { contextFrom, arg, maybe, configOrNull } from './_common.mjs';

/** The base branch and its exact commit: from the flags, or from the repo's current branch. */
function baseOf(flags, repo) {
  let base = maybe(flags, 'base');
  let commit = maybe(flags, 'base-commit');
  try {
    base ??= currentBranch(repo);
    commit ??= gitOut(['rev-parse', '--verify', '--quiet', `refs/heads/${base}^{commit}`], { cwd: repo });
  } catch {
    throw new SleekError('Give the base branch and its exact commit: --base <branch> --base-commit <hash>');
  }
  return { base, commit };
}

/** True when commit is already in the base commit, false when not, null when git cannot tell (unknown commit). */
function inBase(repo, commit, baseCommit) {
  if (typeof commit !== 'string' || !COMMIT.test(commit)) return null;
  const r = git(['merge-base', '--is-ancestor', commit, baseCommit], { cwd: repo, allowFail: true });
  return r.code === 0 ? true : r.code === 1 ? false : null;
}

/**
 * Each task dependency with its branch, commit and whether that commit is in the base; each contract with its state.
 * When the task file has no branch or commit, they come from the newest handoff for that task, and `source` says so.
 */
function dependenciesOf(task, plan, repo, baseCommit, dir) {
  let handoffs = null;
  const newestHandoff = (id) => {
    handoffs ??= listAllHandoffs(dir);
    return handoffs.find((h) => h.task === id && (h.branch || h.commit)) || null;
  };
  const byId = new Map(plan.tasks.map((t) => [t.id, t]));
  const dependencies = [];
  const contracts = [];
  for (const d of Array.isArray(task.dependsOn) ? task.dependsOn : []) {
    if (typeof d !== 'string') continue;
    if (d.startsWith('contract:')) {
      const name = d.slice('contract:'.length);
      const c = Object.hasOwn(plan.contracts, name) ? plan.contracts[name] : null;
      contracts.push({ name, state: c ? contractState(c) : 'unknown' });
      continue;
    }
    const t = byId.get(d) || {};
    let branch = t.branch || null;
    let commit = t.commit || null;
    let source = null;
    if (!branch || !commit) {
      const h = newestHandoff(d);
      if (h) {
        source = `handoff ${h.path}`;
        branch ||= h.branch;
        commit ||= h.commit;
      }
    }
    dependencies.push({ id: d, branch, commit, inBase: inBase(repo, commit, baseCommit), source });
  }
  return { dependencies, contracts };
}

export function run({ args, flags, repo, out }) {
  const dir = contextFrom(flags, repo);
  const config = configOrNull(repo);
  const { plan, task } = findTask(dir, arg(args, 'a task id'));
  const { base, commit } = baseOf(flags, repo);
  const rulesFile = join(repo, RULES_FILE);
  const rulesText = existsSync(rulesFile) ? readFileSync(rulesFile, 'utf8') : '';
  const branch = maybe(flags, 'branch') ?? (typeof task.branch === 'string' && task.branch ? task.branch : undefined);
  out(buildBrief(task, {
    rulesText, budget: config ? config.budget : DEFAULT_BUDGET, base, baseCommit: commit, branch,
    ...dependenciesOf(task, plan, repo, commit, dir),
  }));
  return 0;
}
