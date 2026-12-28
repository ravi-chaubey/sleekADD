// The task flow through the CLI on a real git repo: running records, dependencies in briefs, promotion,
// all-team planning, reconcile, gate show and QA messages (fixes from the live test).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isolate, g, write, world, writeEvidence, makeConfig } from './git-helpers.mjs';
import { tmpContext, writeJson, makeTask } from './helpers.mjs';

const CLI = fileURLToPath(new URL('../scripts/cli.mjs', import.meta.url));
const ROOT = isolate();

function cli(repo, ...args) {
  const r = spawnSync(process.execPath, [CLI, ...args, '--repo', repo], { encoding: 'utf8', env: process.env });
  return { code: r.status, out: r.stdout, err: r.stderr };
}
function ok(repo, ...args) {
  const r = cli(repo, ...args);
  assert.equal(r.code, 0, `${args.join(' ')}\n${r.out}\n${r.err}`);
  return r.out;
}
const taskOf = (dir, id) => JSON.parse(readFileSync(join(dir, 'plan', 'tasks', `${id}.json`), 'utf8'));
const managerOf = (dir, team) => JSON.parse(readFileSync(join(dir, 'manager', `${team}.json`), 'utf8'));

function commitFile(repo, rel, text, msg) {
  write(repo, rel, text);
  g(repo, 'add', '-A');
  g(repo, 'commit', '-q', '-m', msg);
  return g(repo, 'rev-parse', 'HEAD');
}

test('building records the branch and a running entry; verifying records commit and PR; done frees it', () => {
  const w = world(ROOT);
  const dir = tmpContext();
  writeJson(dir, 'plan/tasks/t1.json', makeTask({ state: 'ready', files: ['src/login.js'] }));
  ok(w.repo, 'manager', 'claim', '--team', 'web', '--session', 's1', '--person', 'Ben', '--context', dir);
  const mainCommit = g(w.repo, 'rev-parse', 'main');
  // The manager runs this on its own branch (main here) for a developer's task branch.
  g(w.repo, 'checkout', '-q', 'main');
  ok(w.repo, 'task', 'set-state', 't1', '--state', 'building', '--by', 'manager', '--branch', 'task/t1', '--context', dir);
  assert.equal(taskOf(dir, 't1').branch, 'task/t1');
  const run = managerOf(dir, 'web').running;
  assert.equal(run.length, 1);
  assert.deepEqual([run[0].task, run[0].branch, run[0].base, run[0].baseCommit], ['t1', 'task/t1', 'main', mainCommit]);

  // reconcile: no branch yet, then new commits on it.
  assert.match(ok(w.repo, 'manager', 'reconcile', '--team', 'web', '--context', dir), /Missing branch: t1/);
  g(w.repo, 'checkout', '-q', '-b', 'task/t1');
  const c1 = commitFile(w.repo, 'src/login.js', 'export const login = () => 1;\n', 'feat: login');
  assert.match(ok(w.repo, 'manager', 'reconcile', '--team', 'web', '--context', dir), new RegExp(`New commits: t1 at ${c1.slice(0, 12)} \\(local\\)`));

  const bad = cli(w.repo, 'task', 'set-state', 't1', '--state', 'verifying', '--by', 'manager', '--pr', 'http://x', '--context', dir);
  assert.equal(bad.code, 1);
  assert.match(bad.err, /https/);
  ok(w.repo, 'task', 'set-state', 't1', '--state', 'verifying', '--by', 'manager', '--commit', c1,
    '--pr', 'https://github.com/o/r/pull/1', '--compliance-high', '0', '--context', dir);
  let t = taskOf(dir, 't1');
  assert.deepEqual([t.state, t.commit, t.pr, t.complianceFindings], ['verifying', c1, 'https://github.com/o/r/pull/1', 0]);
  assert.match(readFileSync(join(dir, 'BOARD.md'), 'utf8'), /task\/t1 \| https:\/\/github\.com\/o\/r\/pull\/1 \|/);

  ok(w.repo, 'qa', 'record', 't1', '--case', 'q1', '--result', 'passed', '--by', 'Asha', '--context', dir);
  // The review found one high compliance finding: done waits for the named person.
  ok(w.repo, 'task', 'set-state', 't1', '--state', 'verifying', '--by', 'manager', '--compliance-high', '1', '--context', dir);
  const refused = cli(w.repo, 'task', 'set-state', 't1', '--state', 'done', '--by', 'Ben', '--context', dir);
  assert.equal(refused.code, 1);
  assert.match(refused.err, /compliance approval/);
  assert.match(readFileSync(join(dir, 'BOARD.md'), 'utf8'), /needs a compliance approval/);
  assert.match(ok(w.repo, 'task', 'approve', 't1', '--kind', 'compliance', '--by', 'Dana', '--context', dir),
    new RegExp(`for commit ${c1} and 1 open finding`));
  assert.deepEqual([taskOf(dir, 't1').approvals.at(-1).commit, taskOf(dir, 't1').approvals.at(-1).findings], [c1, 1]);
  const noMerge = cli(w.repo, 'task', 'set-state', 't1', '--state', 'done', '--by', 'Ben', '--context', dir);
  assert.equal(noMerge.code, 1);
  assert.match(noMerge.err, /--merged-by/);
  assert.equal(cli(w.repo, 'task', 'set-state', 't1', '--state', 'verifying', '--by', 'Ben', '--merged-by', 'Ben',
    '--compliance-high', '1', '--context', dir).code, 1, '--merged-by goes only with done');
  ok(w.repo, 'task', 'set-state', 't1', '--state', 'done', '--by', 'Ben', '--merged-by', 'Ben', '--context', dir);
  assert.deepEqual(managerOf(dir, 'web').running, []);
  t = taskOf(dir, 't1');
  assert.equal(t.state, 'done');
  assert.equal(t.merge.by, 'Ben');
});

test('a new commit at verifying sets earlier QA results back; blocked frees the running entry', () => {
  const w = world(ROOT);
  const dir = tmpContext();
  const qa = [{ ...makeTask().qa[0], result: 'passed', ranBy: 'Asha', evidence: 'ok', commit: w.commit }];
  writeJson(dir, 'plan/tasks/t1.json', makeTask({ state: 'building', branch: 'feature/login', commit: w.commit, qa }));
  ok(w.repo, 'manager', 'claim', '--team', 'web', '--session', 's1', '--person', 'Ben', '--context', dir);
  const c2 = commitFile(w.repo, 'src/x.js', 'x\n', 'more');
  ok(w.repo, 'task', 'set-state', 't1', '--state', 'verifying', '--by', 'manager', '--commit', c2, '--context', dir);
  const t = taskOf(dir, 't1');
  assert.equal(t.commit, c2);
  assert.equal(t.qa[0].result, 'not run');
  ok(w.repo, 'task', 'set-state', 't1', '--state', 'building', '--by', 'manager', '--context', dir);
  assert.equal(managerOf(dir, 'web').running.length, 1);
  ok(w.repo, 'task', 'set-state', 't1', '--state', 'blocked', '--by', 'manager', '--reason', 'three rounds', '--unblock-by', 'Ben', '--context', dir);
  assert.deepEqual(managerOf(dir, 'web').running, []);
});

test('without a manager file, building records the branch and no running entry', () => {
  const w = world(ROOT);
  const dir = tmpContext();
  writeJson(dir, 'plan/tasks/t1.json', makeTask({ state: 'ready' }));
  ok(w.repo, 'task', 'set-state', 't1', '--state', 'building', '--by', 'Asha', '--context', dir);
  assert.equal(taskOf(dir, 't1').branch, 'feature/login');
  assert.equal(existsSync(join(dir, 'manager', 'web.json')), false);
  const r = cli(w.repo, 'task', 'set-state', 't1', '--state', 'verifying', '--by', 'Asha', '--branch', 'main', '--context', dir);
  assert.equal(r.code, 1);
  assert.match(r.err, /branch/);
});

test('brief build lists dependencies and says to merge one that is not in the base yet', () => {
  const w = world(ROOT);
  const dir = tmpContext();
  g(w.repo, 'checkout', '-q', 'main');
  const base = g(w.repo, 'rev-parse', 'HEAD');
  writeJson(dir, 'plan/tasks/t0.json', makeTask({ id: 't0', state: 'done', branch: 'feature/login', commit: w.commit }));
  writeJson(dir, 'plan/tasks/t1.json', makeTask({ state: 'ready', dependsOn: ['t0'] }));
  let brief = ok(w.repo, 'brief', 'build', 't1', '--context', dir, '--base', 'main', '--base-commit', base);
  assert.ok(brief.includes(`Merge feature/login (${w.commit}) into your branch before you start, or wait until its pull request is merged.`));
  assert.match(brief, /Work on branch task\/t1/);
  g(w.repo, 'merge', '-q', '--ff-only', 'feature/login');
  brief = ok(w.repo, 'brief', 'build', 't1', '--context', dir);
  assert.match(brief, /t0: branch feature\/login, commit [0-9a-f]{40}: already in your base/);
  assert.doesNotMatch(brief, /Merge feature\/login/);
});

test('brief build gives the rules path and only the start of a long rules file', () => {
  const w = world(ROOT);
  const dir = tmpContext();
  writeJson(dir, 'plan/tasks/t1.json', makeTask({ state: 'ready' }));
  write(w.repo, '.sleekadd/rules.md', `# Rules\n\n${'Keep it small. '.repeat(60)}\nLAST_RULE_LINE\n`);
  const brief = ok(w.repo, 'brief', 'build', 't1', '--context', dir, '--base', 'main', '--base-commit', w.commit);
  assert.match(brief, /\.sleekadd\/rules\.md/);
  assert.doesNotMatch(brief, /LAST_RULE_LINE/);
});

test('manager next lists tasks to promote, promotes them with --promote, and plans for all teams', () => {
  const w = world(ROOT);
  const dir = tmpContext();
  writeJson(dir, 'plan/tasks/dep.json', makeTask({ id: 'dep', state: 'done', files: ['src/dep/'] }));
  writeJson(dir, 'plan/tasks/a.json', makeTask({ id: 'a', dependsOn: ['dep'], files: ['src/a/'] }));
  writeJson(dir, 'plan/tasks/b.json', makeTask({ id: 'b', dependsOn: ['a'], files: ['src/b/'] }));
  writeJson(dir, 'plan/tasks/c.json', makeTask({ id: 'c', team: 'api', state: 'ready', files: ['server/c/'] }));
  let out = ok(w.repo, 'manager', 'next', '--team', 'web', '--context', dir);
  assert.match(out, /No task can start now/);
  assert.match(out, /Ready to promote:\n- a: sleekadd task set-state a --state ready --by <name>/);
  assert.match(out, /- b: planned, not ready: dependency a is not done/);
  assert.equal(taskOf(dir, 'a').state, 'planned', 'listing changes nothing');

  out = ok(w.repo, 'manager', 'next', '--team', 'all', '--context', dir, '--json');
  const all = JSON.parse(out);
  assert.deepEqual(all.tasks, ['c']);
  assert.deepEqual(all.promote, [{ id: 'a', command: 'sleekadd task set-state a --state ready --by <name>' }]);

  const r = cli(w.repo, 'manager', 'next', '--team', 'all', '--promote', '--context', dir);
  assert.equal(r.code, 1);
  assert.match(r.err, /--by/);
  out = ok(w.repo, 'manager', 'next', '--team', 'all', '--promote', '--by', 'manager', '--context', dir);
  assert.match(out, /Promoted to ready: a/);
  assert.match(out, /Start: a, c/);
  assert.equal(taskOf(dir, 'a').state, 'ready');
  assert.equal(taskOf(dir, 'a').history.at(-1).by, 'manager');
});

test('manager next --team all counts the running tasks of every team in the limit', () => {
  const w = world(ROOT);
  const dir = tmpContext();
  writeJson(dir, 'plan/tasks/a.json', makeTask({ id: 'a', state: 'building', files: ['src/a/'] }));
  writeJson(dir, 'plan/tasks/b.json', makeTask({ id: 'b', team: 'api', state: 'ready', files: ['server/b/'] }));
  writeJson(dir, 'manager/web.json', { team: 'web', session: 's1', person: 'Ben', startedAt: null, heartbeatAt: null,
    running: [{ task: 'a', branch: 'task/a', base: 'main', baseCommit: w.commit, startedAt: null }] });
  const out = ok(w.repo, 'manager', 'next', '--team', 'all', '--limit', '1', '--context', dir);
  assert.match(out, /b: limit reached: 1 running, limit 1/);
});

test('gate show prints stored evidence for a commit, or exits 1 when there is none', () => {
  const w = world(ROOT);
  let r = cli(w.repo, 'gate', 'show', '--commit', w.commit);
  assert.equal(r.code, 1);
  assert.match(r.err, /No gate evidence/);
  writeEvidence(w.repo, w.commit);
  const out = ok(w.repo, 'gate', 'show', '--commit', w.commit.slice(0, 10));
  assert.match(out, /test: passed/);
  assert.match(out, new RegExp(`Gate passed for ${w.commit.slice(0, 12)}`));
  r = cli(w.repo, 'gate', 'show', '--commit', 'nothex!');
  assert.equal(r.code, 1);
});

test('qa record says results were set back only when earlier results existed for another commit', () => {
  const w = world(ROOT);
  const dir = tmpContext();
  writeJson(dir, 'plan/tasks/t1.json', makeTask({ state: 'verifying' }));
  let out = ok(w.repo, 'qa', 'record', 't1', '--case', 'q1', '--result', 'failed', '--by', 'Asha', '--commit', 'abc1234', '--context', dir);
  assert.doesNotMatch(out, /set back/);
  out = ok(w.repo, 'qa', 'record', 't1', '--case', 'q1', '--result', 'passed', '--by', 'Asha', '--commit', 'def5678', '--context', dir);
  assert.match(out, /set back to "not run"/);
});

// ---------- review and live test fixes (task 7) ----------

function cliAs(home, repo, ...args) {
  const r = spawnSync(process.execPath, [CLI, ...args, '--repo', repo], {
    encoding: 'utf8', env: { ...process.env, SLEEKADD_HOME: home },
  });
  return { code: r.status, out: r.stdout, err: r.stderr };
}
function okAs(home, repo, ...args) {
  const r = cliAs(home, repo, ...args);
  assert.equal(r.code, 0, `${args.join(' ')}\n${r.out}\n${r.err}`);
  return r.out;
}
const remoteSubject = (bare) => g(bare, 'log', '-1', '--format=%s', 'sleekadd/context');

test('a fail round run from the manager branch keeps the task branch; a base branch is never recorded', () => {
  const w = world(ROOT);
  const dir = tmpContext();
  writeJson(dir, 'plan/tasks/t1.json', makeTask({ state: 'ready', files: ['src/login.js'] }));
  writeJson(dir, 'plan/tasks/t2.json', makeTask({ id: 't2', state: 'ready', files: ['src/other.js'] }));
  ok(w.repo, 'manager', 'claim', '--team', 'web', '--session', 's1', '--person', 'Ben', '--context', dir);
  g(w.repo, 'checkout', '-q', '-b', 'develop', 'main');
  ok(w.repo, 'task', 'set-state', 't1', '--state', 'building', '--by', 'manager', '--branch', 'task/t1', '--context', dir);
  ok(w.repo, 'task', 'set-state', 't1', '--state', 'verifying', '--by', 'manager', '--commit', w.commit, '--context', dir);
  // The fail round: the manager is still on develop and gives no --branch.
  ok(w.repo, 'task', 'set-state', 't1', '--state', 'building', '--by', 'manager', '--context', dir);
  assert.equal(taskOf(dir, 't1').branch, 'task/t1');
  assert.equal(managerOf(dir, 'web').running.find((r) => r.task === 't1').branch, 'task/t1');
  // --branch is the only way to replace a recorded branch.
  ok(w.repo, 'task', 'set-state', 't1', '--state', 'verifying', '--by', 'manager', '--commit', w.commit, '--context', dir);
  ok(w.repo, 'task', 'set-state', 't1', '--state', 'building', '--by', 'manager', '--branch', 'task/t1-b', '--context', dir);
  assert.equal(taskOf(dir, 't1').branch, 'task/t1-b');
  // A task with no branch yet does not take a base branch (develop, or the base of a running entry).
  ok(w.repo, 'task', 'set-state', 't2', '--state', 'building', '--by', 'Asha', '--context', dir);
  assert.equal(taskOf(dir, 't2').branch, null);
});

test('without --context, state changes, approvals, QA, lessons and claims are pushed at once', () => {
  const w = world(ROOT);
  const homeB = join(w.t, 'homeB');
  ok(w.repo, 'context', 'init');
  okAs(homeB, w.repo, 'context', 'init'); // person B's clone, made before A's claim
  const dir = ok(w.repo, 'context', 'path').trim();
  writeJson(dir, 'plan/tasks/t1.json', makeTask({ state: 'planned' }));
  ok(w.repo, 'context', 'sync', '--message', 'plan: t1');

  ok(w.repo, 'task', 'set-state', 't1', '--state', 'ready', '--by', 'Asha');
  assert.equal(remoteSubject(w.bare), 'sleekadd: task set-state t1 ready');
  ok(w.repo, 'task', 'approve', 't1', '--kind', 'design', '--by', 'Asha');
  assert.equal(remoteSubject(w.bare), 'sleekadd: task approve t1 design');
  ok(w.repo, 'qa', 'record', 't1', '--case', 'q1', '--result', 'failed', '--by', 'Asha', '--commit', w.commit);
  assert.equal(remoteSubject(w.bare), 'sleekadd: qa record t1 q1 failed');
  const lesson = ok(w.repo, 'lesson', 'add', '--team', 'web', '--title', 'Use the stub', '--rule', 'Start the stub first', '--by', 'Asha');
  assert.match(remoteSubject(w.bare), /^sleekadd: lesson add \d{4}-\d{2}-\d{2}-use-the-stub$/);
  const path = /(teams\/web\/lessons\/\S+\.md)/.exec(lesson)[1];
  ok(w.repo, 'lesson', 'approve', path, '--by', 'Ben');
  assert.match(remoteSubject(w.bare), /^sleekadd: lesson approve /);
  assert.equal(g(dir, 'status', '--porcelain'), '');

  // A claims; B's clone is older, but B's claim reads the remote first and is refused.
  ok(w.repo, 'manager', 'claim', '--team', 'web', '--session', 'sA', '--person', 'Ann');
  assert.equal(remoteSubject(w.bare), 'sleekadd: manager claim web');
  const second = cliAs(homeB, w.repo, 'manager', 'claim', '--team', 'web', '--session', 'sB', '--person', 'Bo');
  assert.equal(second.code, 1, second.out);
  assert.match(second.err, /Session sA \(Ann\) holds the web manager/);
  ok(w.repo, 'manager', 'heartbeat', '--team', 'web', '--session', 'sA');
  assert.equal(remoteSubject(w.bare), 'sleekadd: manager heartbeat web');
  ok(w.repo, 'manager', 'release', '--team', 'web', '--session', 'sA');
  assert.equal(remoteSubject(w.bare), 'sleekadd: manager release web');
  okAs(homeB, w.repo, 'manager', 'claim', '--team', 'web', '--session', 'sB', '--person', 'Bo');
});

test('when the push fails, the local change stays and one warning line says to run context sync', () => {
  const w = world(ROOT);
  ok(w.repo, 'context', 'init');
  const dir = ok(w.repo, 'context', 'path').trim();
  writeJson(dir, 'plan/tasks/t1.json', makeTask({ state: 'planned' }));
  ok(w.repo, 'context', 'sync', '--message', 'plan: t1');
  const url = g(dir, 'remote', 'get-url', 'origin');
  g(dir, 'remote', 'set-url', 'origin', join(w.t, 'offline.git'));
  const r = cli(w.repo, 'task', 'set-state', 't1', '--state', 'ready', '--by', 'Asha');
  assert.equal(r.code, 0, r.err);
  assert.equal(taskOf(dir, 't1').state, 'ready');
  const lines = r.err.trim().split('\n');
  assert.equal(lines.length, 1, r.err);
  assert.match(lines[0], /^Warning: the change is saved in the local context clone but not shared .*context sync/);
  g(dir, 'remote', 'set-url', 'origin', url);
  ok(w.repo, 'context', 'sync', '--message', 'sleekadd: catch up');
  assert.equal(JSON.parse(g(w.bare, 'show', 'sleekadd/context:plan/tasks/t1.json')).state, 'ready');
});

test('gate evidence made in clone A is read by gate show, qa record and handoff save in clone B', () => {
  const w = world(ROOT, { config: makeConfig({ commands: { test: 'node -e "process.exit(0)"' } }) });
  const homeB = join(w.t, 'homeB');
  const repoB = join(w.t, 'repoB');
  g(w.t, 'clone', '-q', w.bare, repoB);
  g(repoB, 'checkout', '-q', 'feature/login');
  ok(w.repo, 'context', 'init');
  okAs(homeB, repoB, 'context', 'init');
  const dirA = ok(w.repo, 'context', 'path').trim();
  writeJson(dirA, 'plan/tasks/t1.json', makeTask({
    state: 'verifying', commit: w.commit, qa: [{ ...makeTask().qa[0], type: 'automated' }],
  }));
  ok(w.repo, 'context', 'sync', '--message', 'plan: t1');

  const run = ok(w.repo, 'gate', 'run');
  assert.match(run, new RegExp(`Shared copy: evidence/${w.commit}\\.json`));
  assert.equal(remoteSubject(w.bare), `sleekadd: gate run ${w.commit.slice(0, 12)}`);
  const shared = JSON.parse(g(w.bare, 'show', `sleekadd/context:evidence/${w.commit}.json`));
  assert.equal(shared.passed, true);

  const show = okAs(homeB, repoB, 'gate', 'show', '--commit', w.commit);
  assert.match(show, new RegExp(`Gate passed for ${w.commit.slice(0, 12)}`));
  assert.match(show, /evidence\//);
  okAs(homeB, repoB, 'qa', 'record', 't1', '--case', 'q1', '--result', 'passed', '--by', 'test-runner', '--commit', w.commit);
  const handoff = write(w.t, 'handoff.json', JSON.stringify({
    task: 't1', team: 'web', author: 'Bo', status: 'complete', what: 'w', why: 'w', where: 'w', how: 'w', impact: 'w',
    goal: 'g', done: 'd', notDone: 'n', nextStep: 'n', branch: 'feature/login', commit: w.commit, evidence: 'gate',
    openDecisions: 'none', knownTraps: 'none',
  }));
  assert.match(okAs(homeB, repoB, 'handoff', 'save', '--file', handoff), /Saved complete handoff/);
});

test('brief build takes a dependency branch from its newest handoff when the task has none', () => {
  const w = world(ROOT);
  const dir = tmpContext();
  g(w.repo, 'checkout', '-q', 'main');
  writeJson(dir, 'plan/tasks/t0.json', makeTask({ id: 't0', state: 'done', branch: null, commit: null }));
  writeJson(dir, 'plan/tasks/t1.json', makeTask({ state: 'ready', dependsOn: ['t0'] }));
  const hf = (date, branch) => `---\ntask: t0\nteam: web\nauthor: Asha\nstatus: complete\nbranch: ${branch}\n`
    + `commit: ${w.commit}\nevidence: gate\ndate: ${date}\n---\n\n## Summary (3W1H1I)\n`;
  write(dir, 'teams/web/handoffs/2026-12-01T100000Z-t0.md', hf('2026-12-01T10:00:00.000Z', 'task/old'));
  write(dir, 'teams/web/handoffs/2026-12-02T100000Z-t0.md', hf('2026-12-02T10:00:00.000Z', 'feature/login'));
  const brief = ok(w.repo, 'brief', 'build', 't1', '--context', dir, '--base', 'main', '--base-commit', g(w.repo, 'rev-parse', 'HEAD'));
  assert.match(brief, /t0: branch feature\/login, commit [0-9a-f]{40}/);
  assert.match(brief, /branch and commit from handoff teams\/web\/handoffs\/2026-12-02T100000Z-t0\.md/);
  assert.doesNotMatch(brief, /task\/old/);
});
