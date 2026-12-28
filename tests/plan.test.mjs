import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  loadPlan, checkPlan, isReady, isHighRisk, setTaskState, approve, saveTask, setTaskRefs,
} from '../scripts/lib/plan.mjs';
import { tmpContext, writeJson, writeText, makeTask, planOf, config, T0 } from './helpers.mjs';

const NOW = '2026-01-02T00:00:00.000Z';
const agreedContract = (extra = {}) => ({
  name: 'auth-api', version: 2, consumers: ['web', 'ios'], state: 'proposed',
  acceptedBy: [{ team: 'web', version: 2, by: 'Asha' }, { team: 'ios', version: 2, by: 'Ben' }], ...extra,
});
const passedQa = (commit) => [{
  id: 'q1', criterion: 'd1', steps: 's', expected: 'e', type: 'manual', result: 'passed',
  evidence: 'looked fine', ranBy: 'Asha', commit,
}];

// ---------- loadPlan ----------

test('loadPlan reads goal, milestones, tasks and contracts', () => {
  const dir = tmpContext();
  writeText(dir, 'plan/goal.md', '# Ship login\n\nMore text.\n');
  writeJson(dir, 'plan/milestones/m2.json', { id: 'm2', title: 'Second', order: 2 });
  writeJson(dir, 'plan/milestones/m1.json', { id: 'm1', title: 'First', order: 1 });
  writeJson(dir, 'plan/tasks/t2.json', makeTask({ id: 't2' }));
  writeJson(dir, 'plan/tasks/t1.json', makeTask());
  writeJson(dir, 'contracts/auth-api.json', agreedContract());
  const plan = loadPlan(dir);
  assert.equal(plan.goal, 'Ship login');
  assert.deepEqual(plan.milestones.map((m) => m.id), ['m1', 'm2']);
  assert.deepEqual(plan.tasks.map((t) => t.id), ['t1', 't2']);
  assert.equal(plan.contracts['auth-api'].state, 'agreed');
});

test('loadPlan of an empty folder gives an empty plan', () => {
  assert.deepEqual(loadPlan(tmpContext()), { goal: '', milestones: [], tasks: [], contracts: {} });
});

test('loadPlan names a file with bad JSON', () => {
  const dir = tmpContext();
  writeText(dir, 'plan/tasks/t1.json', '{ nope');
  assert.throws(() => loadPlan(dir), /plan\/tasks\/t1\.json/);
});

// ---------- checkPlan ----------

test('a valid plan has no problems', () => {
  const plan = planOf([makeTask(), makeTask({ id: 't2', dependsOn: ['t1', 'contract:auth-api'] })],
    { 'auth-api': { name: 'auth-api', state: 'proposed' } }, [{ id: 'm1', title: 'M', order: 1 }]);
  assert.deepEqual(checkPlan(plan), []);
});

test('a dependency loop is refused and named', () => {
  const plan = planOf([
    makeTask({ id: 'a', dependsOn: ['b'] }),
    makeTask({ id: 'b', dependsOn: ['c'] }),
    makeTask({ id: 'c', dependsOn: ['a'] }),
  ]);
  const problems = checkPlan(plan);
  assert.equal(problems.filter((p) => /loop/.test(p)).length, 1);
  assert.match(problems.join('\n'), /dependency loop: a -> b -> c -> a/);
});

test('a task that depends on itself is a loop', () => {
  assert.match(checkPlan(planOf([makeTask({ id: 'a', dependsOn: ['a'] })])).join('\n'), /loop: a -> a/);
});

test('an unknown dependency and an unknown contract are refused', () => {
  const problems = checkPlan(planOf([makeTask({ dependsOn: ['ghost', 'contract:nope'] })])).join('\n');
  assert.match(problems, /t1.*unknown dependency "ghost"/);
  assert.match(problems, /t1.*unknown contract "nope"/);
});

test('duplicate and unsafe ids are refused', () => {
  const problems = checkPlan(planOf([makeTask(), makeTask(), makeTask({ id: '../x' })])).join('\n');
  assert.match(problems, /duplicate task id "t1"/);
  assert.match(problems, /task id "\.\.\/x"/);
});

test('bad task data is reported, not a crash', () => {
  const problems = checkPlan(planOf([
    makeTask({ files: 'src/a.js', state: 'constructor' }),
    makeTask({ id: 't2', doneCriteria: 'x', qa: 'y', approvals: 'z', history: {} }),
    makeTask({ id: 't3', state: undefined }),
    null,
  ])).join('\n');
  assert.match(problems, /task t1: files must be a list/);
  assert.match(problems, /task t1: unknown state "constructor"/);
  assert.match(problems, /task t2: doneCriteria must be a list/);
  assert.match(problems, /task t2: qa must be a list/);
  assert.match(problems, /task t2: approvals must be a list/);
  assert.match(problems, /task t2: history must be a list/);
  assert.match(problems, /task t3: unknown state undefined/);
  assert.match(problems, /must be an object/);
  assert.throws(() => setTaskState(makeTask({ state: 'constructor' }), 'ready', { by: 'X', now: NOW }), /unknown state "constructor"/);
  assert.throws(() => setTaskState(makeTask({ state: 'toString' }), 'building', { by: 'X', now: NOW }), /SleekError|not allowed|unknown state/);
});

test('a QA case for an unknown done criterion is a problem', () => {
  const t = makeTask();
  t.qa[0].criterion = 'd9';
  assert.match(checkPlan(planOf([t])).join('\n'), /q1 checks unknown done criterion "d9"/);
});

// ---------- isReady ----------

test('a complete task is ready', () => {
  assert.deepEqual(isReady(makeTask(), planOf([makeTask()]), config()), { ready: true, missing: [] });
});

test('a task without an owner is not ready and the message names the gap', () => {
  const t = makeTask({ owner: '' });
  const r = isReady(t, planOf([t]), config());
  assert.equal(r.ready, false);
  assert.match(r.missing.join('\n'), /owner/);
});

test('a task without a done criterion is not ready', () => {
  const t = makeTask({ doneCriteria: [], qa: [] });
  const r = isReady(t, planOf([t]));
  assert.equal(r.ready, false);
  assert.match(r.missing.join('\n'), /done criteri/);
});

test('a done criterion without a QA case is not ready and is named', () => {
  const t = makeTask({ doneCriteria: [{ id: 'd1', text: 'a' }, { id: 'd2', text: 'b' }] });
  const r = isReady(t, planOf([t]));
  assert.equal(r.ready, false);
  assert.deepEqual(r.missing, ['done criterion d2 has no QA case']);
});

test('each other gap is named', () => {
  const t = makeTask({ team: '', result: ' ', risk: 'huge', dependsOn: undefined });
  const msg = isReady(t, planOf([t])).missing.join('\n');
  assert.match(msg, /team/);
  assert.match(msg, /result/);
  assert.match(msg, /risk/);
  assert.match(msg, /dependsOn/);
});

test('a team that is not in config is named', () => {
  const t = makeTask({ team: 'ios' });
  assert.match(isReady(t, planOf([t]), config()).missing.join('\n'), /team "ios" is not in config/);
});

test('a dependency that is not done keeps a task from ready', () => {
  const dep = makeTask({ id: 't0', state: 'building' });
  const t = makeTask({ dependsOn: ['t0'] });
  assert.match(isReady(t, planOf([dep, t])).missing.join('\n'), /dependency t0 is not done \(state building\)/);
  assert.equal(isReady(t, planOf([{ ...dep, state: 'done' }, t])).ready, true);
});

test('a contract dependency is met only when the contract is agreed', () => {
  const t = makeTask({ dependsOn: ['contract:auth-api'] });
  const proposed = isReady(t, planOf([t], { 'auth-api': { name: 'auth-api', state: 'proposed' } }));
  assert.equal(proposed.ready, false);
  assert.match(proposed.missing.join('\n'), /contract auth-api is not agreed \(state proposed\)/);
  const missing = isReady(t, planOf([t]));
  assert.match(missing.missing.join('\n'), /contract auth-api is unknown/);
  assert.equal(isReady(t, planOf([t], { 'auth-api': agreedContract() })).ready, true);
});

test('a contract dependency is met while the provider task is still building', () => {
  const dir = tmpContext();
  writeJson(dir, 'plan/tasks/provider.json', makeTask({ id: 'provider', team: 'api', state: 'building' }));
  writeJson(dir, 'plan/tasks/client.json', makeTask({ id: 'client', dependsOn: ['contract:auth-api'] }));
  writeJson(dir, 'contracts/auth-api.json', agreedContract());
  const plan = loadPlan(dir);
  assert.equal(plan.contracts['auth-api'].state, 'agreed');
  const client = plan.tasks.find((t) => t.id === 'client');
  assert.deepEqual(isReady(client, plan, config()), { ready: true, missing: [] });
});

test('a stored "agreed" is not trusted: the state comes from acceptedBy', () => {
  const dir = tmpContext();
  writeJson(dir, 'plan/tasks/client.json', makeTask({ id: 'client', dependsOn: ['contract:auth-api'] }));
  writeJson(dir, 'contracts/auth-api.json', agreedContract({ state: 'agreed', acceptedBy: [] }));
  const plan = loadPlan(dir);
  assert.equal(plan.contracts['auth-api'].state, 'proposed');
  const r = isReady(plan.tasks[0], plan);
  assert.equal(r.ready, false);
  assert.match(r.missing.join('\n'), /contract auth-api is not agreed/);
  const old = agreedContract({ acceptedBy: [{ team: 'web', version: 2 }, { team: 'ios', version: 1 }] });
  assert.equal(isReady(plan.tasks[0], planOf(plan.tasks, { 'auth-api': old })).ready, false, 'an older version is not enough');
  const noConsumers = agreedContract({ consumers: [], state: 'agreed' });
  assert.equal(isReady(plan.tasks[0], planOf(plan.tasks, { 'auth-api': noConsumers })).ready, false);
});

// ---------- high risk ----------

test('risk high or files in a risk area make a task high risk', () => {
  assert.equal(isHighRisk(makeTask({ risk: 'high' }), config()), true);
  assert.equal(isHighRisk(makeTask({ files: ['src/auth/token.js'] }), config()), true);
  assert.equal(isHighRisk(makeTask({ files: ['./src/auth'] }), config()), true);
  assert.equal(isHighRisk(makeTask({ files: ['src/'] }), config()), true, 'a folder that holds a risk area');
  assert.equal(isHighRisk(makeTask({ files: ['src/authx/a.js'] }), config()), false);
  assert.equal(isHighRisk(makeTask(), config()), false);
  assert.equal(isHighRisk(makeTask({ files: ['lib/a'] }), config({ riskAreas: ['lib/'] })), true, 'plain string risk areas');
});

test('the repo root and absolute paths are high risk for a risk area', () => {
  for (const f of ['.', './', '/', '', '/src/auth/', '/src/auth/token.js', '/src', './/src/auth', 'src\\auth\\x.js']) {
    assert.equal(isHighRisk(makeTask({ files: [f] }), config()), true, JSON.stringify(f));
  }
  assert.equal(isHighRisk(makeTask({ files: ['/src/authx/a.js'] }), config()), false);
  assert.equal(isHighRisk(makeTask({ files: ['src/login/'] }), config({ riskAreas: ['/'] })), true, 'a root risk area');
  assert.equal(isHighRisk(makeTask({ files: 'src/auth/x.js' }), config()), true, 'a string is read as one file');
});

// ---------- setTaskState ----------

test('planned -> ready is refused when the task is not ready, and names the gap', () => {
  const t = makeTask({ owner: '' });
  assert.throws(() => setTaskState(t, 'ready', { by: 'Ben', now: NOW, plan: planOf([t]) }), /owner/);
});

test('planned -> ready -> building -> verifying works and appends history', () => {
  const t0 = makeTask();
  const t1 = setTaskState(t0, 'ready', { by: 'Ben', now: NOW, plan: planOf([t0]), config: config() });
  const t2 = setTaskState(t1, 'building', { by: 'Dev', now: NOW });
  const t3 = setTaskState(t2, 'verifying', { by: 'Dev', now: NOW });
  assert.equal(t3.state, 'verifying');
  assert.deepEqual(t3.history.map((h) => h.state), ['planned', 'ready', 'building', 'verifying']);
  assert.deepEqual(t3.history[1], { state: 'ready', at: NOW, by: 'Ben' });
  assert.equal(t0.state, 'planned', 'input is not changed');
  assert.equal(t0.history.length, 1, 'input history is not changed');
  assert.equal(setTaskState(t3, 'building', { by: 'Dev', now: NOW }).state, 'building');
});

test('done -> building reopens a task only with a reason', () => {
  const t = makeTask({ state: 'done', commit: 'abc1234', qa: passedQa('abc1234') });
  assert.throws(() => setTaskState(t, 'building', { by: 'Ben', now: NOW }), /reason/);
  const r = setTaskState(t, 'building', { by: 'Ben', now: NOW, reason: 'Bug found in review' });
  assert.equal(r.state, 'building');
  assert.deepEqual(r.history.at(-1), { state: 'building', at: NOW, by: 'Ben', reason: 'Bug found in review' });
  assert.throws(() => setTaskState(t, 'verifying', { by: 'Ben', now: NOW, reason: 'x' }), /done -> verifying/);
});

test('a state change needs a name', () => {
  assert.throws(() => setTaskState(makeTask({ state: 'ready' }), 'building', { now: NOW }), /name/);
});

test('invalid transitions are refused', () => {
  assert.throws(() => setTaskState(makeTask({ state: 'planned' }), 'building', { by: 'X', now: NOW }), /planned -> building/);
  assert.throws(() => setTaskState(makeTask({ state: 'building' }), 'done', { by: 'X', now: NOW }), /building -> done/);
  assert.throws(() => setTaskState(makeTask({ state: 'done' }), 'blocked', { by: 'X', now: NOW, reason: 'r', unblockBy: 'u' }), /done/);
  assert.throws(() => setTaskState(makeTask(), 'flying', { by: 'X', now: NOW }), /unknown state/);
});

test('blocked needs a reason and who can unblock, and returns to the previous state', () => {
  const t = makeTask({ state: 'building' });
  assert.throws(() => setTaskState(t, 'blocked', { by: 'Dev', now: NOW, unblockBy: 'Ben' }), /reason/);
  assert.throws(() => setTaskState(t, 'blocked', { by: 'Dev', now: NOW, reason: 'No API key' }), /unblock/);
  const b = setTaskState(t, 'blocked', { by: 'Dev', now: NOW, reason: 'No API key', unblockBy: 'Ben' });
  assert.equal(b.state, 'blocked');
  assert.deepEqual(b.blocked, { reason: 'No API key', unblockBy: 'Ben', by: 'Dev', at: NOW, from: 'building' });
  assert.equal(b.history.at(-1).reason, 'No API key');
  assert.throws(() => setTaskState(b, 'verifying', { by: 'Ben', now: NOW }), /previous state building/);
  const back = setTaskState(b, 'building', { by: 'Ben', now: NOW });
  assert.equal(back.state, 'building');
  assert.equal(back.blocked, null);
});

test('done is refused with an unrun QA case', () => {
  const t = makeTask({ state: 'verifying', commit: 'abc1234' });
  assert.throws(() => setTaskState(t, 'done', { by: 'Ben', now: NOW }), /q1.*not run/);
});

test('done is refused with a failed QA case', () => {
  const qa = passedQa('abc1234');
  qa[0].result = 'failed';
  const t = makeTask({ state: 'verifying', commit: 'abc1234', qa });
  assert.throws(() => setTaskState(t, 'done', { by: 'Ben', now: NOW }), /q1.*failed/);
});

test('done is refused when a pass belongs to an older commit', () => {
  const t = makeTask({ state: 'verifying', commit: 'def5678', qa: passedQa('abc1234') });
  assert.throws(() => setTaskState(t, 'done', { by: 'Ben', now: NOW }), /q1.*commit abc1234.*def5678/);
});

test('done is refused for a task without a commit or without QA cases', () => {
  assert.throws(() => setTaskState(makeTask({ state: 'verifying', qa: passedQa(null) }), 'done', { by: 'R', now: NOW }), /commit/);
  assert.throws(() => setTaskState(makeTask({ state: 'verifying', commit: 'abc1234', qa: [] }), 'done', { by: 'R', now: NOW }), /QA case/);
});

test('done works when every QA case passed for the current commit', () => {
  const t = makeTask({ state: 'verifying', commit: 'abc1234', qa: passedQa('abc1234') });
  const d = setTaskState(t, 'done', { by: 'Ben', now: NOW, config: config(), mergedBy: 'Ben' });
  assert.equal(d.state, 'done');
});

test('done is refused for a high-risk task without a highRisk approval', () => {
  const t = makeTask({ state: 'verifying', commit: 'abc1234', qa: passedQa('abc1234'), risk: 'high' });
  assert.throws(() => setTaskState(t, 'done', { by: 'Ben', now: NOW, config: config() }), /highRisk approval/);
  const viaArea = makeTask({ state: 'verifying', commit: 'abc1234', qa: passedQa('abc1234'), files: ['src/auth/x.js'] });
  assert.throws(() => setTaskState(viaArea, 'done', { by: 'Ben', now: NOW, config: config() }), /highRisk approval/);
  const ok = approve(t, 'highRisk', 'Ben', NOW);
  assert.equal(setTaskState(ok, 'done', { by: 'Ben', now: NOW, config: config(), mergedBy: 'Ben' }).state, 'done');
});

test('done checks gate evidence for automated cases when evidenceFor is given', () => {
  const qa = passedQa('abc1234');
  qa[0].type = 'automated';
  const t = makeTask({ state: 'verifying', commit: 'abc1234', qa });
  assert.throws(() => setTaskState(t, 'done', { by: 'R', now: NOW, evidenceFor: () => null }), /gate evidence/);
  assert.throws(() => setTaskState(t, 'done', { by: 'R', now: NOW, evidenceFor: () => ({ commit: 'abc1234', passed: false }) }), /gate evidence/);
  const d = setTaskState(t, 'done', { by: 'R', now: NOW, mergedBy: 'Ben', evidenceFor: (c) => ({ commit: c, passed: true, clean: true }) });
  assert.equal(d.state, 'done');
});

// ---------- approve ----------

test('approve needs a name and a known kind, and does not change the input', () => {
  const t = makeTask();
  assert.throws(() => approve(t, 'highRisk', '', NOW), /name/);
  assert.throws(() => approve(t, 'highRisk', '   ', NOW), /name/);
  assert.throws(() => approve(t, 'vibes', 'Ben', NOW), /kind/);
  const a = approve(t, 'design', 'Ben', NOW);
  assert.deepEqual(a.approvals, [{ kind: 'design', by: 'Ben', at: NOW }]);
  assert.deepEqual(t.approvals, []);
});

// ---------- saveTask ----------

test('saveTask writes the task deterministically in a fixed key order', () => {
  const dir = tmpContext();
  const t = makeTask();
  const shuffled = Object.fromEntries(Object.entries(t).reverse());
  const file = saveTask(dir, shuffled);
  assert.equal(file, join(dir, 'plan', 'tasks', 't1.json'));
  const first = readFileSync(file, 'utf8');
  saveTask(dir, t);
  assert.equal(readFileSync(file, 'utf8'), first);
  assert.ok(first.endsWith('}\n'));
  assert.deepEqual(Object.keys(JSON.parse(first)).slice(0, 3), ['id', 'title', 'milestone']);
  assert.deepEqual(JSON.parse(first), t);
  assert.deepEqual(loadPlan(dir).tasks, [t]);
});

test('saveTask refuses an unsafe id', () => {
  assert.throws(() => saveTask(tmpContext(), makeTask({ id: '../../etc' })), /task id/);
});

test('history time defaults are ISO strings', () => {
  const t = setTaskState(makeTask({ state: 'ready' }), 'building', { by: 'Dev', now: new Date(T0) });
  assert.equal(t.history.at(-1).at, T0);
});

test('approve takes a compliance sign-off, as the compliance agents say (spec section 27)', () => {
  const a = approve(makeTask(), 'compliance', 'Ben', NOW);
  assert.equal(a.approvals.at(-1).kind, 'compliance');
});

test('contract state reads acceptedBy as the map that contract files use', async () => {
  const { contractState } = await import('../scripts/lib/plan.mjs');
  const c = { version: 2, consumers: ['web', 'ios'], acceptedBy: { web: { by: 'A', at: 'x', version: 2 } } };
  assert.equal(contractState(c), 'proposed');
  c.acceptedBy.ios = { by: 'B', at: 'x', version: 2 };
  assert.equal(contractState(c), 'agreed');
  c.acceptedBy.ios.version = 1;
  assert.equal(contractState(c), 'proposed');
});

// ---------- compliance findings and task refs (live test fixes) ----------

test('verifying records the open high compliance findings; done waits for a compliance approval', () => {
  const t = makeTask({ state: 'building', commit: 'abc1234', qa: passedQa('abc1234') });
  const v = setTaskState(t, 'verifying', { by: 'manager', now: NOW, complianceHigh: 2 });
  assert.equal(v.complianceFindings, 2);
  assert.throws(() => setTaskState(v, 'done', { by: 'Ben', now: NOW, config: config() }), /compliance approval/);
  const ok = approve(v, 'compliance', 'Dana', NOW);
  assert.equal(setTaskState(ok, 'done', { by: 'Ben', now: NOW, config: config(), mergedBy: 'Ben' }).state, 'done');
  const none = setTaskState(t, 'verifying', { by: 'manager', now: NOW, complianceHigh: 0 });
  assert.equal(none.complianceFindings, 0);
  assert.equal(setTaskState(none, 'done', { by: 'Ben', now: NOW, config: config(), mergedBy: 'Ben' }).state, 'done');
});

test('compliance findings must be a whole number and go only with verifying', () => {
  const t = makeTask({ state: 'building' });
  assert.throws(() => setTaskState(t, 'verifying', { by: 'm', now: NOW, complianceHigh: -1 }), /whole number/);
  assert.throws(() => setTaskState(t, 'verifying', { by: 'm', now: NOW, complianceHigh: 'two' }), /whole number/);
  assert.throws(() => setTaskState(makeTask({ state: 'planned' }), 'ready', { by: 'm', now: NOW, complianceHigh: 1 }), /verifying/);
  const kept = setTaskState({ ...t, complianceFindings: 1 }, 'verifying', { by: 'm', now: NOW });
  assert.equal(kept.complianceFindings, 1, 'a later round keeps the count until it is given again');
});

test('setTaskRefs records branch, commit and pull request, and checks each', () => {
  const t = setTaskRefs(makeTask(), { branch: 'task/t1', commit: 'ABC1234', pr: 'https://github.com/o/r/pull/7' });
  assert.deepEqual([t.branch, t.commit, t.pr], ['task/t1', 'abc1234', 'https://github.com/o/r/pull/7']);
  assert.equal(setTaskRefs(t, {}).branch, 'task/t1', 'nothing given changes nothing');
  assert.throws(() => setTaskRefs(t, { branch: 'main' }), /branch/);
  assert.throws(() => setTaskRefs(t, { commit: 'nothex' }), /commit/);
  assert.throws(() => setTaskRefs(t, { pr: 'http://example.com/pull/1' }), /https/);
  assert.throws(() => setTaskRefs(t, { pr: 'javascript:alert(1)' }), /https/);
  assert.throws(() => setTaskRefs(t, { pr: 'https://exa mple.com/x' }), /https/);
});

test('a task in verifying can record its compliance findings without a new state', () => {
  const v = makeTask({ state: 'verifying' });
  const r = setTaskState(v, 'verifying', { by: 'manager', now: NOW, complianceHigh: 1 });
  assert.equal(r.state, 'verifying');
  assert.equal(r.complianceFindings, 1);
  assert.match(r.history.at(-1).reason, /high compliance findings: 1/);
  assert.throws(() => setTaskState(v, 'verifying', { by: 'manager', now: NOW }), /compliance-high/);
});

// ---------- merge confirmation and compliance re-review (review and live test fixes) ----------

const verified = (over = {}) => makeTask({ state: 'verifying', commit: 'abc1234', qa: passedQa('abc1234'), ...over });

test('done needs the name of the person who confirmed the merge, and records it', () => {
  assert.throws(() => setTaskState(verified(), 'done', { by: 'Ben', now: NOW, config: config() }), /--merged-by/);
  assert.throws(() => setTaskState(verified(), 'done', { by: 'Ben', now: NOW, config: config(), mergedBy: '  ' }), /--merged-by/);
  const d = setTaskState(verified(), 'done', { by: 'manager', now: NOW, config: config(), mergedBy: ' Asha ' });
  assert.deepEqual(d.merge, { by: 'Asha', at: NOW });
  const reopened = setTaskState(d, 'building', { by: 'Ben', now: NOW, reason: 'bug found' });
  assert.equal(reopened.merge, null, 'a reopened task needs a new merge');
});

test('a compliance approval records the task commit and the open findings', () => {
  const v = verified({ complianceFindings: 1, complianceCommit: 'abc1234' });
  const a = approve(v, 'compliance', 'Dana', NOW);
  assert.deepEqual(a.approvals.at(-1), { kind: 'compliance', by: 'Dana', at: NOW, commit: 'abc1234', findings: 1 });
  assert.deepEqual(approve(v, 'design', 'Ben', NOW).approvals.at(-1), { kind: 'design', by: 'Ben', at: NOW });
});

test('a compliance approval of round 1 does not cover a finding of round 3', () => {
  // Round 1: one finding at c1, signed off.
  let t = makeTask({ state: 'building', commit: 'c1c1c1c', qa: passedQa('c1c1c1c') });
  t = setTaskState(t, 'verifying', { by: 'm', now: NOW, complianceHigh: 1 });
  t = approve(t, 'compliance', 'Dana', NOW);
  // Round 3: a new commit and a new finding.
  t = setTaskState(t, 'building', { by: 'm', now: NOW });
  t = { ...setTaskRefs(t, { commit: 'c3c3c3c' }), qa: passedQa('c3c3c3c') };
  t = setTaskState(t, 'verifying', { by: 'm', now: NOW, complianceHigh: 1 });
  assert.throws(() => setTaskState(t, 'done', { by: 'Ben', now: NOW, config: config(), mergedBy: 'Ben' }), /compliance approval/);
  t = approve(t, 'compliance', 'Dana', NOW);
  assert.equal(setTaskState(t, 'done', { by: 'Ben', now: NOW, config: config(), mergedBy: 'Ben' }).state, 'done');
});

test('an approval for fewer findings does not cover more findings at the same commit', () => {
  let t = setTaskState(verified(), 'verifying', { by: 'm', now: NOW, complianceHigh: 1 });
  t = approve(t, 'compliance', 'Dana', NOW);
  t = setTaskState(t, 'verifying', { by: 'm', now: NOW, complianceHigh: 2 });
  assert.throws(() => setTaskState(t, 'done', { by: 'Ben', now: NOW, config: config(), mergedBy: 'Ben' }), /compliance approval/);
});

test('the compliance count goes down only after a new commit or an approval for the current commit', () => {
  const t = setTaskState(verified(), 'verifying', { by: 'm', now: NOW, complianceHigh: 2 });
  assert.equal(t.complianceCommit, 'abc1234');
  assert.throws(() => setTaskState(t, 'verifying', { by: 'm', now: NOW, complianceHigh: 0 }), /re-review|new commit/);
  assert.equal(setTaskState(t, 'verifying', { by: 'm', now: NOW, complianceHigh: 3 }).complianceFindings, 3, 'more is always allowed');
  const newCommit = setTaskRefs(t, { commit: 'def5678' });
  assert.equal(setTaskState(newCommit, 'verifying', { by: 'm', now: NOW, complianceHigh: 0 }).complianceFindings, 0);
  const signed = approve(t, 'compliance', 'Dana', NOW);
  assert.equal(setTaskState(signed, 'verifying', { by: 'm', now: NOW, complianceHigh: 0 }).complianceFindings, 0);
  // Through a fail round at the same commit, the rule still holds.
  const back = setTaskState(t, 'building', { by: 'm', now: NOW });
  assert.throws(() => setTaskState(back, 'verifying', { by: 'm', now: NOW, complianceHigh: 0 }), /re-review|new commit/);
});

test('an approval for fewer findings does not let a higher count be lowered at the same commit', () => {
  let v = setTaskState(verified(), 'verifying', { by: 'manager', now: NOW, complianceHigh: 2 });
  v = approve(v, 'compliance', 'Dana', NOW);
  v = setTaskState(v, 'verifying', { by: 'manager', now: NOW, complianceHigh: 5 });
  assert.throws(() => setTaskState(v, 'verifying', { by: 'x', now: NOW, complianceHigh: 0 }), /re-review|compliance approval/);
});
