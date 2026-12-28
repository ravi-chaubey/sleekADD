import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runGate, readEvidence } from '../scripts/lib/gate.mjs';

const CLI = fileURLToPath(new URL('../scripts/cli.mjs', import.meta.url));
const NODE = JSON.stringify(process.execPath);
const ok = `${NODE} -e "process.exit(0)"`;
const fail = `${NODE} -e "process.exit(1)"`;

function git(dir, ...args) {
  return execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();
}

function tempRepo(config) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'sleekadd-gate-')));
  git(dir, 'init', '-q');
  git(dir, 'config', 'user.name', 'Test');
  git(dir, 'config', 'user.email', 'test@example.invalid');
  git(dir, 'config', 'commit.gpgsign', 'false');
  if (config) {
    mkdirSync(join(dir, '.sleekadd'));
    writeFileSync(join(dir, '.sleekadd', 'config.json'), JSON.stringify(config));
  }
  writeFileSync(join(dir, 'a.txt'), 'a\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'init');
  return dir;
}

function cfg(commands) {
  return { commands };
}

test('all configured steps pass', async () => {
  const dir = tempRepo();
  const { evidence } = await runGate(cfg({ typecheck: ok, lint: ok, test: ok, build: ok }), dir);
  assert.equal(evidence.passed, true);
  assert.equal(evidence.version, 1);
  assert.equal(evidence.clean, true);
  assert.equal(evidence.commit, git(dir, 'rev-parse', 'HEAD'));
  assert.deepEqual(evidence.steps.map((s) => s.name), ['typecheck', 'lint', 'test', 'build']);
  for (const s of evidence.steps) {
    assert.equal(s.status, 'passed');
    assert.equal(s.exitCode, 0);
    assert.equal(typeof s.durationMs, 'number');
  }
  assert.ok(evidence.startedAt <= evidence.finishedAt);
});

test('the second step fails and later steps are not run', async () => {
  const dir = tempRepo();
  const { evidence } = await runGate(cfg({ typecheck: ok, lint: fail, test: ok, build: ok }), dir);
  assert.equal(evidence.passed, false);
  assert.deepEqual(evidence.steps.map((s) => s.status), ['passed', 'failed', 'not-run', 'not-run']);
  assert.equal(evidence.steps[1].exitCode, 1);
  assert.equal(evidence.steps[2].exitCode, null);
});

test('an unclean tree is recorded', async () => {
  const dir = tempRepo();
  writeFileSync(join(dir, 'b.txt'), 'new\n');
  const { evidence } = await runGate(cfg({ test: ok }), dir);
  assert.equal(evidence.clean, false);
});

test('a missing command is not configured, never passed', async () => {
  const dir = tempRepo();
  const { evidence } = await runGate(cfg({ test: ok, lint: '  ' }), dir);
  const by = Object.fromEntries(evidence.steps.map((s) => [s.name, s.status]));
  assert.deepEqual(by, { typecheck: 'not-configured', lint: 'not-configured', test: 'passed', build: 'not-configured' });
  assert.equal(evidence.passed, true);
});

test('without a test command the gate does not pass', async () => {
  const dir = tempRepo();
  const { evidence } = await runGate(cfg({ lint: ok }), dir);
  assert.equal(evidence.steps.find((s) => s.name === 'test').status, 'not-configured');
  assert.equal(evidence.passed, false);
});

test('a timeout is recorded as failed', async () => {
  const dir = tempRepo();
  const slow = `${NODE} -e "setTimeout(() => {}, 30000)"`;
  const t0 = Date.now();
  const { evidence } = await runGate(cfg({ test: slow, build: ok }), dir, { timeoutMs: 300 });
  assert.ok(Date.now() - t0 < 10000, 'gate returned soon after the timeout');
  const t = evidence.steps.find((s) => s.name === 'test');
  assert.equal(t.status, 'failed');
  assert.equal(t.timedOut, true);
  assert.equal(evidence.steps.find((s) => s.name === 'build').status, 'not-run');
  assert.equal(evidence.passed, false);
});

test('output tail is kept short and masked', async () => {
  const dir = tempRepo();
  const noisy = `${NODE} -e "console.log('x'.repeat(5000)); console.error('mail dev@example.com'); process.exit(2)"`;
  const { evidence } = await runGate(cfg({ test: noisy }), dir);
  const t = evidence.steps.find((s) => s.name === 'test');
  assert.equal(t.status, 'failed');
  assert.equal(t.exitCode, 2);
  assert.ok(t.outputTail.length <= 2000);
  assert.ok(!t.outputTail.includes('dev@example.com'));
  assert.match(t.outputTail, /\[masked\]/);
});

test('evidence is written in the git common dir and readEvidence reads it', async () => {
  const dir = tempRepo();
  const { evidence, file } = await runGate(cfg({ test: ok }), dir);
  const expected = join(dir, '.git', 'sleekadd', 'evidence', `${evidence.commit}.json`);
  assert.equal(file, expected);
  assert.ok(existsSync(expected));
  assert.deepEqual(JSON.parse(readFileSync(expected, 'utf8')), evidence);
  assert.deepEqual(readEvidence(dir, evidence.commit), evidence);
  assert.equal(readEvidence(dir, '0'.repeat(40)), null);
  assert.equal(readEvidence(dir, '../../x'), null);
});

test('CLI gate run exits 0 when passed and 1 when failed', () => {
  const base = { version: 1, project: { name: 'S' }, teams: [{ id: 'web', name: 'Web' }] };
  const good = tempRepo({ ...base, commands: { test: ok } });
  let r = spawnSync(process.execPath, [CLI, 'gate', 'run', '--repo', good], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /test: passed/);
  assert.match(r.stdout, /Gate passed/);

  const bad = tempRepo({ ...base, commands: { test: fail } });
  r = spawnSync(process.execPath, [CLI, 'gate', 'run', '--repo', bad, '--json'], { encoding: 'utf8' });
  assert.equal(r.status, 1);
  const json = JSON.parse(r.stdout);
  assert.equal(json.evidence.passed, false);
  assert.ok(json.file.endsWith('.json'));
});

function alive(pid) {
  try { process.kill(pid, 0); return true; } catch { return false; }
}

async function waitGone(pid, ms = 3000) {
  const end = Date.now() + ms;
  while (alive(pid) && Date.now() < end) await new Promise((r) => setTimeout(r, 50));
  return !alive(pid);
}

test('untracked files make the tree unclean even when git hides them', async () => {
  const dir = tempRepo();
  git(dir, 'config', 'status.showUntrackedFiles', 'no');
  writeFileSync(join(dir, 'new.txt'), 'new\n');
  const { evidence } = await runGate(cfg({ test: ok }), dir);
  assert.equal(evidence.cleanBefore, false);
  assert.equal(evidence.clean, false);
});

test('a step that changes files makes the tree unclean after the steps', async () => {
  const dir = tempRepo();
  const touch = `${NODE} -e "require('fs').writeFileSync('a.txt', 'changed\\n')"`;
  const { evidence } = await runGate(cfg({ lint: touch, test: ok }), dir);
  assert.equal(evidence.cleanBefore, true);
  assert.equal(evidence.cleanAfter, false);
  assert.equal(evidence.clean, false);
});

test('a clean run records clean before and after', async () => {
  const dir = tempRepo();
  const { evidence } = await runGate(cfg({ test: ok }), dir);
  assert.equal(evidence.cleanBefore, true);
  assert.equal(evidence.cleanAfter, true);
  assert.equal(evidence.clean, true);
});

test('a background grandchild that holds the pipe does not turn exit 0 into a timeout', { skip: process.platform === 'win32' }, async () => {
  const dir = tempRepo();
  const pidFile = join(realpathSync(mkdtempSync(join(tmpdir(), 'sleekadd-pid-'))), 'pid');
  const t0 = Date.now();
  const { evidence } = await runGate(cfg({ test: `sleep 30 & echo $! > ${JSON.stringify(pidFile)}; exit 0` }), dir, { timeoutMs: 5000 });
  const t = evidence.steps.find((s) => s.name === 'test');
  assert.ok(Date.now() - t0 < 4000, 'step finished soon after the shell exited');
  assert.equal(t.status, 'passed');
  assert.equal(t.exitCode, 0);
  assert.equal(t.timedOut, undefined);
  assert.ok(await waitGone(Number(readFileSync(pidFile, 'utf8'))), 'grandchild was stopped');
});

test('a grandchild process is killed on timeout', { skip: process.platform === 'win32' }, async () => {
  const dir = tempRepo();
  const pidFile = join(realpathSync(mkdtempSync(join(tmpdir(), 'sleekadd-pid-'))), 'pid');
  const { evidence } = await runGate(cfg({ test: `sleep 30 & echo $! > ${JSON.stringify(pidFile)}; wait` }), dir, { timeoutMs: 500 });
  const t = evidence.steps.find((s) => s.name === 'test');
  assert.equal(t.status, 'failed');
  assert.equal(t.timedOut, true);
  assert.ok(await waitGone(Number(readFileSync(pidFile, 'utf8'))), 'grandchild was killed');
});

test('evidence from a linked worktree goes to the main git common dir', async () => {
  const dir = tempRepo();
  const wt = join(realpathSync(mkdtempSync(join(tmpdir(), 'sleekadd-wt-'))), 'wt');
  git(dir, 'worktree', 'add', '-q', wt);
  const { evidence, file } = await runGate(cfg({ test: ok }), wt);
  assert.equal(file, join(dir, '.git', 'sleekadd', 'evidence', `${evidence.commit}.json`));
  assert.deepEqual(readEvidence(wt, evidence.commit), evidence);
  assert.deepEqual(readEvidence(dir, evidence.commit), evidence);
});

test('the shared evidence copy drops local folder names', async () => {
  const { evidenceCopy } = await import('../scripts/lib/gate.mjs');
  const ev = { commit: 'a'.repeat(40), passed: true, steps: [{ name: 'test', outputTail: 'at /home/asha/app/src/x.js:3\nat /work/app/y.js' }] };
  const copy = evidenceCopy(ev, { repoRoot: '/work/app', home: '/home/asha' });
  assert.doesNotMatch(copy.content, /\/home\/asha|\/work\/app/);
  assert.match(copy.content, /<home>|<repo>/);
  assert.match(copy.content, /"shared": true/);
});
