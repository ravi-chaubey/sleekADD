import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  claimManager, heartbeat, releaseManager, loadManager, recordRunning, finishRunning, nextTasks, reconcile, pathsOverlap,
  trackRunning, untrackRunning, promotable,
} from '../scripts/lib/manager.mjs';
import { tmpContext, makeTask, planOf, config } from './helpers.mjs';

const T = (min) => new Date(Date.UTC(2026, 0, 1, 0, min)).toISOString();
const C1 = 'a'.repeat(40);
const claim = (dir, session, now, extra = {}) =>
  claimManager(dir, 'web', { session, person: 'Ben', now, heartbeatMinutes: 30, ...extra });
const ready = (id, extra = {}) => makeTask({ id, state: 'ready', files: [`src/${id}/`], ...extra });

// ---------- claim, heartbeat, release ----------

test('a first claim writes manager/<team>.json with the schema fields', () => {
  const dir = tmpContext();
  const r = claim(dir, 's1', T(0));
  assert.equal(r.takeover, false);
  const saved = JSON.parse(readFileSync(join(dir, 'manager', 'web.json'), 'utf8'));
  assert.deepEqual(saved, { team: 'web', session: 's1', person: 'Ben', startedAt: T(0), heartbeatAt: T(0), running: [] });
  assert.deepEqual(loadManager(dir, 'web'), saved);
  assert.equal(loadManager(dir, 'ios'), null);
});

test('a second claim with a fresh heartbeat is refused', () => {
  const dir = tmpContext();
  claim(dir, 's1', T(0));
  assert.throws(() => claim(dir, 's2', T(29)), (e) => e.code === 'MANAGER_ACTIVE' && /s1/.test(e.message) && /Ben/.test(e.message));
  assert.equal(loadManager(dir, 'web').session, 's1');
});

test('an old heartbeat can be claimed', () => {
  const dir = tmpContext();
  claim(dir, 's1', T(0));
  const r = claim(dir, 's2', T(31));
  assert.equal(r.state.session, 's2');
  assert.equal(r.previous.session, 's1');
});

test('a confirmed takeover works while the heartbeat is fresh', () => {
  const dir = tmpContext();
  claim(dir, 's1', T(0));
  recordRunning(dir, 'web', 's1', { task: 't1', branch: 'task/t1', base: 'main', baseCommit: C1 }, T(1));
  const r = claim(dir, 's2', T(5), { takeover: true, person: 'Mia' });
  assert.equal(r.takeover, true);
  assert.equal(r.state.session, 's2');
  assert.equal(r.state.person, 'Mia');
  assert.equal(r.state.running.length, 1, 'running tasks stay so the new manager can check them');
});

test('the same session can claim again and a heartbeat moves only for the holder', () => {
  const dir = tmpContext();
  claim(dir, 's1', T(0));
  assert.equal(claim(dir, 's1', T(10)).state.heartbeatAt, T(10));
  heartbeat(dir, 'web', 's1', T(20));
  assert.equal(loadManager(dir, 'web').heartbeatAt, T(20));
  assert.throws(() => heartbeat(dir, 'web', 's2', T(21)), /s1/);
  assert.throws(() => heartbeat(dir, 'ios', 's1', T(21)), /No manager/);
});

test('release frees the team; only the holder can release', () => {
  const dir = tmpContext();
  claim(dir, 's1', T(0));
  assert.throws(() => releaseManager(dir, 'web', 's2'), /s1/);
  releaseManager(dir, 'web', 's1');
  assert.equal(loadManager(dir, 'web').session, null);
  assert.equal(claim(dir, 's2', T(1)).state.session, 's2');
});

test('a claim needs a safe team, a session and a person', () => {
  const dir = tmpContext();
  assert.throws(() => claimManager(dir, '../x', { session: 's', person: 'P', now: T(0) }), /team/);
  assert.throws(() => claimManager(dir, 'web', { person: 'P', now: T(0) }), /session/);
  assert.throws(() => claimManager(dir, 'web', { session: 's', now: T(0) }), /person/);
});

test('a heartbeat that cannot be read counts as fresh', () => {
  const dir = tmpContext();
  claim(dir, 's1', T(0));
  const file = join(dir, 'manager', 'web.json');
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), heartbeatAt: 'soon' }));
  assert.throws(() => claim(dir, 's2', T(500)), /MANAGER_ACTIVE|active|holds/);
  assert.equal(claim(dir, 's2', T(500), { takeover: true }).state.session, 's2');
});

test('recordRunning and finishRunning keep the running list', () => {
  const dir = tmpContext();
  claim(dir, 's1', T(0));
  recordRunning(dir, 'web', 's1', { task: 't1', branch: 'task/t1', base: 'develop', baseCommit: C1 }, T(1));
  assert.deepEqual(loadManager(dir, 'web').running,
    [{ task: 't1', branch: 'task/t1', base: 'develop', baseCommit: C1, startedAt: T(1) }]);
  assert.throws(() => recordRunning(dir, 'web', 's1', { task: 't1', branch: 'task/t1b', base: 'develop', baseCommit: C1 }), /already running/);
  assert.throws(() => recordRunning(dir, 'web', 's1', { task: 't2', branch: 'main', base: 'develop', baseCommit: C1 }), /branch/);
  assert.throws(() => recordRunning(dir, 'web', 's1', { task: 't2', branch: 'task/t2', base: 'develop', baseCommit: 'xyz' }), /commit/);
  assert.throws(() => recordRunning(dir, 'web', 's2', { task: 't2', branch: 'task/t2', base: 'develop', baseCommit: C1 }), /s1/);
  finishRunning(dir, 'web', 's1', 't1');
  assert.deepEqual(loadManager(dir, 'web').running, []);
  assert.throws(() => finishRunning(dir, 'web', 's1', 't1'), /not running/);
});

// ---------- nextTasks ----------

test('paths overlap by whole path segments', () => {
  assert.equal(pathsOverlap(['src/login/'], ['src/login/form.js']), true);
  assert.equal(pathsOverlap(['src/login'], ['src/log']), false);
  assert.equal(pathsOverlap(['./src/a.js'], ['src/a.js']), true);
  assert.equal(pathsOverlap(['.'], ['anything']), true);
});

test('only ready tasks with done dependencies are returned, in a fixed order', () => {
  const plan = planOf([
    ready('c', { milestone: 'm1', risk: 'low' }),
    ready('b', { milestone: 'm1', risk: 'high' }),
    ready('a', { milestone: 'm2', risk: 'high' }),
    ready('d', { milestone: 'm1', risk: 'low' }),
    ready('e', { dependsOn: ['p'] }),
    makeTask({ id: 'p', state: 'building', files: ['lib/p/'] }),
    makeTask({ id: 'q', state: 'planned', files: ['lib/q/'] }),
  ], {}, [{ id: 'm2', order: 2 }, { id: 'm1', order: 1 }]);
  const r = nextTasks(plan, [], 10, config());
  assert.deepEqual(r.tasks, ['b', 'c', 'd', 'a']);
  const e = r.skipped.find((s) => s.id === 'e');
  assert.match(e.reason, /dependency p is not done/);
  assert.equal(r.skipped.some((s) => s.id === 'q' || s.id === 'p'), false, 'only ready tasks are considered');
});

test('a task whose files overlap a running task or a chosen task is not returned', () => {
  const plan = planOf([
    makeTask({ id: 'r', state: 'building', files: ['src/shared/'] }),
    ready('a', { files: ['src/shared/x.js'] }),
    ready('b', { files: ['src/b/'] }),
    ready('c', { files: ['src/b/c.js'] }),
  ]);
  const r = nextTasks(plan, [{ task: 'r' }], 5, config());
  assert.deepEqual(r.tasks, ['b']);
  assert.match(r.skipped.find((s) => s.id === 'a').reason, /overlap.*\br\b/);
  assert.match(r.skipped.find((s) => s.id === 'c').reason, /overlap.*\bb\b/);
});

test('a task without files runs only alone', () => {
  const plan = planOf([ready('a', { files: [] }), ready('b')]);
  assert.deepEqual(nextTasks(plan, [], 5, config()).tasks, ['a']);
  assert.match(nextTasks(plan, [], 5, config()).skipped[0].reason, /overlap/);
});

test('the limit is kept, counting running tasks', () => {
  const plan = planOf([
    makeTask({ id: 'r', state: 'building', files: ['lib/r/'] }),
    ready('a'), ready('b'), ready('c'),
  ]);
  let r = nextTasks(plan, [{ task: 'r' }], 3, config());
  assert.deepEqual(r.tasks, ['a', 'b']);
  assert.match(r.skipped.find((s) => s.id === 'c').reason, /limit/);
  r = nextTasks(plan, ['r'], 1, config());
  assert.deepEqual(r.tasks, []);
  assert.equal(r.skipped.length, 3);
});

test('the limit comes from config when not given', () => {
  const plan = planOf([ready('a'), ready('b')]);
  assert.deepEqual(nextTasks(plan, [], undefined, config({ manager: { maxParallel: 1 } })).tasks, ['a']);
});

test('a task waiting for approval does not stop other tasks', () => {
  const plan = planOf([
    makeTask({ id: 'w', state: 'verifying', risk: 'high', files: ['src/w/'] }),
    ready('a'),
  ]);
  const r = nextTasks(plan, [{ task: 'w' }], 1, config());
  assert.deepEqual(r.tasks, ['a']);
});

test('a contract dependency is met when the contract is agreed', () => {
  const agreed = { name: 'api', version: 1, consumers: ['web'], acceptedBy: [{ team: 'web', version: 1, by: 'A' }] };
  const proposed = { name: 'api2', version: 1, consumers: ['web'], acceptedBy: [] };
  const plan = planOf([ready('a', { dependsOn: ['contract:api'] }), ready('b', { dependsOn: ['contract:api2'] })],
    { api: agreed, api2: proposed });
  const r = nextTasks(plan, [], 5, config());
  assert.deepEqual(r.tasks, ['a']);
  assert.match(r.skipped[0].reason, /contract api2 is not agreed/);
});

test('a team filter keeps only that team, and running tasks are not chosen again', () => {
  const plan = planOf([ready('a'), ready('b', { team: 'api' }), ready('c')]);
  const r = nextTasks(plan, [{ task: 'c' }], 5, config(), { team: 'web' });
  assert.deepEqual(r.tasks, ['a']);
  assert.match(r.skipped.find((s) => s.id === 'c').reason, /already running/);
  assert.equal(r.skipped.some((s) => s.id === 'b'), false);
});

// ---------- reconcile ----------

function g(cwd, ...args) {
  return execFileSync('git', args, {
    cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@example.invalid' },
  }).trim();
}

test('reconcile finds a missing branch and an advanced commit', () => {
  const root = mkdtempSync(join(tmpdir(), 'sleekadd-rec-'));
  const bare = join(root, 'remote.git');
  const work = join(root, 'work');
  g(root, 'init', '-q', '--bare', bare);
  g(root, 'init', '-q', work);
  g(work, 'checkout', '-q', '-b', 'main');
  writeFileSync(join(work, 'a.txt'), 'a\n');
  g(work, 'add', '.');
  g(work, 'commit', '-q', '-m', 'one');
  const base = g(work, 'rev-parse', 'HEAD');
  g(work, 'remote', 'add', 'origin', bare);
  g(work, 'push', '-q', 'origin', 'main');
  g(work, 'checkout', '-q', '-b', 'task/a');
  writeFileSync(join(work, 'b.txt'), 'b\n');
  g(work, 'add', '.');
  g(work, 'commit', '-q', '-m', 'two');
  const ahead = g(work, 'rev-parse', 'HEAD');
  g(work, 'push', '-q', 'origin', 'task/a');
  g(work, 'branch', '-q', 'task/c', base);
  g(work, 'push', '-q', 'origin', 'task/c');
  g(work, 'branch', '-q', 'task/local', ahead);
  const state = {
    team: 'web', session: 's1', running: [
      { task: 'a', branch: 'task/a', base: 'main', baseCommit: base },
      { task: 'b', branch: 'task/b', base: 'main', baseCommit: base },
      { task: 'c', branch: 'task/c', base: 'main', baseCommit: base },
      { task: 'd', branch: 'task/local', base: 'main', baseCommit: base },
    ],
  };
  const r = reconcile(state, work);
  assert.deepEqual(r.missingBranch, ['b']);
  assert.deepEqual(r.advanced, [{ task: 'a', commit: ahead, where: 'remote' }, { task: 'd', commit: ahead, where: 'local' }]);
  assert.deepEqual(r.unchanged, ['c']);
});

test('paths with .. segments are resolved before the overlap check', async () => {
  const { normPath } = await import('../scripts/lib/plan.mjs');
  assert.equal(normPath('src/../lib/x'), 'lib/x/');
  assert.equal(normPath('./a/./b/'), 'a/b/');
});

// ---------- running records from task states, promotion, all teams (live test fixes) ----------

test('trackRunning adds or updates a running entry without a holder check; no manager file means no record', () => {
  const dir = tmpContext();
  assert.equal(trackRunning(dir, 'web', { task: 't1', branch: 'task/t1', base: 'develop', baseCommit: C1 }, T(1)), null);
  claim(dir, 's1', T(0));
  trackRunning(dir, 'web', { task: 't1', branch: 'task/t1', base: 'develop', baseCommit: C1 }, T(1));
  trackRunning(dir, 'web', { task: 't1', branch: 'task/t1-b', base: 'main', baseCommit: C1.toUpperCase() }, T(5));
  assert.deepEqual(loadManager(dir, 'web').running,
    [{ task: 't1', branch: 'task/t1-b', base: 'main', baseCommit: C1, startedAt: T(1) }]);
  releaseManager(dir, 'web', 's1');
  trackRunning(dir, 'web', { task: 't2', branch: 'task/t2', base: 'develop', baseCommit: C1 }, T(6));
  assert.equal(loadManager(dir, 'web').running.length, 2, 'a released team still keeps its running list');
  assert.throws(() => trackRunning(dir, 'web', { task: 't3', branch: 'main', base: 'develop', baseCommit: C1 }), /branch/);
  untrackRunning(dir, 'web', 't1');
  untrackRunning(dir, 'web', 'ghost');
  assert.deepEqual(loadManager(dir, 'web').running.map((r) => r.task), ['t2']);
  assert.equal(untrackRunning(dir, 'ios', 't1'), null);
});

test('promotable lists planned tasks that pass isReady, and names what the others miss', () => {
  const plan = planOf([
    makeTask({ id: 'dep', state: 'done' }),
    makeTask({ id: 'a', dependsOn: ['dep'] }),
    makeTask({ id: 'b', dependsOn: ['c'] }),
    makeTask({ id: 'c', state: 'building' }),
    makeTask({ id: 'd', team: 'api', owner: '' }),
    makeTask({ id: 'e', state: 'ready' }),
  ]);
  const r = promotable(plan, config());
  assert.deepEqual(r.promote, ['a']);
  assert.deepEqual(r.notReady.map((x) => x.id), ['b', 'd']);
  assert.match(r.notReady[0].reason, /dependency c is not done/);
  assert.match(r.notReady[1].reason, /owner is missing/);
  assert.deepEqual(promotable(plan, config(), { team: 'api' }).promote, []);
  assert.deepEqual(promotable(plan, config(), { team: 'api' }).notReady.map((x) => x.id), ['d']);
});

test('without a team filter, tasks of every team are chosen within one limit and no overlap', () => {
  const plan = planOf([ready('a'), ready('b', { team: 'api', files: ['server/b/'] }), ready('c', { team: 'api', files: ['src/a/x.js'] })]);
  const r = nextTasks(plan, [], 5, config());
  assert.deepEqual(r.tasks, ['a', 'b']);
  assert.match(r.skipped.find((s) => s.id === 'c').reason, /overlap/);
  assert.deepEqual(nextTasks(plan, [], 1, config()).tasks, ['a']);
});
