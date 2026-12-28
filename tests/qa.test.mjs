import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recordQa, resetQaForCommit } from '../scripts/lib/qa.mjs';
import { makeTask } from './helpers.mjs';

const C1 = 'abc1234';
const C2 = 'def5678';

function withCases() {
  return makeTask({
    commit: C1,
    doneCriteria: [{ id: 'd1', text: 'a' }, { id: 'd2', text: 'b' }],
    qa: [
      { id: 'q1', criterion: 'd1', steps: 's', expected: 'e', type: 'manual', result: 'not run', evidence: null, ranBy: null, commit: null },
      { id: 'q2', criterion: 'd2', steps: 's', expected: 'e', type: 'automated', result: 'not run', evidence: null, ranBy: null, commit: null },
    ],
  });
}

test('a manual pass without a name is refused', () => {
  assert.throws(() => recordQa(withCases(), 'q1', 'passed', { commit: C1 }), /manual.*name/);
  assert.throws(() => recordQa(withCases(), 'q1', 'passed', { commit: C1, ranBy: '  ' }), /manual.*name/);
});

test('a manual result with a name is recorded for the commit', () => {
  const t = withCases();
  const r = recordQa(t, 'q1', 'passed', { commit: C1, ranBy: 'Asha', evidence: 'Logged in on Chrome' });
  assert.deepEqual(r.qa[0], { ...t.qa[0], result: 'passed', ranBy: 'Asha', evidence: 'Logged in on Chrome', commit: C1 });
  assert.equal(t.qa[0].result, 'not run', 'input is not changed');
  assert.equal(recordQa(t, 'q1', 'failed', { ranBy: 'Asha' }).qa[0].result, 'failed', 'commit defaults to the task commit');
});

test('an automated pass without gate evidence is refused', () => {
  assert.throws(() => recordQa(withCases(), 'q2', 'passed', { commit: C1, ranBy: 'gate' }), /gate evidence/);
});

test('an automated pass with evidence for another commit, failing or unclean evidence is refused', () => {
  const t = withCases();
  assert.throws(() => recordQa(t, 'q2', 'passed', { commit: C1, gateEvidence: { commit: C2, passed: true, clean: true } }), /another commit/);
  assert.throws(() => recordQa(t, 'q2', 'passed', { commit: C1, gateEvidence: { commit: C1, passed: false, clean: true } }), /did not pass/);
  assert.throws(() => recordQa(t, 'q2', 'passed', { commit: C1, gateEvidence: { commit: C1, passed: true, clean: false } }), /unclean/);
});

test('an automated pass with gate evidence for the commit is recorded', () => {
  const r = recordQa(withCases(), 'q2', 'passed', { commit: C1, gateEvidence: { commit: C1, passed: true, clean: true } });
  assert.equal(r.qa[1].result, 'passed');
  assert.equal(r.qa[1].ranBy, 'gate');
  assert.equal(r.qa[1].commit, C1);
  assert.match(r.qa[1].evidence, /abc1234/);
});

test('an automated failure needs no gate evidence', () => {
  assert.equal(recordQa(withCases(), 'q2', 'failed', { commit: C1 }).qa[1].result, 'failed');
});

test('a result for another commit than the task commit is refused', () => {
  assert.throws(() => recordQa(withCases(), 'q1', 'passed', { commit: C2, ranBy: 'Asha' }), /resetQaForCommit|new commit/);
  assert.throws(() => recordQa(makeTask(), 'q1', 'passed', { ranBy: 'Asha' }), /no commit/);
});

test('unknown case, bad result and bad commit are refused', () => {
  assert.throws(() => recordQa(withCases(), 'q9', 'passed', { commit: C1, ranBy: 'A' }), /unknown QA case "q9"/);
  assert.throws(() => recordQa(withCases(), 'q1', 'meh', { commit: C1, ranBy: 'A' }), /passed or failed/);
  assert.throws(() => recordQa(makeTask({ commit: 'zz; rm' }), 'q1', 'passed', { ranBy: 'A' }), /commit/);
});

test('a new commit resets results to not run', () => {
  let t = recordQa(withCases(), 'q1', 'passed', { commit: C1, ranBy: 'Asha', evidence: 'ok' });
  t = recordQa(t, 'q2', 'passed', { commit: C1, gateEvidence: { commit: C1, passed: true, clean: true } });
  const r = resetQaForCommit(t, C2);
  assert.equal(r.commit, C2);
  for (const c of r.qa) {
    assert.equal(c.result, 'not run');
    assert.equal(c.evidence, null);
    assert.equal(c.ranBy, null);
    assert.equal(c.commit, null);
  }
  assert.equal(t.qa[0].result, 'passed', 'input is not changed');
  assert.deepEqual(resetQaForCommit(t, C1), t, 'the same commit keeps the results');
});
