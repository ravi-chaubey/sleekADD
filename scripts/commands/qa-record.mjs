import { findTask, saveTask } from '../lib/plan.mjs';
import { recordQa, resetQaForCommit } from '../lib/qa.mjs';
import { contextFrom, need, maybe, arg, configOrNull, rebuildBoard, readGateEvidence } from './_common.mjs';

export function run({ args, flags, repo, out }) {
  const dir = contextFrom(flags);
  const config = configOrNull(repo);
  let { task } = findTask(dir, arg(args, 'a task id'));
  const caseId = need(flags, 'case');
  const commit = maybe(flags, 'commit') ?? task.commit;
  let reset = false;
  if (commit && commit !== task.commit) {
    task = resetQaForCommit(task, commit);
    reset = true;
  }
  const qa = (task.qa || []).find((q) => q.id === caseId);
  const gateEvidence = qa && qa.type === 'automated' ? readGateEvidence(repo, commit) : undefined;
  const next = recordQa(task, caseId, need(flags, 'result'), {
    ranBy: need(flags, 'by'), evidence: maybe(flags, 'evidence'), commit, gateEvidence: gateEvidence || undefined,
  });
  saveTask(dir, next);
  rebuildBoard(dir, config);
  if (reset) out(`New commit ${commit}: earlier QA results of task ${next.id} are set back to "not run".`);
  out(`Task ${next.id} case ${caseId}: ${flags.result} for commit ${next.commit}. BOARD.md is updated.`);
  return 0;
}
