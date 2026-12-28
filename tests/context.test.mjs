import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, chmodSync, readdirSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { defaultConfig } from '../scripts/lib/config.mjs';
import { SleekError } from '../scripts/lib/errors.mjs';
import { isPushed, headCommit, currentBranch } from '../scripts/lib/git.mjs';
import {
  contextHome, contextDirFor, initContext, saveContext, readContextFile, listContextFiles,
} from '../scripts/lib/context.mjs';

const CLI = fileURLToPath(new URL('../scripts/cli.mjs', import.meta.url));
const LIB = fileURLToPath(new URL('../scripts/lib/', import.meta.url));

// Keep git and sleekADD away from the real home folder and the real git config.
const ROOT = mkdtempSync(join(tmpdir(), 'sleekadd-ctx-'));
const GITCONFIG = join(ROOT, 'gitconfig');
writeFileSync(GITCONFIG, '[init]\n\tdefaultBranch = main\n[advice]\n\tdetachedHead = false\n');
Object.assign(process.env, {
  HOME: ROOT,
  GIT_CONFIG_GLOBAL: GITCONFIG,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.invalid',
  GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.invalid',
  SLEEKADD_HOME: join(ROOT, 'unused-home'),
});

const ZERO = '0'.repeat(40);

function g(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function gCode(cwd, ...args) {
  return spawnSync('git', args, { cwd, encoding: 'utf8' }).status;
}

const config = (teams = [{ id: 'web', name: 'Web' }]) =>
  defaultConfig({ project: { name: 'Sample' }, teams, commands: { test: 'npm test' } });

/** A bare remote with a main branch, two working clones and two sleekADD home folders. */
function world() {
  const t = mkdtempSync(join(ROOT, 'w-'));
  const bare = join(t, 'remote.git');
  g(t, 'init', '-q', '--bare', bare);
  // The update hook logs every ref change and refuses any push that is not a fast-forward.
  const log = join(t, 'push.log');
  writeFileSync(log, '');
  const hook = join(bare, 'hooks', 'update');
  writeFileSync(hook, [
    '#!/bin/sh',
    `z=${ZERO}`,
    `log='${log}'`,
    'if [ "$3" = "$z" ]; then echo "DELETE $1" >> "$log"; exit 1; fi',
    'if [ "$2" != "$z" ] && ! git merge-base --is-ancestor "$2" "$3"; then echo "FORCE $1" >> "$log"; exit 1; fi',
    'echo "OK $1 $2 $3" >> "$log"',
    'exit 0',
    '',
  ].join('\n'));
  chmodSync(hook, 0o755);
  const u1 = join(t, 'user1');
  g(t, 'clone', '-q', bare, u1);
  writeFileSync(join(u1, 'README.md'), '# Product\n');
  g(u1, 'add', '.');
  g(u1, 'commit', '-q', '-m', 'first');
  g(u1, 'push', '-q', 'origin', 'main');
  const u2 = join(t, 'user2');
  g(t, 'clone', '-q', bare, u2);
  return { t, bare, log, u1, u2, h1: join(t, 'home1'), h2: join(t, 'home2') };
}

function asHome(home, fn) {
  const before = process.env.SLEEKADD_HOME;
  process.env.SLEEKADD_HOME = home;
  try { return fn(); } finally { process.env.SLEEKADD_HOME = before; }
}

function remoteFile(w, path, branch = 'sleekadd/context') {
  return g(w.bare, 'show', `${branch}:${path}`);
}

function assertNoForcePush(w) {
  const lines = readFileSync(w.log, 'utf8').split('\n').filter(Boolean);
  assert.ok(lines.length > 0, 'the hook saw pushes');
  for (const l of lines) assert.match(l, /^OK /, `push log line: ${l}`);
}

/** A regenerate function that, on its first call, lets another author push first (a real race). */
function raceOnce(other) {
  let done = false;
  return (dir) => {
    if (!done) { done = true; other(); }
    return [];
  };
}

test('contextHome uses SLEEKADD_HOME and contextDirFor is stable per remote and branch', () => {
  const w = world();
  asHome(w.h1, () => {
    assert.equal(contextHome(), w.h1);
    const a = contextDirFor(config(), w.u1);
    assert.equal(a, contextDirFor(config(), w.u2), 'same remote, same folder');
    assert.ok(a.startsWith(join(w.h1, 'contexts')));
    const other = defaultConfig({ ...config(), context: { branch: 'team/ctx' } });
    assert.notEqual(a, contextDirFor(other, w.u1));
  });
});

test('init creates an orphan branch with no shared history with main', () => {
  const w = world();
  const r = asHome(w.h1, () => initContext(config([{ id: 'web', name: 'Web' }, { id: 'ios', name: 'iOS' }]), w.u1));
  assert.equal(r.created, true);
  assert.ok(existsSync(join(r.dir, 'index.md')));
  const files = g(w.bare, 'ls-tree', '-r', '--name-only', 'sleekadd/context').split('\n');
  assert.deepEqual(files.sort(), ['index.md', 'teams/ios/status.md', 'teams/web/status.md']);
  assert.equal(gCode(w.bare, 'merge-base', 'main', 'sleekadd/context'), 1, 'no common commit with main');
  assert.equal(g(w.bare, 'rev-list', '--count', 'sleekadd/context'), '1');
  assert.match(remoteFile(w, 'index.md'), /Sample/);
  assertNoForcePush(w);
});

test('a second init changes nothing on the remote', () => {
  const w = world();
  asHome(w.h1, () => initContext(config(), w.u1));
  const refs = g(w.bare, 'for-each-ref');
  const again = asHome(w.h1, () => initContext(config(), w.u1));
  assert.equal(again.created, false);
  const fromOther = asHome(w.h2, () => initContext(config(), w.u2));
  assert.equal(fromOther.created, false);
  assert.ok(existsSync(join(fromOther.dir, 'index.md')), 'the second person gets a clone');
  assert.equal(g(fromOther.dir, 'rev-parse', '--abbrev-ref', 'HEAD'), 'sleekadd/context');
  assert.equal(g(w.bare, 'for-each-ref'), refs);
});

test("the user's branch and uncommitted files are untouched", () => {
  const w = world();
  g(w.u1, 'checkout', '-q', '-b', 'feature/login');
  writeFileSync(join(w.u1, 'README.md'), '# Product\n\nwork in progress\n');
  writeFileSync(join(w.u1, 'draft.txt'), 'not added yet\n');
  const status = g(w.u1, 'status', '--porcelain');
  const head = g(w.u1, 'rev-parse', 'HEAD');
  asHome(w.h1, () => {
    initContext(config(), w.u1);
    saveContext(config(), w.u1, [{ path: 'teams/web/notes.md', content: '# Notes\n' }], 'web: notes');
  });
  assert.equal(currentBranch(w.u1), 'feature/login');
  assert.equal(g(w.u1, 'rev-parse', 'HEAD'), head);
  assert.equal(g(w.u1, 'status', '--porcelain'), status);
  assert.equal(readFileSync(join(w.u1, 'README.md'), 'utf8'), '# Product\n\nwork in progress\n');
  assert.equal(readFileSync(join(w.u1, 'draft.txt'), 'utf8'), 'not added yet\n');
  assert.equal(g(w.u1, 'branch', '--list', 'sleekadd/context'), '');
  assert.equal(g(w.u1, 'stash', 'list'), '');
});

test('two clones saving different team folders both succeed, even in a race', () => {
  const w = world();
  const cfg = config([{ id: 'web', name: 'Web' }, { id: 'ios', name: 'iOS' }]);
  asHome(w.h1, () => initContext(cfg, w.u1));
  asHome(w.h2, () => initContext(cfg, w.u2));
  const webSave = () => asHome(w.h1, () =>
    saveContext(cfg, w.u1, [{ path: 'teams/web/notes.md', content: '# Web notes\n' }], 'web: notes', { team: 'web' }));
  const r = asHome(w.h2, () => saveContext(cfg, w.u2, [{ path: 'teams/ios/notes.md', content: '# iOS notes\n' }],
    'ios: notes', { team: 'ios', regenerate: raceOnce(webSave) }));
  assert.equal(r.tries, 2, 'the first push was rejected and retried');
  assert.equal(remoteFile(w, 'teams/web/notes.md'), '# Web notes');
  assert.equal(remoteFile(w, 'teams/ios/notes.md'), '# iOS notes');
  assert.equal(r.commit, g(w.bare, 'rev-parse', 'sleekadd/context'));
  assertNoForcePush(w);
});

test('the same line changed by both stops with a conflict and loses nothing', () => {
  const w = world();
  const cfg = config();
  asHome(w.h1, () => {
    initContext(cfg, w.u1);
    saveContext(cfg, w.u1, [{ path: 'teams/web/notes.md', content: 'line: one\n' }], 'web: first');
  });
  const dir2 = asHome(w.h2, () => initContext(cfg, w.u2)).dir;
  const firstWins = () => asHome(w.h1, () =>
    saveContext(cfg, w.u1, [{ path: 'teams/web/notes.md', content: 'line: two-a\n' }], 'web: from a'));
  assert.throws(
    () => asHome(w.h2, () => saveContext(cfg, w.u2, [{ path: 'teams/web/notes.md', content: 'line: two-b\n' }],
      'web: from b', { regenerate: raceOnce(firstWins) })),
    (e) => e instanceof SleekError && /conflict in teams\/web\/notes\.md/.test(e.message)
      && /nothing was lost/.test(e.message) && /ask the other author/.test(e.message),
  );
  // The second author's commit still exists locally, and no rebase is left half done.
  assert.equal(g(dir2, 'log', '-1', '--format=%s'), 'web: from b');
  assert.equal(readFileSync(join(dir2, 'teams/web/notes.md'), 'utf8'), 'line: two-b\n');
  assert.equal(g(dir2, 'status', '--porcelain'), '');
  assert.ok(!existsSync(join(dir2, '.git', 'rebase-merge')) && !existsSync(join(dir2, '.git', 'rebase-apply')));
  // The remote keeps the first author's version.
  assert.equal(remoteFile(w, 'teams/web/notes.md'), 'line: two-a');
  assertNoForcePush(w);
});

test('a conflict only in a generated file is solved by making it again', () => {
  const w = world();
  const cfg = config([{ id: 'web', name: 'Web' }, { id: 'ios', name: 'iOS' }]);
  const regenerate = (dir) => [{
    path: 'index.md',
    content: ['# Index', '', ...listContextFiles(dir, 'teams/').filter((p) => !p.endsWith('/status.md')).map((p) => `- ${p}`), ''].join('\n'),
  }];
  asHome(w.h1, () => initContext(cfg, w.u1));
  asHome(w.h2, () => initContext(cfg, w.u2));
  const webSave = () => asHome(w.h1, () =>
    saveContext(cfg, w.u1, [{ path: 'teams/web/a.md', content: 'web\n' }], 'web: a', { regenerate }));
  let first = true;
  const racing = (dir) => {
    if (first) { first = false; webSave(); }
    return regenerate(dir);
  };
  const r = asHome(w.h2, () => saveContext(cfg, w.u2, [{ path: 'teams/ios/a.md', content: 'ios\n' }], 'ios: a', { regenerate: racing }));
  assert.equal(r.tries, 2);
  assert.equal(remoteFile(w, 'index.md'), '# Index\n\n- teams/ios/a.md\n- teams/web/a.md');
  assert.equal(remoteFile(w, 'teams/web/a.md'), 'web');
  assert.equal(remoteFile(w, 'teams/ios/a.md'), 'ios');
  assertNoForcePush(w);
});

test('generated files are checked like any other file', () => {
  const w = world();
  asHome(w.h1, () => initContext(config(), w.u1));
  const before = g(w.bare, 'for-each-ref');
  assert.throws(() => asHome(w.h1, () => saveContext(config(), w.u1, [{ path: 'teams/web/x.md', content: 'x\n' }], 'x',
    { regenerate: () => [{ path: 'BOARD.png', content: 'x' }] })), /BOARD\.png/);
  assert.equal(g(w.bare, 'for-each-ref'), before);
});

test('saveContext refuses unsafe files before any git step', () => {
  const w = world();
  asHome(w.h1, () => initContext(config(), w.u1));
  const before = g(w.bare, 'for-each-ref');
  const key = 'AKIA' + 'IOSFODNN7EXAMPLE';
  for (const files of [
    [{ path: 'teams/web/a.md', content: `key ${key}` }],
    [{ path: 'teams/web/shot.png', content: 'x' }],
    [{ path: '../outside.md', content: 'x' }],
  ]) {
    assert.throws(() => asHome(w.h1, () => saveContext(config(), w.u1, files, 'bad')), SleekError);
  }
  assert.throws(() => asHome(w.h1, () => saveContext(config(), w.u1, [{ path: 'a.md', content: 'x' }], `token ${key}`)), /message/);
  assert.equal(g(w.bare, 'for-each-ref'), before);
});

test('a team cannot save into another team folder', () => {
  const w = world();
  const cfg = config([{ id: 'web', name: 'Web' }, { id: 'ios', name: 'iOS' }]);
  asHome(w.h1, () => initContext(cfg, w.u1));
  assert.throws(() => asHome(w.h1, () =>
    saveContext(cfg, w.u1, [{ path: 'teams/ios/notes.md', content: 'x' }], 'x', { team: 'web' })), /teams\/ios/);
});

test('saving with no change pushes nothing new', () => {
  const w = world();
  asHome(w.h1, () => initContext(config(), w.u1));
  const files = [{ path: 'teams/web/notes.md', content: '# Notes\n' }];
  const a = asHome(w.h1, () => saveContext(config(), w.u1, files, 'notes'));
  const b = asHome(w.h1, () => saveContext(config(), w.u1, files, 'notes again'));
  assert.equal(b.commit, a.commit);
  assert.equal(b.changed, false);
});

test('read and list context files', () => {
  const w = world();
  const dir = asHome(w.h1, () => {
    initContext(config(), w.u1);
    saveContext(config(), w.u1, [{ path: 'plan/tasks/t1.json', content: '{"id":"t1"}\n' }], 'plan');
    return contextDirFor(config(), w.u1);
  });
  assert.equal(readContextFile(dir, 'plan/tasks/t1.json'), '{"id":"t1"}\n');
  assert.equal(readContextFile(dir, 'plan/tasks/none.json'), null);
  assert.throws(() => readContextFile(dir, '../x.md'), SleekError);
  assert.deepEqual(listContextFiles(dir, 'plan/'), ['plan/tasks/t1.json']);
  assert.deepEqual(listContextFiles(dir), ['index.md', 'plan/tasks/t1.json', 'teams/web/status.md']);
});

/** Another clone pushes symlinks that point outside to the context branch. */
function pushSymlinks(w, links) {
  const evil = join(w.t, 'evil');
  g(w.t, 'clone', '-q', '--branch', 'sleekadd/context', w.bare, evil);
  for (const [path, to] of links) {
    mkdirSync(join(evil, path, '..'), { recursive: true });
    symlinkSync(to, join(evil, path));
  }
  g(evil, 'add', '-A');
  g(evil, 'commit', '-q', '-m', 'links');
  g(evil, 'push', '-q', 'origin', 'sleekadd/context');
}

test('a save and a read through a symlink on the context branch are refused', () => {
  const w = world();
  const outside = mkdtempSync(join(ROOT, 'outside-'));
  writeFileSync(join(outside, 'secret.md'), 'outside data\n');
  const dir = asHome(w.h1, () => initContext(config(), w.u1)).dir;
  pushSymlinks(w, [['shared', outside], ['teams/web/leak.md', join(outside, 'secret.md')]]);
  const before = g(w.bare, 'rev-parse', 'sleekadd/context');
  for (const path of ['shared/x.md', 'teams/web/leak.md']) {
    assert.throws(
      () => asHome(w.h1, () => saveContext(config(), w.u1, [{ path, content: 'mine\n' }], 'try')),
      (e) => e instanceof SleekError && /symlink/i.test(e.message),
      path,
    );
  }
  assert.deepEqual(readdirSync(outside), ['secret.md'], 'nothing new outside');
  assert.equal(readFileSync(join(outside, 'secret.md'), 'utf8'), 'outside data\n', 'outside file untouched');
  assert.equal(g(w.bare, 'rev-parse', 'sleekadd/context'), before, 'nothing pushed');
  // The local clone now holds the links. Reads through them are refused too.
  assert.ok(existsSync(join(dir, 'shared')));
  assert.throws(() => readContextFile(dir, 'shared/secret.md'), /symlink/i);
  assert.throws(() => readContextFile(dir, 'teams/web/leak.md'), /symlink/i);
  assert.equal(readContextFile(dir, 'index.md').startsWith('# Sample'), true, 'plain files still read');
  // A save to other paths still works.
  const r = asHome(w.h1, () => saveContext(config(), w.u1, [{ path: 'teams/web/ok.md', content: 'ok\n' }], 'ok'));
  assert.equal(remoteFile(w, 'teams/web/ok.md'), 'ok');
  assert.ok(r.changed);
  assertNoForcePush(w);
});

test('a symlinked folder in the local clone is refused even when git does not track it', () => {
  const w = world();
  const outside = mkdtempSync(join(ROOT, 'outside-'));
  const dir = asHome(w.h1, () => initContext(config(), w.u1)).dir;
  symlinkSync(outside, join(dir, 'teams', 'web', 'more'));
  writeFileSync(join(outside, 'a.md'), 'outside\n');
  assert.throws(() => readContextFile(dir, 'teams/web/more/a.md'), /symlink/i);
  assert.deepEqual(readdirSync(outside), ['a.md']);
});

test('saveContext refuses a very long commit message', () => {
  const w = world();
  asHome(w.h1, () => initContext(config(), w.u1));
  const before = g(w.bare, 'for-each-ref');
  assert.throws(() => asHome(w.h1, () =>
    saveContext(config(), w.u1, [{ path: 'teams/web/a.md', content: 'a\n' }], 'm'.repeat(2001))), /2,?000/);
  assert.equal(g(w.bare, 'for-each-ref'), before);
  asHome(w.h1, () => saveContext(config(), w.u1, [{ path: 'teams/web/a.md', content: 'a\n' }], 'm'.repeat(2000)));
});

test('isPushed and headCommit', () => {
  const w = world();
  const pushed = headCommit(w.u1);
  assert.equal(isPushed(w.u1, pushed, 'origin'), true);
  writeFileSync(join(w.u1, 'b.txt'), 'b\n');
  g(w.u1, 'add', '.');
  g(w.u1, 'commit', '-q', '-m', 'local');
  assert.equal(isPushed(w.u1, headCommit(w.u1), 'origin'), false);
});

test('no source file uses a force push', () => {
  for (const f of readdirSync(LIB)) {
    const src = readFileSync(join(LIB, f), 'utf8');
    assert.ok(!/--force|force-with-lease|['"]-f['"]/.test(src), `${f} must not force-push`);
  }
});

function cli(args, env) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', env: { ...process.env, ...env } });
}

test('CLI context init, path and save', () => {
  const w = world();
  mkdirSync(join(w.u1, '.sleekadd'));
  writeFileSync(join(w.u1, '.sleekadd', 'config.json'), JSON.stringify({
    version: 1, project: { name: 'Sample' }, teams: [{ id: 'web', name: 'Web' }, { id: 'ios', name: 'iOS' }], commands: { test: 'npm test' },
  }));
  const env = { SLEEKADD_HOME: w.h1 };
  let r = cli(['context', 'init', '--repo', w.u1], env);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /created/);
  r = cli(['context', 'path', '--repo', w.u1], env);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), asHome(w.h1, () => contextDirFor(config(), w.u1)));
  const from = mkdtempSync(join(ROOT, 'from-'));
  mkdirSync(join(from, 'teams', 'web'), { recursive: true });
  writeFileSync(join(from, 'teams', 'web', 'notes.md'), '# CLI notes\n');
  r = cli(['context', 'save', '--repo', w.u1, '--team', 'web', '--message', 'web: cli', '--from', from, 'teams/web/notes.md'], env);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Saved/);
  assert.equal(remoteFile(w, 'teams/web/notes.md'), '# CLI notes');
  mkdirSync(join(from, 'teams', 'ios'), { recursive: true });
  writeFileSync(join(from, 'teams', 'ios', 'x.md'), 'x\n');
  r = cli(['context', 'save', '--repo', w.u1, '--team', 'web', '--message', 'x', '--from', from, 'teams/ios/x.md'], env);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /teams\/ios/);
  r = cli(['context', 'save', '--repo', w.u1, '--team', 'web', '--message', 'x', '--from', from, '../x.md'], env);
  assert.equal(r.status, 1);
  r = cli(['context', 'save', '--repo', w.u1, '--team', 'web', '--from', from, 'teams/web/notes.md'], env);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /--message/);
  assertNoForcePush(w);
});

test('CLI help lists the context commands after config check', () => {
  const r = cli(['help'], {});
  const out = r.stdout;
  assert.ok(out.indexOf('config check') < out.indexOf('context init'));
  assert.match(out, /context save/);
  assert.match(out, /context path/);
});
