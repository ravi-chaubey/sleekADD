import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SleekError } from '../lib/errors.mjs';
import { findTask } from '../lib/plan.mjs';
import { buildBrief, RULES_FILE } from '../lib/brief.mjs';
import { currentBranch, gitOut } from '../lib/git.mjs';
import { DEFAULT_BUDGET } from '../lib/config.mjs';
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

export function run({ args, flags, repo, out }) {
  const dir = contextFrom(flags, repo);
  const config = configOrNull(repo);
  const { task } = findTask(dir, arg(args, 'a task id'));
  const { base, commit } = baseOf(flags, repo);
  const rulesFile = join(repo, RULES_FILE);
  const rulesText = existsSync(rulesFile) ? readFileSync(rulesFile, 'utf8') : '';
  out(buildBrief(task, { rulesText, budget: config ? config.budget : DEFAULT_BUDGET, base, baseCommit: commit }));
  return 0;
}
