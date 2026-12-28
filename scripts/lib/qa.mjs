// QA results (spec section 16). Results belong to a commit.
// A manual result needs a person's name. An automated pass needs gate evidence for the same commit.
import { SleekError } from './errors.mjs';
import { filled, toIso } from './plan.mjs';

export const COMMIT = /^[0-9a-f]{7,64}$/i;
const RESULTS = ['passed', 'failed'];

function refuse(msg) {
  throw new SleekError(msg, { code: 'QA_REFUSED' });
}

/** Record one QA result for one commit. Returns a new task. */
export function recordQa(task, caseId, result, { evidence, ranBy, commit, gateEvidence } = {}) {
  if (task.state === 'done') refuse('task is done; reopen it first (sleekadd task set-state <id> --state building --reason <why>)');
  if (!RESULTS.includes(result)) refuse(`QA result must be passed or failed (found ${JSON.stringify(result)})`);
  if (!Array.isArray(task.qa)) refuse(`task ${task.id}: qa must be a list`);
  const index = task.qa.findIndex((q) => q.id === caseId);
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
    if (!ev && gateEvidence) ev = `gate evidence for commit ${c}${gateEvidence.shared ? ' (shared copy from the context branch)' : ''}`;
  }
  const next = structuredClone(task);
  next.commit = c;
  next.qa[index] = { ...next.qa[index], result, evidence: ev, ranBy: by, commit: c };
  return next;
}

/**
 * New code on the task: results of other commits go back to "not run".
 * A done or verifying task goes back to building, with a history entry. Returns a new task.
 */
export function resetQaForCommit(task, newCommit, { by, now } = {}) {
  if (!filled(newCommit) || !COMMIT.test(newCommit)) refuse(`commit ${JSON.stringify(newCommit)} must be a git commit hash`);
  const next = structuredClone(task);
  if (task.commit === newCommit) return next;
  next.commit = newCommit;
  if (filled(task.commit) && (task.state === 'done' || task.state === 'verifying')) {
    next.state = 'building';
    const entry = { state: 'building', at: toIso(now), by: filled(by) ? by.trim() : 'sleekadd', reason: `new commit ${newCommit}` };
    next.history = [...(Array.isArray(task.history) ? task.history : []), entry];
  }
  next.qa = (next.qa || []).map((q) => (q.commit === newCommit ? q
    : { ...q, result: 'not run', evidence: null, ranBy: null, commit: null }));
  return next;
}
