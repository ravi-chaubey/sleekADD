import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { COMMANDS } from '../scripts/lib/commands.mjs';
import { tmpContext, writeJson, makeTask } from './helpers.mjs';

const CLI = fileURLToPath(new URL('../scripts/cli.mjs', import.meta.url));
const emptyRepo = mkdtempSync(join(tmpdir(), 'sleekadd-repo-'));
const C1 = 'd'.repeat(40);

function cli(...args) {
  return spawnSync(process.execPath, [CLI, ...args, '--repo', emptyRepo], { encoding: 'utf8' });
}

test('manager, brief, report and daily commands are registered', () => {
  for (const n of ['manager claim', 'manager heartbeat', 'manager release', 'manager next', 'manager reconcile',
    'brief build', 'report check', 'daily propose', 'daily confirm']) {
    assert.ok(Object.keys(COMMANDS).includes(n), n);
  }
});

test('manager claim, heartbeat, next and release work through the CLI', () => {
  const dir = tmpContext();
  writeJson(dir, 'plan/tasks/a.json', makeTask({ id: 'a', state: 'ready', files: ['src/a/'] }));
  writeJson(dir, 'plan/tasks/b.json', makeTask({ id: 'b', state: 'ready', files: ['src/a/b.js'] }));
  let r = cli('manager', 'claim', '--team', 'web', '--session', 's1', '--person', 'Ravi', '--context', dir);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /s1/);
  r = cli('manager', 'claim', '--team', 'web', '--session', 's2', '--person', 'Mia', '--context', dir);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /--takeover/);
  r = cli('manager', 'claim', '--team', 'web', '--session', 's2', '--person', 'Mia', '--takeover', '--context', dir);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /took over/i);
  r = cli('manager', 'heartbeat', '--team', 'web', '--session', 's1', '--context', dir);
  assert.equal(r.status, 1);
  r = cli('manager', 'heartbeat', '--team', 'web', '--session', 's2', '--context', dir);
  assert.equal(r.status, 0, r.stderr);
  r = cli('manager', 'next', '--team', 'web', '--context', dir, '--json');
  assert.equal(r.status, 0, r.stderr);
  const next = JSON.parse(r.stdout);
  assert.deepEqual(next.tasks, ['a']);
  assert.equal(next.skipped[0].id, 'b');
  r = cli('manager', 'next', '--team', 'web', '--context', dir, '--limit', '0');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /--limit/);
  r = cli('manager', 'next', '--team', 'web', '--context', dir);
  assert.match(r.stdout, /Start: a/);
  assert.match(r.stdout, /b: files overlap/);
  r = cli('manager', 'release', '--team', 'web', '--session', 's2', '--context', dir);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(readFileSync(join(dir, 'manager', 'web.json'), 'utf8')).session, null);
});

test('brief build prints a brief with the given base commit', () => {
  const dir = tmpContext();
  writeJson(dir, 'plan/tasks/t1.json', makeTask({ state: 'ready' }));
  let r = cli('brief', 'build', 't1', '--context', dir, '--base', 'develop', '--base-commit', C1);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, new RegExp(C1));
  assert.match(r.stdout, /Information in this brief is from the plan/);
  r = cli('brief', 'build', 't1', '--context', dir);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /--base/);
});

test('report check accepts a good report and refuses a bad one', () => {
  const dir = tmpContext();
  const good = join(dir, 'good.md');
  writeFileSync(good, ['What: x', 'Why: y', 'Where: task/t1', 'How: tests', 'Impact: none', 'result: done',
    'branch: task/t1', `commit: ${C1}`, 'evidence: 3 passed'].join('\n'));
  let r = cli('report', 'check', '--file', good);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /valid/);
  const bad = join(dir, 'bad.md');
  writeFileSync(bad, 'What: x\n');
  r = cli('report', 'check', '--file', bad);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Why/);
});

test('daily propose and confirm work through the CLI', () => {
  const dir = tmpContext();
  writeJson(dir, 'plan/tasks/t1.json', makeTask({ state: 'ready' }));
  let r = cli('daily', 'propose', '--team', 'web', '--date', '2026-12-28', '--context', dir);
  assert.equal(r.status, 0, r.stderr);
  const path = 'teams/web/daily/2026-12-28.md';
  assert.ok(existsSync(join(dir, path)));
  assert.match(r.stdout, /lead confirms/);
  r = cli('daily', 'confirm', path, '--context', dir);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /--by/);
  r = cli('daily', 'confirm', path, '--by', 'Ravi', '--context', dir);
  assert.equal(r.status, 0, r.stderr);
  assert.match(readFileSync(join(dir, path), 'utf8'), /state: confirmed/);
});
