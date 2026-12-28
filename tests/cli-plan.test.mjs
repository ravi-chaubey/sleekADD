import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { COMMANDS } from '../scripts/lib/commands.mjs';
import { tmpContext, writeJson, writeText, makeTask } from './helpers.mjs';

const CLI = fileURLToPath(new URL('../scripts/cli.mjs', import.meta.url));
const emptyRepo = mkdtempSync(join(tmpdir(), 'sleekadd-repo-'));

function cli(...args) {
  return spawnSync(process.execPath, [CLI, ...args, '--repo', emptyRepo], { encoding: 'utf8' });
}
const task = (dir, id) => JSON.parse(readFileSync(join(dir, 'plan', 'tasks', `${id}.json`), 'utf8'));
const board = (dir) => readFileSync(join(dir, 'BOARD.md'), 'utf8');

test('plan, board and lesson commands are registered', () => {
  const names = Object.keys(COMMANDS);
  assert.equal(names[0], 'config check');
  for (const n of ['plan check', 'task set-state', 'task approve', 'qa record', 'board build', 'board html',
    'lesson add', 'lesson approve', 'release record', 'metrics']) {
    assert.ok(names.includes(n), n);
  }
});

test('without --context and without a config, the error names --context', () => {
  const r = cli('plan', 'check');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /--context/);
});

test('plan check passes on a valid plan and fails with the problems', () => {
  const dir = tmpContext();
  writeJson(dir, 'plan/tasks/t1.json', makeTask());
  let r = cli('plan', 'check', '--context', dir);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Plan is valid: 1 task/);
  writeJson(dir, 'plan/tasks/t2.json', makeTask({ id: 't2', dependsOn: ['ghost'] }));
  r = cli('plan', 'check', '--context', dir);
  assert.equal(r.status, 1);
  assert.match(r.stdout + r.stderr, /unknown dependency "ghost"/);
});

test('task set-state changes the task file and makes BOARD.md again', () => {
  const dir = tmpContext();
  writeJson(dir, 'plan/tasks/t1.json', makeTask());
  let r = cli('task', 'set-state', 't1', '--state', 'ready', '--by', 'Ben', '--context', dir);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /planned -> ready/);
  assert.equal(task(dir, 't1').state, 'ready');
  assert.match(board(dir), /\| t1 \| Login page \| ready \|/);
  r = cli('task', 'set-state', 't1', '--state', 'blocked', '--by', 'Ben', '--reason', 'Waiting for design', '--unblock-by', 'Mia', '--context', dir);
  assert.equal(r.status, 0, r.stderr);
  assert.match(board(dir), /Waiting for design/);
  r = cli('task', 'set-state', 't1', '--state', 'done', '--by', 'Ben', '--context', dir);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /blocked -> done/);
  r = cli('task', 'set-state', 'nope', '--state', 'ready', '--by', 'Ben', '--context', dir);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /No task "nope"/);
});

test('task approve and qa record work through the CLI', () => {
  const dir = tmpContext();
  writeJson(dir, 'plan/tasks/t1.json', makeTask({ state: 'verifying', risk: 'high' }));
  let r = cli('qa', 'record', 't1', '--case', 'q1', '--result', 'passed', '--by', 'Asha', '--commit', 'abc1234', '--context', dir);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(task(dir, 't1').qa[0].result, 'passed');
  assert.equal(task(dir, 't1').commit, 'abc1234');
  r = cli('task', 'set-state', 't1', '--state', 'done', '--by', 'Ben', '--context', dir);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /highRisk approval/);
  r = cli('task', 'approve', 't1', '--kind', 'highRisk', '--by', 'Ben', '--context', dir);
  assert.equal(r.status, 0, r.stderr);
  r = cli('qa', 'record', 't1', '--case', 'q1', '--result', 'passed', '--by', 'Asha', '--commit', 'def5678', '--context', dir);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(task(dir, 't1').state, 'building', 'a new commit sends the task back to building');
  r = cli('task', 'set-state', 't1', '--state', 'verifying', '--by', 'Asha', '--context', dir);
  assert.equal(r.status, 0, r.stderr);
  r = cli('task', 'set-state', 't1', '--state', 'done', '--by', 'Ben', '--context', dir);
  assert.equal(r.status, 1, 'done needs the merge confirmation');
  assert.match(r.stderr, /--merged-by/);
  assert.match(board(dir), /Waiting merge: t1/);
  r = cli('task', 'set-state', 't1', '--state', 'done', '--by', 'Ben', '--merged-by', 'Asha', '--context', dir);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(task(dir, 't1').state, 'done');
  assert.equal(task(dir, 't1').merge.by, 'Asha');
  assert.match(board(dir), /\| t1 \| Login page \| done \|.*\| Asha \|/);
  assert.match(board(dir), /\| t1 \| Login page \| done \|/);
});

test('qa record of an automated case without gate evidence is refused', () => {
  const dir = tmpContext();
  const t = makeTask({ state: 'verifying', commit: 'abc1234' });
  t.qa[0].type = 'automated';
  writeJson(dir, 'plan/tasks/t1.json', t);
  const r = cli('qa', 'record', 't1', '--case', 'q1', '--result', 'passed', '--by', 'gate', '--context', dir);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /gate evidence/);
});

test('lesson add and lesson approve work through the CLI', () => {
  const dir = tmpContext();
  let r = cli('lesson', 'add', '--context', dir, '--team', 'web', '--title', 'Use UTC', '--rule', 'Store times in UTC.', '--by', 'Asha', '--why', 'Time zones broke a test');
  assert.equal(r.status, 0, r.stderr);
  const [file] = readdirSync(join(dir, 'teams', 'web', 'lessons'));
  assert.match(board(dir), /Waiting for approval[\s\S]*Use UTC/);
  r = cli('lesson', 'approve', `teams/web/lessons/${file}`, '--by', 'Ben', '--context', dir);
  assert.equal(r.status, 0, r.stderr);
  assert.match(board(dir), /### Approved\n\n- Use UTC/);
  r = cli('lesson', 'add', '--context', dir, '--team', 'web', '--title', 'No rule', '--by', 'Asha');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /rule/);
});

test('release record, metrics, board build and board html work through the CLI', () => {
  const dir = tmpContext();
  writeText(dir, 'plan/goal.md', '# <b>Goal</b>\n');
  let r = cli('release', 'record', '--context', dir, '--id', 'r1', '--result', 'ok', '--by', 'Ben', '--version', '1.0.0');
  assert.equal(r.status, 0, r.stderr);
  assert.ok(existsSync(join(dir, 'releases', 'r1.json')));
  assert.ok(existsSync(join(dir, 'BOARD.md')));
  r = cli('metrics', '--context', dir);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Lead time \(task start to done\): not enough data yet/);
  assert.match(r.stdout, /Change failure rate: 0%/);
  r = cli('metrics', '--context', dir, '--json');
  assert.equal(JSON.parse(r.stdout).changeFailureRate.value, 0);
  r = cli('board', 'build', '--context', dir);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /BOARD\.md/);
  const out = join(tmpContext(), 'board.html');
  r = cli('board', 'html', '--context', dir, '--out', out);
  assert.equal(r.status, 0, r.stderr);
  const html = readFileSync(out, 'utf8');
  assert.match(html, /&lt;b&gt;Goal&lt;\/b&gt;/);
  r = cli('board', 'html', '--context', dir);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /--out/);
});

test('qa record on a done task is refused; set-state reopens it with a reason', () => {
  const dir = tmpContext();
  const qa = [{ ...makeTask().qa[0], result: 'passed', ranBy: 'Asha', evidence: 'ok', commit: 'abc1234' }];
  writeJson(dir, 'plan/tasks/t1.json', makeTask({ state: 'done', commit: 'abc1234', qa }));
  let r = cli('qa', 'record', 't1', '--case', 'q1', '--result', 'failed', '--by', 'Asha', '--commit', 'def5678', '--context', dir);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /task is done; reopen it first/);
  assert.equal(task(dir, 't1').state, 'done');
  assert.equal(task(dir, 't1').commit, 'abc1234');
  r = cli('task', 'set-state', 't1', '--state', 'building', '--by', 'Ben', '--context', dir);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /reason/);
  r = cli('task', 'set-state', 't1', '--state', 'building', '--by', 'Ben', '--reason', 'New bug', '--context', dir);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(task(dir, 't1').state, 'building');
  r = cli('qa', 'record', 't1', '--case', 'q1', '--result', 'failed', '--by', 'Asha', '--commit', 'def5678', '--context', dir);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(task(dir, 't1').qa[0].result, 'failed');
});

test('qa record with a new commit on a verifying task sets it back to building', () => {
  const dir = tmpContext();
  const qa = [{ ...makeTask().qa[0], result: 'passed', ranBy: 'Asha', evidence: 'ok', commit: 'abc1234' }];
  writeJson(dir, 'plan/tasks/t1.json', makeTask({ state: 'verifying', commit: 'abc1234', qa }));
  const r = cli('qa', 'record', 't1', '--case', 'q1', '--result', 'failed', '--by', 'Asha', '--commit', 'def5678', '--context', dir);
  assert.equal(r.status, 0, r.stderr);
  const t = task(dir, 't1');
  assert.equal(t.state, 'building');
  assert.equal(t.history.at(-1).state, 'building');
  assert.match(r.stdout, /building/);
});

test('bad task data gives a clear error, not an unexpected error', () => {
  const dir = tmpContext();
  writeJson(dir, 'plan/tasks/t1.json', makeTask({ files: 'src/a.js', state: 'constructor' }));
  for (const args of [
    ['task', 'set-state', 't1', '--state', 'ready', '--by', 'Ben'],
    ['qa', 'record', 't1', '--case', 'q1', '--result', 'failed', '--by', 'Asha', '--commit', 'abc1234'],
    ['task', 'approve', 't1', '--kind', 'design', '--by', 'Ben'],
  ]) {
    const r = cli(...args, '--context', dir);
    assert.equal(r.status, 1, args.join(' '));
    assert.doesNotMatch(r.stderr, /Unexpected error/);
    assert.match(r.stderr, /files must be a list/);
    assert.match(r.stderr, /unknown state "constructor"/);
  }
  for (const args of [['plan', 'check'], ['board', 'build']]) {
    const r = cli(...args, '--context', dir);
    assert.doesNotMatch(r.stderr, /Unexpected error/, args.join(' '));
  }
  writeText(dir, 'plan/tasks/t2.json', 'null\n');
  const r = cli('board', 'build', '--context', dir);
  assert.doesNotMatch(r.stderr, /Unexpected error/);
});
