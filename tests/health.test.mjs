import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readdirSync, statSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { AGENTS, defaultConfig } from '../scripts/lib/config.mjs';
import { health, formatHealth } from '../scripts/lib/health.mjs';
import { writeText, writeJson } from './helpers.mjs';

const CLI = fileURLToPath(new URL('../scripts/cli.mjs', import.meta.url));
const ROOT = mkdtempSync(join(tmpdir(), 'sleekadd-health-'));
const GITCONFIG = join(ROOT, 'gitconfig');
writeFileSync(GITCONFIG, '[init]\n\tdefaultBranch = main\n');
const ENV = {
  ...process.env, HOME: ROOT, GIT_CONFIG_GLOBAL: GITCONFIG, GIT_CONFIG_NOSYSTEM: '1', SLEEKADD_HOME: join(ROOT, 'home'),
};
for (const k of ['GIT_AUTHOR_NAME', 'GIT_AUTHOR_EMAIL', 'GIT_COMMITTER_NAME', 'GIT_COMMITTER_EMAIL']) delete ENV[k];
Object.assign(process.env, ENV);
for (const k of ['GIT_AUTHOR_NAME', 'GIT_AUTHOR_EMAIL', 'GIT_COMMITTER_NAME', 'GIT_COMMITTER_EMAIL']) delete process.env[k];

const g = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

function snapshot(dir) {
  const out = [];
  const walk = (abs, rel) => {
    for (const e of readdirSync(abs, { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(join(abs, e.name), r);
      else out.push(`${r} ${statSync(join(abs, e.name)).mtimeMs}`);
    }
  };
  walk(dir, '');
  return out.sort().join('\n');
}

/** A repo set up the way sleekADD leaves it, with a bare remote that has the context branch. */
function goodFixture() {
  const t = mkdtempSync(join(ROOT, 'w-'));
  const bare = join(t, 'remote.git');
  const dir = join(t, 'repo');
  g(t, 'init', '-q', '--bare', bare);
  g(t, 'init', '-q', dir);
  g(dir, 'config', 'user.name', 'Asha');
  g(dir, 'config', 'user.email', 'asha@example.invalid');
  g(dir, 'remote', 'add', 'origin', bare);
  writeJson(dir, '.sleekadd/config.json', defaultConfig({ project: { name: 'Shop' }, teams: [{ id: 'web', name: 'Web' }], commands: { test: 'npm test' } }));
  for (const a of AGENTS) writeText(dir, `.claude/agents/${a}.md`, `---\nname: ${a}\ndescription: The ${a} role\n---\nBody\n`);
  writeText(dir, '.sleekadd/rules.md', '# Rules\n\nTests first.\n');
  writeText(dir, '.sleekadd/run.md', '# Run\n\nnpm run dev\n');
  writeText(dir, '.sleekadd/guide.md', '# Guide\n');
  writeText(dir, 'CLAUDE.md', 'Read .sleekadd/rules.md first.\n');
  writeJson(dir, '.claude/settings.json', { enabledPlugins: { 'sleekadd@sleekadd': true } });
  g(dir, 'add', '-A');
  g(dir, 'commit', '-q', '-m', 'setup');
  g(dir, 'push', '-q', 'origin', 'HEAD:refs/heads/main', 'HEAD:refs/heads/sleekadd/context');
  const plugin = join(t, 'plugin');
  writeJson(plugin, 'hooks/hooks.json', {
    hooks: {
      SessionStart: [{ hooks: [{ type: 'command', command: 'node x.mjs' }] }],
      PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'node y.mjs' }] }],
      Stop: [{ hooks: [{ type: 'command', command: 'node z.mjs' }] }],
    },
  });
  return { dir, plugin, bare };
}

const byCheck = (list, name) => list.find((c) => c.check === name);
const cliPath = CLI;

test('health passes every check on a good setup', () => {
  const { dir, plugin } = goodFixture();
  const list = health(dir, { pluginRoot: plugin, cliPath });
  const names = list.map((c) => c.check);
  for (const n of ['node', 'git', 'config', 'agents', 'hooks', 'settings', 'context-branch', 'git-identity', 'rules', 'run', 'guide', 'start-budget', 'cli-path']) {
    assert.ok(names.includes(n), n);
  }
  for (const c of list) {
    assert.equal(c.status, 'pass', `${c.check}: ${c.detail}`);
    assert.equal(typeof c.detail, 'string');
  }
  assert.match(formatHealth(list), /13 pass, 0 warn, 0 fail/);
});

test('a broken config fails and names the command that fixes it', () => {
  const { dir, plugin } = goodFixture();
  writeText(dir, '.sleekadd/config.json', '{ broken');
  const list = health(dir, { pluginRoot: plugin });
  const c = byCheck(list, 'config');
  assert.equal(c.status, 'fail');
  assert.match(c.detail, /not valid JSON/);
  assert.match(c.fix, /sleekadd/);
  assert.match(formatHealth(list), /FAIL config: .*\n\s+Fix: .*sleekadd/);
  const r = spawnSync(process.execPath, [CLI, 'health', '--json', '--repo', dir, '--plugin-root', plugin], { encoding: 'utf8', env: process.env });
  assert.equal(r.status, 1, r.stderr);
  assert.equal(JSON.parse(r.stdout).find((x) => x.check === 'config').status, 'fail');
});

test('unknown agents in the models table fail; a missing agent file warns', () => {
  const { dir, plugin } = goodFixture();
  rmSync(join(dir, '.claude/agents/developer.md'));
  let c = byCheck(health(dir, { pluginRoot: plugin }), 'agents');
  assert.equal(c.status, 'warn');
  assert.match(c.detail, /developer/);
  assert.match(c.fix, /\/sleekadd:setup|sleekadd scaffold write/);
  const cfg = defaultConfig({ project: { name: 'Shop' }, teams: [{ id: 'web', name: 'Web' }], commands: { test: 'npm test' } });
  cfg.models.ghost = { model: 'opus', effort: 'high' };
  writeJson(dir, '.sleekadd/config.json', cfg);
  c = byCheck(health(dir, { pluginRoot: plugin }), 'agents');
  assert.equal(c.status, 'fail');
  assert.match(c.detail, /ghost/);
});

test('missing hooks, settings, files and identity are reported; health changes nothing', () => {
  const { dir, plugin } = goodFixture();
  writeJson(plugin, 'hooks/hooks.json', { hooks: { SessionStart: [] } });
  writeJson(dir, '.claude/settings.json', { enabledPlugins: {} });
  rmSync(join(dir, '.sleekadd/run.md'));
  g(dir, 'config', '--unset', 'user.email');
  const before = snapshot(dir);
  const list = health(dir, { pluginRoot: plugin });
  assert.equal(snapshot(dir), before);
  assert.equal(byCheck(list, 'hooks').status, 'fail');
  assert.match(byCheck(list, 'hooks').detail, /PreToolUse/);
  assert.equal(byCheck(list, 'settings').status, 'fail');
  assert.equal(byCheck(list, 'run').status, 'fail');
  assert.match(byCheck(list, 'run').fix, /sleekadd/);
  assert.equal(byCheck(list, 'git-identity').status, 'fail');
  assert.match(byCheck(list, 'git-identity').fix, /git config user\.email/);
  for (const c of list.filter((x) => x.status === 'fail')) assert.ok(c.fix, c.check);
  assert.equal(byCheck(health(dir, {}), 'hooks').status, 'warn');
});

test('a missing context branch fails; an unreachable remote only warns', () => {
  const { dir, plugin, bare } = goodFixture();
  g(bare, 'branch', '-D', 'sleekadd/context');
  let c = byCheck(health(dir, { pluginRoot: plugin }), 'context-branch');
  assert.equal(c.status, 'fail');
  assert.match(c.fix, /sleekadd context init/);
  g(dir, 'remote', 'set-url', 'origin', join(ROOT, 'no-such-remote.git'));
  c = byCheck(health(dir, { pluginRoot: plugin }), 'context-branch');
  assert.equal(c.status, 'warn');
});

test('start-up files over budget warn', () => {
  const { dir, plugin } = goodFixture();
  writeText(dir, 'CLAUDE.md', 'x'.repeat(5000));
  const c = byCheck(health(dir, { pluginRoot: plugin }), 'start-budget');
  assert.equal(c.status, 'warn');
  assert.match(c.detail, /CLAUDE\.md/);
  assert.match(c.fix, /declutter/);
});

test('an old Node version fails', () => {
  const { dir, plugin } = goodFixture();
  const c = byCheck(health(dir, { pluginRoot: plugin, nodeVersion: '18.19.0' }), 'node');
  assert.equal(c.status, 'fail');
  assert.match(c.fix, /20/);
});

test('health with a context folder warns about a team status file over budget', () => {
  const { dir, plugin } = goodFixture();
  const ctx = mkdtempSync(join(ROOT, 'ctx-'));
  writeText(ctx, 'teams/web/status.md', 's'.repeat(3500));
  const c = byCheck(health(dir, { pluginRoot: plugin, contextDir: ctx }), 'context-budget');
  assert.equal(c.status, 'warn');
  assert.match(c.detail, /teams\/web\/status\.md/);
});

test('cli-path warns when SLEEKADD_CLI is not set or the file is missing', () => {
  const { dir, plugin } = goodFixture();
  for (const p of ['', join(ROOT, 'no-such-cli.mjs')]) {
    const c = byCheck(health(dir, { pluginRoot: plugin, cliPath: p }), 'cli-path');
    assert.equal(c.status, 'warn', p);
    assert.equal(c.fix, 'Restart Claude Code in this project so the sleekADD session-start hook sets SLEEKADD_CLI');
  }
  const saved = process.env.SLEEKADD_CLI;
  process.env.SLEEKADD_CLI = CLI;
  try {
    assert.equal(byCheck(health(dir, { pluginRoot: plugin }), 'cli-path').status, 'pass');
  } finally {
    if (saved === undefined) delete process.env.SLEEKADD_CLI;
    else process.env.SLEEKADD_CLI = saved;
  }
});

test('the agents check counts every agent file, compliance agents included', () => {
  const { dir, plugin } = goodFixture();
  writeText(dir, '.claude/agents/compliance-gdpr.md', '---\nname: compliance-gdpr\ndescription: GDPR\n---\nBody\n');
  const c = byCheck(health(dir, { pluginRoot: plugin }), 'agents');
  assert.equal(c.status, 'pass');
  assert.match(c.detail, /^13 agent files exist in \.claude\/agents\//);
});
