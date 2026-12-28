// Shared helpers for tests that need git repositories (task 4). Not a test file itself.
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { execFileSync } from 'node:child_process';
import { defaultConfig } from '../scripts/lib/config.mjs';

/** Keep git and sleekADD away from the real home folder and the real git config. Call once per test file. */
export function isolate() {
  const root = mkdtempSync(join(tmpdir(), 'sleekadd-t4-'));
  const gitconfig = join(root, 'gitconfig');
  writeFileSync(gitconfig, '[init]\n\tdefaultBranch = main\n[advice]\n\tdetachedHead = false\n[commit]\n\tgpgsign = false\n');
  Object.assign(process.env, {
    HOME: root,
    GIT_CONFIG_GLOBAL: gitconfig,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.invalid',
    GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.invalid',
    SLEEKADD_HOME: join(root, 'home'),
  });
  delete process.env.SLEEKADD_TEAM;
  return root;
}

export function g(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

export function write(dir, rel, text) {
  const file = join(dir, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  return file;
}

export const TEAMS = [{ id: 'web', name: 'Web' }, { id: 'api', name: 'API' }];

export function makeConfig(over = {}) {
  return defaultConfig({ project: { name: 'Sample' }, teams: TEAMS, commands: { test: 'npm test' }, ...over });
}

/**
 * A bare remote and one clone. main holds the config; feature/login has one pushed commit.
 * Returns { t, bare, repo, home, commit }.
 */
export function world(root, { config = makeConfig(), withConfig = true } = {}) {
  const t = mkdtempSync(join(root, 'w-'));
  const bare = join(t, 'remote.git');
  g(t, 'init', '-q', '--bare', bare);
  const repo = join(t, 'repo');
  g(t, 'clone', '-q', bare, repo);
  write(repo, 'README.md', '# Product\n');
  if (withConfig) write(repo, '.sleekadd/config.json', JSON.stringify(config, null, 2));
  g(repo, 'add', '-A');
  g(repo, 'commit', '-q', '-m', 'first');
  g(repo, 'push', '-q', 'origin', 'main');
  g(repo, 'checkout', '-q', '-b', 'feature/login');
  write(repo, 'src/login.js', 'export const login = () => true;\n');
  g(repo, 'add', '-A');
  g(repo, 'commit', '-q', '-m', 'login');
  g(repo, 'push', '-q', '-u', 'origin', 'feature/login');
  return { t, bare, repo, home: join(t, 'home'), commit: g(repo, 'rev-parse', 'HEAD') };
}

/** Write gate evidence for a commit, as the gate does. */
export function writeEvidence(repo, commit, over = {}) {
  const common = g(repo, 'rev-parse', '--git-common-dir');
  const dir = join(common.startsWith('/') ? common : join(repo, common), 'sleekadd', 'evidence');
  mkdirSync(dir, { recursive: true });
  const evidence = {
    version: 1, commit, clean: true, cleanBefore: true, cleanAfter: true,
    startedAt: '2026-12-28T10:00:00.000Z', finishedAt: '2026-12-28T10:01:00.000Z', passed: true,
    steps: [{ name: 'test', command: 'npm test', status: 'passed', exitCode: 0, durationMs: 10, outputTail: '' }],
    ...over,
  };
  const file = join(dir, `${commit}.json`);
  writeFileSync(file, JSON.stringify(evidence, null, 2));
  return file;
}
