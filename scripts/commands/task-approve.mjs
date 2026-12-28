import { findTask, approve, saveTask } from '../lib/plan.mjs';
import { contextFrom, need, arg, configOrNull, rebuildBoard } from './_common.mjs';

export function run({ args, flags, repo, out }) {
  const dir = contextFrom(flags, repo);
  const config = configOrNull(repo);
  const { task } = findTask(dir, arg(args, 'a task id'));
  const next = approve(task, need(flags, 'kind'), need(flags, 'by'));
  saveTask(dir, next);
  rebuildBoard(dir, config);
  const a = next.approvals.at(-1);
  out(`Task ${next.id}: ${a.kind} approval recorded by ${a.by}. BOARD.md is updated.`);
  return 0;
}
