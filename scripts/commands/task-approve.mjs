import { findTask, approve, saveTask } from '../lib/plan.mjs';
import { contextFrom, need, arg, configOrNull, rebuildBoard, shareChange } from './_common.mjs';

export function run({ args, flags, repo, out }) {
  const dir = contextFrom(flags, repo);
  const config = configOrNull(repo);
  const { task } = findTask(dir, arg(args, 'a task id'));
  const next = approve(task, need(flags, 'kind'), need(flags, 'by'));
  saveTask(dir, next);
  rebuildBoard(dir, config);
  const a = next.approvals.at(-1);
  const scope = a.kind === 'compliance' ? ` for commit ${a.commit || 'none'} and ${a.findings} open finding(s)` : '';
  out(`Task ${next.id}: ${a.kind} approval recorded by ${a.by}${scope}. BOARD.md is updated.`);
  shareChange(flags, repo, `sleekadd: task approve ${next.id} ${a.kind}`);
  return 0;
}
