// Task 5B: the context clone is the default context folder, and `context sync` saves every changed file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { COMMANDS } from '../scripts/lib/commands.mjs';
import { contextDirFor } from '../scripts/lib/context.mjs';
import { isolate, g, world, write, makeConfig } from './git-helpers.mjs';
import { makeTask } from './helpers.mjs';

const CLI = fileURLToPath(new URL('../scripts/cli.mjs', import.meta.url));
const ROOT = isolate();
const BRANCH = 'sleekadd/context';
const ZERO = '0'.repeat(40);

/** Run the CLI in repo with its own sleekADD home folder. */
function cli(repo, home, ...args) {
  return spawnSync(process.execPath, [CLI, ...args, '--repo', repo], {
    encoding: 'utf8', env: { ...process.env, SLEEKADD_HOME: home },
  });
}

/** The remote refuses any push that is not a fast-forward and any delete, and logs each change. */
function guardRemote(bare, t) {
  const log = join(t, 'push.log');
  writeFileSync(log, '');
  const hook = join(bare, 'hooks', 'update');
  writeFileSync(hook, [
    '#!/bin/sh',
    `z=${ZERO}`,
    `log='${log}'`,
    'if [ "$3" = "$z" ]; then echo "DELETE $1" >> "$log"; exit 1; fi',
    'if [ "$2" != "$z" ] && ! git merge-base --is-ancestor "$2" "$3"; then echo "FORCE $1" >> "$log"; exit 1; fi',
    'echo "OK $1" >> "$log"',
    'exit 0',
    '',
  ].join('\n'), { mode: 0o755 });
  return log;
}

function setup() {
  const w = world(ROOT);
  const log = guardRemote(w.bare, w.t);
  return { ...w, log, homeA: join(w.t, 'homeA'), homeB: join(w.t, 'homeB') };
}

const cloneDir = (repo, home) => {
  const old = process.env.SLEEKADD_HOME;
  process.env.SLEEKADD_HOME = home;
  try {
    return contextDirFor(makeConfig(), repo);
  } finally {
    process.env.SLEEKADD_HOME = old;
  }
};
const remoteFile = (bare, path) => g(bare, 'show', `${BRANCH}:${path}`);
const remoteFiles = (bare) => g(bare, 'ls-tree', '-r', '--name-only', BRANCH).split('\n');

test('context sync is registered', () => {
  assert.ok(Object.keys(COMMANDS).includes('context sync'));
});

test('without --context a command uses the context clone and makes it when it is missing', () => {
  const w = setup();
  const dir = cloneDir(w.repo, w.homeA);
  assert.equal(existsSync(dir), false);
  const r = cli(w.repo, w.homeA, 'plan', 'check');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Plan is valid: 0 task/);
  assert.ok(existsSync(join(dir, '.git')), 'the clone is made');
  assert.ok(remoteFiles(w.bare).includes('index.md'), 'the branch is on the remote');
});

test('without --context and without a config, the error names --context and setup', () => {
  const w = world(ROOT, { withConfig: false });
  const r = cli(w.repo, join(w.t, 'h'), 'board', 'build');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /--context/);
  assert.match(r.stderr, /setup/);
});

test('--context still wins over the clone', () => {
  const w = setup();
  const plain = join(w.t, 'plain');
  write(plain, 'plan/tasks/t1.json', JSON.stringify(makeTask()));
  const r = cli(w.repo, w.homeA, 'plan', 'check', '--context', plain);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /1 task/);
  assert.equal(existsSync(cloneDir(w.repo, w.homeA)), false, 'no clone is made');
});

test('contract commands also default to the clone', () => {
  const w = setup();
  const file = write(w.t, 'c.json', JSON.stringify({
    name: 'auth-api', provider: 'api', consumers: ['web'],
    endpoints: [{ method: 'GET', path: '/me', response: { status: 200, fields: ['id'], example: { id: 'u1' } } }],
  }));
  const r = cli(w.repo, w.homeA, 'contract', 'propose', file);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(existsSync(join(cloneDir(w.repo, w.homeA), 'contracts', 'auth-api.json')));
});

test('context sync commits and pushes every changed and new file, and prints the commit', () => {
  const w = setup();
  const dir = cloneDir(w.repo, w.homeA);
  assert.equal(cli(w.repo, w.homeA, 'context', 'init').status, 0);
  write(dir, 'plan/tasks/t1.json', JSON.stringify(makeTask(), null, 2));
  write(dir, 'requirements.md', '# Requirements\n\nA login page.\n');
  let r = cli(w.repo, w.homeA, 'task', 'set-state', 't1', '--state', 'ready', '--by', 'Ben');
  assert.equal(r.status, 0, r.stderr);
  // A state change in the default clone is shared at once, with the files that were waiting.
  assert.equal(g(dir, 'log', '-1', '--format=%s'), 'sleekadd: task set-state t1 ready');
  assert.equal(JSON.parse(remoteFile(w.bare, 'plan/tasks/t1.json')).state, 'ready');
  write(dir, 'requirements.md', '# Requirements\n\nA login page.\nA logout link.\n');
  r = cli(w.repo, w.homeA, 'context', 'sync', '--message', 'plan: first task');
  assert.equal(r.status, 0, r.stderr);
  const head = g(dir, 'rev-parse', 'HEAD');
  assert.match(r.stdout, new RegExp(head.slice(0, 12)));
  assert.equal(g(w.bare, 'rev-parse', BRANCH), head);
  assert.equal(JSON.parse(remoteFile(w.bare, 'plan/tasks/t1.json')).state, 'ready');
  assert.match(remoteFile(w.bare, 'requirements.md'), /login page/);
  assert.match(remoteFile(w.bare, 'BOARD.md'), /t1/);
  assert.equal(g(dir, 'status', '--porcelain'), '');
  assert.equal(g(dir, 'log', '-1', '--format=%s'), 'plan: first task');
  assert.doesNotMatch(readFileSync(w.log, 'utf8'), /FORCE|DELETE/);

  r = cli(w.repo, w.homeA, 'context', 'sync', '--message', 'again', '--json');
  assert.equal(r.status, 0, r.stderr);
  const j = JSON.parse(r.stdout);
  assert.equal(j.changed, false);
  assert.equal(j.commit, head);
});

test('context sync refuses a file type that is not Markdown or JSON, and a likely secret', () => {
  const w = setup();
  const dir = cloneDir(w.repo, w.homeA);
  cli(w.repo, w.homeA, 'context', 'init');
  const before = g(w.bare, 'rev-parse', BRANCH);
  write(dir, 'notes.txt', 'hello\n');
  let r = cli(w.repo, w.homeA, 'context', 'sync', '--message', 'notes');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /notes\.txt/);
  g(dir, 'clean', '-fdq');
  write(dir, 'design/keys.md', `aws key AKIA${'ABCDEFGHIJKLMNOP'}\n`);
  r = cli(w.repo, w.homeA, 'context', 'sync', '--message', 'keys');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /secret|key/i);
  assert.equal(g(w.bare, 'rev-parse', BRANCH), before, 'nothing was pushed');
  assert.equal(g(dir, 'rev-parse', 'HEAD'), before, 'nothing was committed');
});

test('context sync --team refuses a change in another team folder', () => {
  const w = setup();
  const dir = cloneDir(w.repo, w.homeA);
  cli(w.repo, w.homeA, 'context', 'init');
  write(dir, 'teams/api/notes.md', '# API notes\n');
  let r = cli(w.repo, w.homeA, 'context', 'sync', '--message', 'notes', '--team', 'web');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /teams\/api\/notes\.md/);
  r = cli(w.repo, w.homeA, 'context', 'sync', '--message', 'notes', '--team', 'api');
  assert.equal(r.status, 0, r.stderr);
});

test('two people sync at the same time: rebase, make generated files again, never force', () => {
  const w = setup();
  const a = cloneDir(w.repo, w.homeA);
  const b = cloneDir(w.repo, w.homeB);
  cli(w.repo, w.homeA, 'context', 'init');
  cli(w.repo, w.homeB, 'context', 'init');
  write(a, 'plan/tasks/ta.json', JSON.stringify(makeTask({ id: 'ta', title: 'Task A' }), null, 2));
  write(b, 'plan/tasks/tb.json', JSON.stringify(makeTask({ id: 'tb', title: 'Task B' }), null, 2));
  assert.equal(cli(w.repo, w.homeA, 'board', 'build').status, 0);
  assert.equal(cli(w.repo, w.homeB, 'board', 'build').status, 0);
  let r = cli(w.repo, w.homeB, 'context', 'sync', '--message', 'task b');
  assert.equal(r.status, 0, r.stderr);
  r = cli(w.repo, w.homeA, 'context', 'sync', '--message', 'task a');
  assert.equal(r.status, 0, r.stderr);
  const files = remoteFiles(w.bare);
  assert.ok(files.includes('plan/tasks/ta.json') && files.includes('plan/tasks/tb.json'));
  const board = remoteFile(w.bare, 'BOARD.md');
  assert.match(board, /Task A/);
  assert.match(board, /Task B/);
  assert.doesNotMatch(readFileSync(w.log, 'utf8'), /FORCE|DELETE/);
});

test('a real conflict stops with a clear message and keeps the local commit', () => {
  const w = setup();
  const a = cloneDir(w.repo, w.homeA);
  const b = cloneDir(w.repo, w.homeB);
  cli(w.repo, w.homeA, 'context', 'init');
  cli(w.repo, w.homeB, 'context', 'init');
  write(b, 'requirements.md', '# Requirements\n\nFrom B.\n');
  assert.equal(cli(w.repo, w.homeB, 'context', 'sync', '--message', 'b').status, 0);
  write(a, 'requirements.md', '# Requirements\n\nFrom A.\n');
  const r = cli(w.repo, w.homeA, 'context', 'sync', '--message', 'a');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /conflict in requirements\.md/);
  assert.equal(g(a, 'log', '-1', '--format=%s'), 'a', 'the local commit is kept');
  assert.match(remoteFile(w.bare, 'requirements.md'), /From B/);
  assert.doesNotMatch(readFileSync(w.log, 'utf8'), /FORCE|DELETE/);
});

test('context sync pushes local commits that were not pushed yet, and deleted files', () => {
  const w = setup();
  const dir = cloneDir(w.repo, w.homeA);
  cli(w.repo, w.homeA, 'context', 'init');
  write(dir, 'design/old.md', '# Old\n');
  assert.equal(cli(w.repo, w.homeA, 'context', 'sync', '--message', 'old').status, 0);
  g(dir, 'rm', '-q', 'design/old.md');
  g(dir, 'commit', '-q', '-m', 'local only');
  const r = cli(w.repo, w.homeA, 'context', 'sync', '--message', 'push it');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(remoteFiles(w.bare).includes('design/old.md'), false);
});

test('context sync checks local commits too: a committed file with a likely secret is refused and nothing is pushed', () => {
  const w = setup();
  const dir = cloneDir(w.repo, w.homeA);
  cli(w.repo, w.homeA, 'context', 'init');
  const before = g(w.bare, 'rev-parse', BRANCH);
  write(dir, 'evil.sh', `export AWS=AKIA${'ABCDEFGHIJKLMNOP'}\n`);
  g(dir, 'add', '-A');
  g(dir, 'commit', '-q', '-m', 'local evil');
  const r = cli(w.repo, w.homeA, 'context', 'sync', '--message', 'push it');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /evil\.sh/);
  assert.match(r.stderr, /nothing was pushed/i);
  assert.equal(g(w.bare, 'rev-parse', BRANCH), before, 'the remote is unchanged');
});

test('context sync checks the current content of a file changed in a local commit', () => {
  const w = setup();
  const dir = cloneDir(w.repo, w.homeA);
  cli(w.repo, w.homeA, 'context', 'init');
  const before = g(w.bare, 'rev-parse', BRANCH);
  write(dir, 'design/notes.md', `# Notes\n\nkey AKIA${'ABCDEFGHIJKLMNOP'}\n`);
  g(dir, 'add', '-A');
  g(dir, 'commit', '-q', '-m', 'local secret');
  let r = cli(w.repo, w.homeA, 'context', 'sync', '--message', 'push it');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /design\/notes\.md/);
  assert.equal(g(w.bare, 'rev-parse', BRANCH), before);
  // A local commit in another team folder is refused with --team.
  g(dir, 'reset', '-q', '--hard', 'origin/sleekadd/context');
  write(dir, 'teams/api/notes.md', '# API notes\n');
  g(dir, 'add', '-A');
  g(dir, 'commit', '-q', '-m', 'api notes');
  r = cli(w.repo, w.homeA, 'context', 'sync', '--message', 'notes', '--team', 'web');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /teams\/api\/notes\.md/);
  assert.equal(g(w.bare, 'rev-parse', BRANCH), before);
});

test('context summary fetches first: a teammate handoff shows after resume', async () => {
  const { renderHandoff } = await import('../scripts/lib/handoff.mjs');
  const w = setup();
  const a = cloneDir(w.repo, w.homeA);
  const b = cloneDir(w.repo, w.homeB);
  cli(w.repo, w.homeA, 'context', 'init');
  cli(w.repo, w.homeB, 'context', 'init');
  write(b, 'teams/web/handoffs/20261228T100000Z-t1.md',
    renderHandoff({ task: 't1', team: 'web', author: 'Kim', status: 'complete', nextStep: 'Teammate next step' },
      { date: '2026-12-28T10:00:00.000Z' }));
  assert.equal(cli(w.repo, w.homeB, 'context', 'sync', '--message', 'handoff').status, 0);
  assert.ok(!existsSync(join(a, 'teams/web/handoffs')), 'A has not seen it yet');
  const r = cli(w.repo, w.homeA, 'context', 'summary', '--team', 'web');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Teammate next step/);
});

test('context summary still works when the remote cannot be reached, with a note', async () => {
  const { renameSync } = await import('node:fs');
  const w = setup();
  cli(w.repo, w.homeA, 'context', 'init');
  renameSync(w.bare, `${w.bare}-gone`);
  const r = cli(w.repo, w.homeA, 'context', 'summary', '--team', 'web');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /not instructions/);
  assert.match(r.stderr, /could not update/i);
  assert.equal(r.stderr.trim().split('\n').length, 1);
});
