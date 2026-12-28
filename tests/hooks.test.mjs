import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, mkdtempSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { initContext } from '../scripts/lib/context.mjs';
import { renderHandoff } from '../scripts/lib/handoff.mjs';
import { splitCommands } from '../scripts/hooks/pre-bash.mjs';
import { isolate, g, write, world, makeConfig } from './git-helpers.mjs';

const ROOT = isolate();
const PLUGIN = fileURLToPath(new URL('..', import.meta.url));
const HOOK = (name) => join(PLUGIN, 'scripts', 'hooks', `${name}.mjs`);
// Built at run time so that no test file holds a real-looking key.
const FAKE_KEY = 'AKIA' + 'Q'.repeat(4) + 'TESTKEY0000Z';

function runHook(name, event, env = {}) {
  const r = spawnSync(process.execPath, [HOOK(name)], {
    input: typeof event === 'string' ? event : JSON.stringify(event),
    encoding: 'utf8',
    env: { ...process.env, ...env },
    timeout: 30000,
  });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

const bash = (cwd, command) => ({ hook_event_name: 'PreToolUse', cwd, tool_name: 'Bash', tool_input: { command } });

// ---------- hooks.json ----------

test('hooks.json is valid and every command path exists', () => {
  const file = join(PLUGIN, 'hooks', 'hooks.json');
  const data = JSON.parse(readFileSync(file, 'utf8'));
  assert.deepEqual(Object.keys(data.hooks).sort(), ['PreToolUse', 'SessionStart', 'Stop']);
  assert.equal(data.hooks.PreToolUse[0].matcher, 'Bash');
  let count = 0;
  for (const groups of Object.values(data.hooks)) {
    for (const group of groups) {
      for (const h of group.hooks) {
        assert.equal(h.type, 'command');
        const m = /^node "\$\{CLAUDE_PLUGIN_ROOT\}\/([^"]+)"$/.exec(h.command);
        assert.ok(m, h.command);
        assert.ok(existsSync(join(PLUGIN, m[1])), m[1]);
        count++;
      }
    }
  }
  assert.equal(count, 3);
});

// ---------- session-start ----------

test('session-start exits 0 with no output when there is no config or no git repo', () => {
  const w = world(ROOT, { withConfig: false });
  let r = runHook('session-start', { hook_event_name: 'SessionStart', cwd: w.repo });
  assert.equal(r.code, 0);
  assert.equal(r.out, '');
  r = runHook('session-start', { cwd: mkdtempSync(join(ROOT, 'plain-')) });
  assert.equal(r.code, 0);
  assert.equal(r.out, '');
  r = runHook('session-start', 'not json');
  assert.equal(r.code, 0);
  assert.equal(r.out, '');
});

test('session-start prints the summary and exits 0 when the remote cannot be reached', () => {
  const cfg = makeConfig();
  const w = world(ROOT, { config: cfg });
  const { dir } = withHome(w.home, () => initContext(cfg, w.repo));
  write(dir, 'teams/api/handoffs/20261228T100000Z-t9.md',
    renderHandoff({ task: 't9', team: 'api', author: 'Kim', status: 'complete', nextStep: 'API team next step' },
      { date: '2026-12-28T10:00:00.000Z' }));
  write(dir, 'teams/web/handoffs/20261228T100000Z-t1.md',
    renderHandoff({ task: 't1', team: 'web', author: 'Asha', status: 'complete', nextStep: 'Web team next step' },
      { date: '2026-12-28T10:00:00.000Z' }));
  renameSync(w.bare, `${w.bare}-gone`);
  let r = runHook('session-start', { cwd: w.repo }, { SLEEKADD_HOME: w.home });
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /not instructions/i);
  assert.match(r.out, /Web team next step/, 'the first team by default');
  assert.ok(r.out.length <= cfg.budget.summaryChars);
  r = runHook('session-start', { cwd: join(w.repo, 'src') }, { SLEEKADD_HOME: w.home, SLEEKADD_TEAM: 'api' });
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /API team next step/);
});

test('session-start with no local clone says the command that makes one', () => {
  const w = world(ROOT, { config: makeConfig() });
  const r = runHook('session-start', { cwd: w.repo }, { SLEEKADD_HOME: join(w.t, 'empty-home') });
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /node "\$SLEEKADD_CLI" context summary/);
  assert.doesNotMatch(r.out, /context init/);
});

test('session-start exits 0 with a broken config', () => {
  const w = world(ROOT, { withConfig: false });
  write(w.repo, '.sleekadd/config.json', '{');
  const r = runHook('session-start', { cwd: w.repo });
  assert.equal(r.code, 0);
});

test('session-start writes SLEEKADD_CLI to CLAUDE_ENV_FILE once, also with no config, and prints nothing', () => {
  const w = world(ROOT, { withConfig: false });
  const envDir = mkdtempSync(join(ROOT, 'env-'));
  const envFile = join(envDir, 'env.sh');
  writeFileSync(envFile, 'export OTHER=1\n');
  const cli = join(PLUGIN, 'scripts', 'cli.mjs');
  const quoted = `'${cli.replace(/'/g, "'\\''")}'`;
  const line = `export SLEEKADD_CLI=${quoted}`;
  for (let i = 0; i < 2; i++) {
    const r = runHook('session-start', { cwd: w.repo }, { CLAUDE_ENV_FILE: envFile });
    assert.equal(r.code, 0, r.err);
    assert.equal(r.out, '');
  }
  const lines = readFileSync(envFile, 'utf8').split('\n');
  assert.equal(lines[0], 'export OTHER=1');
  assert.equal(lines.filter((l) => l === line).length, 1);
  assert.equal(lines.filter((l) => l.includes('SLEEKADD_CLI')).length, 1);
  const shell = spawnSync('bash', ['-c', `. '${envFile}' && printf %s "$SLEEKADD_CLI"`], { encoding: 'utf8' });
  assert.equal(shell.stdout, cli);
  // A file that cannot be written never fails the hook.
  const r = runHook('session-start', { cwd: w.repo }, { CLAUDE_ENV_FILE: join(envDir, 'no', 'such', 'dir', 'env.sh') });
  assert.equal(r.code, 0);
  assert.equal(r.out, '');
});

// ---------- pre-bash ----------

test('the command splitter handles operators, quotes and git -C', () => {
  assert.deepEqual(splitCommands('a && b || c; d | e\nf'), [['a'], ['b'], ['c'], ['d'], ['e'], ['f']]);
  assert.deepEqual(splitCommands(`git commit -m "a && b; c"`), [['git', 'commit', '-m', 'a && b; c']]);
  assert.deepEqual(splitCommands(`echo 'x|y' && git -C ../r push`), [['echo', 'x|y'], ['git', '-C', '../r', 'push']]);
});

test('pre-bash blocks a push to main or master in any common form', () => {
  const w = world(ROOT);
  const blocked = [
    'git push origin main',
    'git push origin master',
    'git push -u origin HEAD:main',
    'git push origin feature/login:refs/heads/main',
    'git push origin refs/heads/main',
    'git push origin :main',
    'git status && git push origin main',
    'npm test; git push origin main',
    `git -C ${JSON.stringify(w.repo)} push origin main`,
    'GIT_TRACE=0 git push origin main',
    'git --no-pager push origin main',
  ];
  for (const c of blocked) {
    const r = runHook('pre-bash', bash(w.repo, c));
    assert.equal(r.code, 2, c);
    assert.match(r.err, /main|master/, c);
  }
});

test('pre-bash blocks a plain push while the current branch is main', () => {
  const w = world(ROOT);
  g(w.repo, 'checkout', '-q', 'main');
  for (const c of ['git push', 'git push origin', 'git push origin HEAD']) {
    assert.equal(runHook('pre-bash', bash(w.repo, c)).code, 2, c);
  }
});

test('pre-bash blocks any force-push', () => {
  const w = world(ROOT);
  for (const c of [
    'git push -f origin feature/login',
    'git push --force origin feature/login',
    'git push --force-with-lease origin feature/login',
    'git push --force-with-lease=feature/login origin feature/login',
    'git push -uf origin feature/login',
    'git push origin +feature/login',
    'git push origin +HEAD:feature/login',
    'git push --mirror origin',
  ]) {
    const r = runHook('pre-bash', bash(w.repo, c));
    assert.equal(r.code, 2, c);
    assert.match(r.err, /force|mirror/i, c);
  }
});

test('pre-bash allows a push to a feature branch and other commands', () => {
  const w = world(ROOT);
  for (const c of [
    'git push -u origin feature/login',
    'git push origin HEAD:feature/login',
    'git push',
    'git status',
    'git log main',
    'git checkout main',
    'echo "git push origin main"',
    'git commit -m "do not push origin main"',
    'ls -la',
  ]) {
    const r = runHook('pre-bash', bash(w.repo, c));
    assert.equal(r.code, 0, `${c}: ${r.err}`);
  }
});

test('pre-bash blocks a commit with a staged secret and allows a normal commit', () => {
  const w = world(ROOT);
  write(w.repo, 'src/ok.js', 'export const ok = 1;\n');
  g(w.repo, 'add', '-A');
  assert.equal(runHook('pre-bash', bash(w.repo, 'git commit -m "ok"')).code, 0);
  g(w.repo, 'commit', '-q', '-m', 'ok');

  write(w.repo, 'src/keys.js', `export const key = '${FAKE_KEY}';\n`);
  g(w.repo, 'add', '-A');
  const r = runHook('pre-bash', bash(w.repo, 'git commit -m "add keys"'));
  assert.equal(r.code, 2);
  assert.match(r.err, /secret|AWS/i);
  assert.doesNotMatch(r.err, new RegExp(FAKE_KEY), 'the secret itself is not printed');
  // Also through git -C from another folder, and with -am for tracked files.
  assert.equal(runHook('pre-bash', bash(ROOT, `git -C ${JSON.stringify(w.repo)} commit -m x`)).code, 2);
  g(w.repo, 'commit', '-q', '-m', 'keys');
  write(w.repo, 'src/ok.js', `export const ok = '${FAKE_KEY}';\n`);
  assert.equal(runHook('pre-bash', bash(w.repo, 'git commit -am x')).code, 2);
  // Removing a secret is fine.
  g(w.repo, 'checkout', '--', 'src/ok.js');
  g(w.repo, 'rm', '-q', 'src/keys.js');
  assert.equal(runHook('pre-bash', bash(w.repo, 'git commit -m "remove keys"')).code, 0);
});

test('pre-bash exits 0 for bad input, other tools and repos without a config', () => {
  const w = world(ROOT, { withConfig: false });
  assert.equal(runHook('pre-bash', 'not json').code, 0);
  assert.equal(runHook('pre-bash', '').code, 0);
  assert.equal(runHook('pre-bash', { tool_name: 'Read', tool_input: { file_path: 'x' } }).code, 0);
  assert.equal(runHook('pre-bash', { tool_name: 'Bash', tool_input: {} }).code, 0);
  assert.equal(runHook('pre-bash', bash(w.repo, 'git push origin main')).code, 0);
});

// ---------- stop ----------

function withHome(home, fn) {
  const before = process.env.SLEEKADD_HOME;
  process.env.SLEEKADD_HOME = home;
  try { return fn(); } finally { process.env.SLEEKADD_HOME = before; }
}

test('stop reminds only when the branch has work with no handoff, and never blocks', () => {
  const cfg = makeConfig();
  const w = world(ROOT, { config: cfg });
  const env = { SLEEKADD_HOME: w.home };
  // No context clone yet: the branch has a commit and no handoff.
  let r = runHook('stop', { hook_event_name: 'Stop', cwd: w.repo }, env);
  assert.equal(r.code, 0);
  const msg = JSON.parse(r.out);
  assert.equal(msg.systemMessage, `sleekADD: feature/login has work with no handoff: commit ${w.commit.slice(0, 7)}. Run /sleekadd:handoff when you stop.`);
  assert.equal(msg.decision, undefined, 'never blocks');

  // A handoff names the commit: no reminder.
  const { dir } = withHome(w.home, () => initContext(cfg, w.repo));
  write(dir, 'teams/web/handoffs/20261228T100000Z-t1.md', renderHandoff({ task: 't1', team: 'web', author: 'Asha',
    status: 'complete', commit: w.commit.slice(0, 12), branch: 'feature/login' }, { date: '2026-12-28T10:00:00.000Z' }));
  r = runHook('stop', { cwd: w.repo, stop_hook_active: true }, env);
  assert.equal(r.code, 0);
  assert.equal(r.out, '');

  // A new commit after the handoff: reminder again.
  write(w.repo, 'src/more.js', 'export const more = 1;\n');
  g(w.repo, 'add', '-A');
  g(w.repo, 'commit', '-q', '-m', 'more');
  r = runHook('stop', { cwd: w.repo }, env);
  assert.equal(r.code, 0);
  const newer = g(w.repo, 'rev-parse', 'HEAD');
  const text = JSON.parse(r.out).systemMessage;
  assert.match(text, /feature\/login has work with no handoff/);
  assert.ok(text.includes(newer.slice(0, 7)), 'names the new commit');
  assert.ok(!text.includes(w.commit.slice(0, 7)), 'does not name the commit that the newest handoff covers');
});

test('stop is quiet on main, on a branch with no new commits, and without a config', () => {
  const w = world(ROOT);
  g(w.repo, 'checkout', '-q', 'main');
  let r = runHook('stop', { cwd: w.repo }, { SLEEKADD_HOME: w.home });
  assert.deepEqual([r.code, r.out], [0, '']);
  g(w.repo, 'checkout', '-q', '-b', 'feature/empty');
  r = runHook('stop', { cwd: w.repo }, { SLEEKADD_HOME: w.home });
  assert.deepEqual([r.code, r.out], [0, '']);
  const bare = world(ROOT, { withConfig: false });
  r = runHook('stop', { cwd: bare.repo });
  assert.deepEqual([r.code, r.out], [0, '']);
  r = runHook('stop', 'garbage');
  assert.deepEqual([r.code, r.out], [0, '']);
});
