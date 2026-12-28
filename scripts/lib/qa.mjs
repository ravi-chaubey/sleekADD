// QA results (spec section 16). Results belong to a commit.
// A manual result needs a person's name. An automated pass needs gate evidence for the same commit.
import { SleekError } from './errors.mjs';
import { filled } from './plan.mjs';

export const COMMIT = /^[0-9a-f]{7,64}$/i;
const RESULTS = ['passed', 'failed'];

function refuse(msg) {
  throw new SleekError(msg, { code: 'QA_REFUSED' });
}

/** Record one QA result for one commit. Returns a new task. */
export function recordQa(task, caseId, result, { evidence, ranBy, commit, gateEvidence } = {}) {
  if (!RESULTS.includes(result)) refuse(`QA result must be passed or failed (found ${JSON.stringify(result)})`);
  const index = (task.qa || []).findIndex((q) => q.id === caseId);
  if (index === -1) refuse(`unknown QA case "${caseId}" in task ${task.id}`);
  const c = commit ?? task.commit;
  if (!filled(c)) refuse(`task ${task.id} has no commit yet: give the commit the result belongs to`);
  if (!COMMIT.test(c)) refuse(`commit ${JSON.stringify(c)} must be a git commit hash`);
  if (filled(task.commit) && c !== task.commit) {
    refuse(`commit ${c} is not the task commit ${task.commit}: call resetQaForCommit for a new commit first`);
  }
  const qa = task.qa[index];
  let by;
  let ev = filled(evidence) ? evidence.trim() : null;
  if (qa.type === 'manual') {
    if (!filled(ranBy)) refuse(`QA case ${caseId} is manual: a manual result needs the name of the person who ran it`);
    by = ranBy.trim();
  } else {
    if (result === 'passed') {
      if (!gateEvidence) refuse(`QA case ${caseId} is automated: a pass needs gate evidence for commit ${c} (run the gate first)`);
      if (gateEvidence.commit !== c) refuse(`gate evidence is for another commit (${gateEvidence.commit}), not ${c}`);
      if (gateEvidence.passed !== true) refuse(`the gate did not pass for commit ${c}`);
      if (gateEvidence.clean === false) refuse(`the gate ran on an unclean tree for commit ${c}: commit all changes and run it again`);
    }
    by = filled(ranBy) ? ranBy.trim() : 'gate';
    if (!ev && gateEvidence) ev = `gate evidence for commit ${c}`;
  }
  const next = structuredClone(task);
  next.commit = c;
  next.qa[index] = { ...next.qa[index], result, evidence: ev, ranBy: by, commit: c };
  return next;
}

/** New code on the task: results of other commits go back to "not run". Returns a new task. */
export function resetQaForCommit(task, newCommit) {
  if (!filled(newCommit) || !COMMIT.test(newCommit)) refuse(`commit ${JSON.stringify(newCommit)} must be a git commit hash`);
  const next = structuredClone(task);
  if (task.commit === newCommit) return next;
  next.commit = newCommit;
  next.qa = (next.qa || []).map((q) => (q.commit === newCommit ? q
    : { ...q, result: 'not run', evidence: null, ranBy: null, commit: null }));
  return next;
}
