import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadConfig, defaultConfig, validateConfig, AGENTS } from '../scripts/lib/config.mjs';

const CLI = fileURLToPath(new URL('../scripts/cli.mjs', import.meta.url));

function repoWith(config) {
  const dir = mkdtempSync(join(tmpdir(), 'sleekadd-cfg-'));
  if (config !== undefined) {
    mkdirSync(join(dir, '.sleekadd'));
    writeFileSync(join(dir, '.sleekadd', 'config.json'), typeof config === 'string' ? config : JSON.stringify(config));
  }
  return dir;
}

function base(overrides = {}) {
  return {
    version: 1,
    project: { name: 'Sample', description: 'A sample app' },
    teams: [{ id: 'web', name: 'Web', paths: ['src/'] }],
    commands: { test: 'npm test' },
    ...overrides,
  };
}

test('a valid config loads with defaults filled', () => {
  const cfg = loadConfig(repoWith(base()));
  assert.equal(cfg.project.name, 'Sample');
  assert.equal(cfg.context.branch, 'sleekadd/context');
  assert.equal(cfg.context.remote, 'origin');
  assert.equal(cfg.budget.summaryChars, 4000);
  assert.equal(cfg.models.developer.model, 'sonnet');
  assert.equal(cfg.models['test-runner'].model, 'haiku');
  assert.equal(cfg.models['final-judge'].effort, 'max');
  assert.equal(cfg.manager.maxParallel, 3);
  assert.equal(cfg.knowledge.share, false);
  for (const a of AGENTS) assert.ok(cfg.models[a], `model for ${a}`);
});

test('a missing file gives a clear error', () => {
  assert.throws(() => loadConfig(repoWith()), /No \.sleekadd\/config\.json.*sleekadd:setup/s);
});

test('invalid JSON gives a clear error', () => {
  assert.throws(() => loadConfig(repoWith('{ nope')), /not valid JSON/);
});

test('an unknown version is refused', () => {
  assert.throws(() => loadConfig(repoWith(base({ version: 9 }))), /version must be 1/);
});

test('a duplicate team id is refused', () => {
  const teams = [{ id: 'web', name: 'A', paths: [] }, { id: 'web', name: 'B', paths: [] }];
  assert.throws(() => loadConfig(repoWith(base({ teams }))), /duplicate team id "web"/);
});

test('an unsafe team id is refused', () => {
  assert.throws(() => loadConfig(repoWith(base({ teams: [{ id: '../x', name: 'X', paths: [] }] }))), /team id "\.\.\/x"/);
});

test('an unknown agent in models is refused', () => {
  assert.throws(() => loadConfig(repoWith(base({ models: { wizard: { model: 'opus', effort: 'high' } } }))), /unknown agent "wizard"/);
});

test('an unknown model alias is refused', () => {
  assert.throws(() => loadConfig(repoWith(base({ models: { developer: { model: 'gpt', effort: 'low' } } }))), /model "gpt"/);
});

test('an unknown effort is refused', () => {
  assert.throws(() => validateConfig(defaultConfig({ models: { developer: { model: 'sonnet', effort: 'huge' } } })), /effort "huge"/);
});

test('fable and inherit load', () => {
  const cfg = loadConfig(repoWith(base({ models: { planner: { model: 'fable', effort: 'high' }, designer: { model: 'inherit', effort: 'medium' } } })));
  assert.equal(cfg.models.planner.model, 'fable');
  assert.equal(cfg.models.designer.model, 'inherit');
  assert.equal(cfg.models.developer.model, 'sonnet');
});

test('an absent optional command is allowed', () => {
  const cfg = loadConfig(repoWith(base()));
  assert.equal(cfg.commands.lint, undefined);
});

test('an empty commands.test is refused', () => {
  assert.throws(() => loadConfig(repoWith(base({ commands: { test: '  ' } }))), /commands\.test/);
});

test('all errors are listed together', () => {
  try {
    validateConfig(defaultConfig({ version: 2, commands: { test: '' } }));
    assert.fail('should throw');
  } catch (e) {
    assert.match(e.message, /version/);
    assert.match(e.message, /commands\.test/);
  }
});

test('CLI config check passes on a valid config', () => {
  const out = execFileSync(process.execPath, [CLI, 'config', 'check', '--repo', repoWith(base())], { encoding: 'utf8' });
  assert.match(out, /Config is valid/);
});

test('CLI config check fails with exit 1 and stderr on a bad config', () => {
  const r = spawnSync(process.execPath, [CLI, 'config', 'check', '--repo', repoWith('{')], { encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /not valid JSON/);
});

test('CLI prints help and exits 1 on an unknown command', () => {
  const r = spawnSync(process.execPath, [CLI, 'fly', 'away'], { encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Unknown command/);
  assert.match(r.stdout + r.stderr, /config check/);
});

test('CLI help exits 0', () => {
  const r = spawnSync(process.execPath, [CLI, 'help'], { encoding: 'utf8' });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /sleekadd/);
});

test('<command> --help prints only that command and its flags', () => {
  let r = spawnSync(process.execPath, [CLI, 'proof', 'mask', '--help'], { encoding: 'utf8' });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /^sleekadd proof mask: Mask secrets/);
  assert.match(r.stdout, /--file <path>/);
  assert.doesNotMatch(r.stdout, /config check/);
  r = spawnSync(process.execPath, [CLI, 'help', 'task', 'set-state'], { encoding: 'utf8' });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /^sleekadd task set-state:/);
  assert.match(r.stdout, /--merged-by <name>/);
  r = spawnSync(process.execPath, [CLI, '--help'], { encoding: 'utf8' });
  assert.match(r.stdout, /config check/, 'without a command, the full help');
});

test('unsafe context branch and remote names are refused', () => {
  for (const branch of ['--force', '-f', 'refs/heads/main', 'a..b', 'main', 'master', 'x/', 'x.lock']) {
    assert.throws(() => validateConfig(defaultConfig({ ...base(), context: { branch } })), /context\.branch/, branch);
  }
  assert.throws(() => validateConfig(defaultConfig({ ...base(), context: { remote: '--mirror' } })), /context\.remote/);
  assert.doesNotThrow(() => validateConfig(defaultConfig({ ...base(), context: { branch: 'team/ctx-1' } })));
});

test('CLI reads --flag=value', () => {
  const r = spawnSync(process.execPath, [CLI, 'config', 'check', `--repo=${repoWith('{')}`], { encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /not valid JSON/);
});

test('CLI refuses --repo without a value', () => {
  const r = spawnSync(process.execPath, [CLI, 'config', 'check', '--repo'], { encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /--repo needs a value/);
});

test('CLI works when run through a symlinked folder', async () => {
  const { symlinkSync, realpathSync } = await import('node:fs');
  const { dirname } = await import('node:path');
  const link = join(mkdtempSync(join(tmpdir(), 'sleekadd-link-')), 'plugin dir');
  symlinkSync(dirname(dirname(realpathSync(CLI))), link);
  const r = spawnSync(process.execPath, [join(link, 'scripts', 'cli.mjs'), 'config', 'check', '--repo', repoWith('{')], { encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /not valid JSON/);
});

test('riskAreas is a list of { name, paths }; a plain path still loads', () => {
  const ok = loadConfig(repoWith(base({ riskAreas: [{ name: 'auth', paths: ['src/auth/'] }, 'src/pay/'] })));
  assert.equal(ok.riskAreas.length, 2);
  assert.throws(() => loadConfig(repoWith(base({ riskAreas: [{ name: 'auth', paths: 'src/auth/' }] }))), /riskAreas/);
  assert.throws(() => loadConfig(repoWith(base({ riskAreas: [{ paths: ['src/auth/'] }] }))), /riskAreas/);
  assert.throws(() => loadConfig(repoWith(base({ riskAreas: [42] }))), /riskAreas/);
});
