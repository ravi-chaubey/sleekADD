import { SleekError } from '../lib/errors.mjs';
import { findTask, setTaskState, setTaskRefs, saveTask } from '../lib/plan.mjs';
import { resetQaForCommit } from '../lib/qa.mjs';
import { trackRunning, untrackRunning, loadManager } from '../lib/manager.mjs';
import { isSafeBranch } from '../lib/config.mjs';
import { git } from '../lib/git.mjs';
import { contextFrom, need, maybe, arg, configOrNull, rebuildBoard, shareChange } from './_common.mjs';

function gitLine(repo, args) {
  try {
    const r = git(args, { cwd: repo, allowFail: true });
    return r.code === 0 ? r.stdout.trim() : '';
  } catch {
    return '';
  }
}

const isBase = (b) => isSafeBranch(b) || b === 'main' || b === 'master';
const commitOf = (repo, ref) => gitLine(repo, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);

/** The default branch of the remote (origin/HEAD), or ''. */
function remoteDefault(repo) {
  const ref = gitLine(repo, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD']);
  return ref.startsWith('origin/') ? ref.slice('origin/'.length) : '';
}

/**
 * The running entry for a task branch: the base is --base, else the current branch when the task branch is another
 * branch (a manager starts it from its own branch), else the remote default branch, else the current branch.
 * The base commit is the merge base of the task branch and the base, else the base commit, else HEAD.
 */
function runningEntry(repo, flags, task, branch, current) {
  const base = maybe(flags, 'base')
    ?? (current && current !== branch && isBase(current) ? current : remoteDefault(repo) || current);
  if (!base || !isBase(base)) return { problem: `no plain base branch is known (found ${JSON.stringify(base)}); give --base <branch>` };
  const baseRef = commitOf(repo, `refs/remotes/origin/${base}`) ? `refs/remotes/origin/${base}` : `refs/heads/${base}`;
  const branchRef = commitOf(repo, `refs/heads/${branch}`) ? `refs/heads/${branch}` : '';
  const baseCommit = (branchRef && commitOf(repo, baseRef) && gitLine(repo, ['merge-base', branchRef, baseRef]))
    || commitOf(repo, baseRef) || commitOf(repo, 'HEAD');
  if (!baseCommit) return { problem: 'no base commit is known (is this a git repository?)' };
  return { entry: { task: task.id, branch, base, baseCommit } };
}

/**
 * Branches that are a base, never a task branch: main, master, develop, the remote default branch, the context
 * branch, --base, and the base of each running entry of the task's team (the manager's own branch).
 */
function baseBranches(repo, dir, flags, task, config) {
  const bases = new Set(['main', 'master', 'develop']);
  const add = (b) => { if (typeof b === 'string' && b) bases.add(b); };
  add(maybe(flags, 'base'));
  add(remoteDefault(repo));
  add(config?.context?.branch);
  if (typeof task.team === 'string') {
    try {
      for (const r of loadManager(dir, task.team)?.running || []) add(r && r.base);
    } catch {
      // A broken manager file is reported by the manager commands.
    }
  }
  return bases;
}

/**
 * The branch to record. --branch always wins. Otherwise, on building, the current branch is used only when the task
 * has no branch yet and the current branch is not a base: a fail round run from the manager's own branch must never
 * replace the task branch.
 */
function branchToRecord(repo, dir, flags, task, state, current, config) {
  const given = maybe(flags, 'branch');
  if (given !== undefined) return given;
  if (state !== 'building' || (typeof task.branch === 'string' && task.branch)) return undefined;
  if (!isSafeBranch(current) || baseBranches(repo, dir, flags, task, config).has(current)) return undefined;
  return current;
}

function complianceHigh(flags) {
  const v = maybe(flags, 'compliance-high');
  if (v === undefined) return undefined;
  if (!/^\d+$/.test(v)) throw new SleekError('--compliance-high must be a whole number, 0 or more');
  return Number(v);
}

export function run({ args, flags, repo, out }) {
  const dir = contextFrom(flags, repo);
  const config = configOrNull(repo);
  const { plan, task } = findTask(dir, arg(args, 'a task id'));
  const state = need(flags, 'state');
  const by = need(flags, 'by');
  const current = gitLine(repo, ['rev-parse', '--abbrev-ref', 'HEAD']);
  const branch = branchToRecord(repo, dir, flags, task, state, current, config);
  const commit = maybe(flags, 'commit');
  if (commit !== undefined && state !== 'verifying') throw new SleekError('--commit is recorded only with --state verifying');
  if (maybe(flags, 'merged-by') !== undefined && state !== 'done') throw new SleekError('--merged-by is recorded only with --state done');

  let before = setTaskRefs(task, { branch, pr: maybe(flags, 'pr') });
  if (commit !== undefined) {
    const hash = setTaskRefs(task, { commit }).commit; // checks the hash
    // New code: QA results of other commits go back to "not run". The state change below is the one asked for.
    const reset = resetQaForCommit(before, hash, { by });
    before = { ...reset, state: task.state, history: task.history };
  }
  const next = setTaskState(before, state, {
    by, reason: maybe(flags, 'reason'), unblockBy: maybe(flags, 'unblock-by'), plan, config, complianceHigh: complianceHigh(flags),
    mergedBy: maybe(flags, 'merged-by'),
  });
  saveTask(dir, next);

  if (state === 'building' && typeof next.team === 'string') {
    const taskBranch = next.branch;
    const r = isSafeBranch(taskBranch) ? runningEntry(repo, flags, next, taskBranch, current) : { problem: 'the task has no branch; give --branch <name>' };
    if (r.problem) {
      // Only matters when a manager tracks this team.
      if (loadsManager(dir, next.team)) out(`Note: task ${next.id} is not in the running list: ${r.problem}.`);
    } else if (trackRunning(dir, next.team, r.entry)) {
      out(`Running: ${next.id} on ${r.entry.branch} from ${r.entry.base} at ${r.entry.baseCommit.slice(0, 12)}.`);
    }
  } else if ((state === 'done' || state === 'blocked') && typeof next.team === 'string') {
    untrackRunning(dir, next.team, next.id);
  }
  rebuildBoard(dir, config);
  out(`Task ${next.id}: ${task.state} -> ${next.state}. BOARD.md is updated.`);
  if (next.merge) out(`Merge confirmed by ${next.merge.by}.`);
  shareChange(flags, repo, `sleekadd: task set-state ${next.id} ${next.state}`);
  return 0;
}

function loadsManager(dir, team) {
  try {
    return loadManager(dir, team) !== null;
  } catch {
    return false;
  }
}
