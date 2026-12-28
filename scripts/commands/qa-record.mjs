import { SleekError } from '../lib/errors.mjs';
import { findTask, saveTask } from '../lib/plan.mjs';
import { recordQa, resetQaForCommit } from '../lib/qa.mjs';
import { contextFrom, need, maybe, arg, configOrNull, rebuildBoard, readGateEvidence, shareChange } from './_common.mjs';

export function run({ args, flags, repo, out }) {
  const dir = contextFrom(flags, repo);
  const config = configOrNull(repo);
  let { task } = findTask(dir, arg(args, 'a task id'));
  const caseId = need(flags, 'case');
  const by = need(flags, 'by');
  if (task.state === 'done') throw new SleekError(`task is done; reopen it first: sleekadd task set-state ${task.id} --state building --reason <why>`, { code: 'QA_REFUSED' });
  const commit = maybe(flags, 'commit') ?? task.commit;
  const before = task.state;
  let reset = false;
  if (commit && commit !== task.commit) {
    reset = (task.qa || []).some((q) => q && q.commit && q.commit !== commit && q.result && q.result !== 'not run');
    task = resetQaForCommit(task, commit, { by });
  }
  const qa = (task.qa || []).find((q) => q.id === caseId);
  const gateEvidence = qa && qa.type === 'automated' ? readGateEvidence(repo, commit, dir) : undefined;
  const next = recordQa(task, caseId, need(flags, 'result'), {
    ranBy: by, evidence: maybe(flags, 'evidence'), commit, gateEvidence: gateEvidence || undefined,
  });
  saveTask(dir, next);
  rebuildBoard(dir, config);
  if (reset) out(`New commit ${commit}: earlier QA results of task ${next.id} are set back to "not run".`);
  if (before !== next.state) out(`Task ${next.id}: ${before} -> ${next.state} because of the new commit.`);
  out(`Task ${next.id} case ${caseId}: ${flags.result} for commit ${next.commit}. BOARD.md is updated.`);
  shareChange(flags, repo, `sleekadd: qa record ${next.id} ${caseId} ${flags.result}`);
  return 0;
}
