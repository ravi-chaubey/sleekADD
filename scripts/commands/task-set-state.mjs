import { findTask, setTaskState, saveTask } from '../lib/plan.mjs';
import { contextFrom, need, maybe, arg, configOrNull, rebuildBoard } from './_common.mjs';

export function run({ args, flags, repo, out }) {
  const dir = contextFrom(flags, repo);
  const config = configOrNull(repo);
  const { plan, task } = findTask(dir, arg(args, 'a task id'));
  const next = setTaskState(task, need(flags, 'state'), {
    by: need(flags, 'by'), reason: maybe(flags, 'reason'), unblockBy: maybe(flags, 'unblock-by'), plan, config,
  });
  saveTask(dir, next);
  rebuildBoard(dir, config);
  out(`Task ${next.id}: ${task.state} -> ${next.state}. BOARD.md is updated.`);
  return 0;
}
