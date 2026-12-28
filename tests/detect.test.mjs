import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { detect } from '../scripts/lib/detect.mjs';
import { writeText, writeJson } from './helpers.mjs';

const CLI = fileURLToPath(new URL('../scripts/cli.mjs', import.meta.url));
const repo = () => mkdtempSync(join(tmpdir(), 'sleekadd-detect-'));

function snapshot(dir) {
  const out = [];
  const walk = (abs, rel) => {
    for (const e of readdirSync(abs, { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) { out.push(`${r}/`); walk(join(abs, e.name), r); } else out.push(`${r} ${statSync(join(abs, e.name)).mtimeMs}`);
    }
  };
  walk(dir, '');
  return out.sort().join('\n');
}

function nodeWebApp(lock) {
  const dir = repo();
  writeJson(dir, 'package.json', {
    name: 'web', scripts: { test: 'vitest run', lint: 'eslint .', typecheck: 'tsc --noEmit', build: 'vite build', format: 'prettier -w .', dev: 'vite' },
    dependencies: { react: '^19.0.0' }, devDependencies: { vite: '^6', typescript: '^5', prettier: '^3', eslint: '^9', tailwindcss: '^4' },
  });
  writeText(dir, lock, '');
  writeText(dir, 'tsconfig.json', '{}');
  writeText(dir, '.prettierrc', '{}');
  writeText(dir, 'eslint.config.js', 'export default [];');
  writeText(dir, 'tailwind.config.js', 'export default {};');
  return dir;
}

test('a Node web app with npm gives npm commands, React, Prettier, ESLint and Tailwind', () => {
  const d = detect(nodeWebApp('package-lock.json'));
  assert.deepEqual(d.commands, {
    test: 'npm test', lint: 'npm run lint', typecheck: 'npm run typecheck', build: 'npm run build',
    format: 'npm run format', run: 'npm run dev',
  });
  assert.ok(d.languages.includes('javascript') && d.languages.includes('typescript'), d.languages.join());
  assert.ok(d.frameworks.includes('react') && d.frameworks.includes('vite'));
  assert.ok(d.platforms.includes('web'));
  assert.ok(d.formatters.includes('prettier'));
  assert.ok(d.linters.includes('eslint'));
  assert.ok(d.designSystem.some((s) => s.kind === 'tailwind' && s.path === 'tailwind.config.js'));
  assert.equal(d.teamSizeHint, null);
});

test('pnpm, yarn and bun lock files pick their runner', () => {
  let d = detect(nodeWebApp('pnpm-lock.yaml'));
  assert.equal(d.commands.test, 'pnpm test');
  assert.equal(d.commands.lint, 'pnpm run lint');
  d = detect(nodeWebApp('yarn.lock'));
  assert.equal(d.commands.test, 'yarn test');
  assert.equal(d.commands.build, 'yarn build');
  d = detect(nodeWebApp('bun.lock'));
  assert.equal(d.commands.test, 'bun run test');
});

test('an Android folder gives the android platform and Gradle commands', () => {
  const dir = repo();
  writeText(dir, 'settings.gradle', "include ':app'\n");
  writeText(dir, 'gradlew', '#!/bin/sh\n');
  writeText(dir, 'app/build.gradle', "plugins { id 'com.android.application' }\n");
  writeText(dir, 'app/src/main/AndroidManifest.xml', '<manifest/>');
  const d = detect(dir);
  assert.ok(d.platforms.includes('android'));
  assert.ok(d.languages.includes('kotlin') || d.languages.includes('java'));
  assert.equal(d.commands.test, './gradlew test');
  assert.equal(d.commands.build, './gradlew build');
});

test('an iOS folder gives the ios platform and an xcodebuild hint', () => {
  const dir = repo();
  writeText(dir, 'ios/Shop.xcodeproj/project.pbxproj', '// pbx');
  const d = detect(dir);
  assert.ok(d.platforms.includes('ios'));
  assert.ok(d.languages.includes('swift'));
  assert.match(d.commands.test, /^xcodebuild test -scheme Shop /);
  assert.ok(d.hints.some((h) => /xcodebuild/.test(h)));
});

test('Python, Go and Rust projects give their own commands and tools', () => {
  let dir = repo();
  writeText(dir, 'pyproject.toml', '[project]\nname = "api"\ndependencies = ["fastapi"]\n[tool.pytest.ini_options]\n[tool.ruff]\n[tool.black]\n');
  writeText(dir, 'uv.lock', '');
  let d = detect(dir);
  assert.ok(d.languages.includes('python'));
  assert.ok(d.frameworks.includes('fastapi'));
  assert.ok(d.platforms.includes('backend'));
  assert.equal(d.commands.test, 'uv run pytest');
  assert.equal(d.commands.lint, 'uv run ruff check .');
  assert.ok(d.formatters.includes('ruff') && d.formatters.includes('black') && d.linters.includes('ruff'));
  dir = repo();
  writeText(dir, 'go.mod', 'module example.com/svc\n');
  d = detect(dir);
  assert.equal(d.commands.test, 'go test ./...');
  dir = repo();
  writeText(dir, 'Cargo.toml', '[package]\nname = "tool"\n[workspace]\n');
  d = detect(dir);
  assert.equal(d.commands.test, 'cargo test');
  assert.ok(d.hasMonorepo);
});

test('design system, CI, agents, docs and monorepo signs are found', () => {
  const dir = nodeWebApp('package-lock.json');
  writeJson(dir, 'package.json', { name: 'mono', workspaces: ['packages/*'], scripts: { test: 'node --test' } });
  writeText(dir, '.storybook/main.js', '');
  writeText(dir, 'src/styles/tokens.json', '{}');
  writeText(dir, 'packages/design-system/index.js', '');
  writeText(dir, '.github/workflows/ci.yml', 'on: push\n');
  writeText(dir, '.gitlab-ci.yml', 'test: {}\n');
  writeText(dir, '.claude/agents/helper.md', '---\nname: helper\n---\n');
  writeText(dir, 'README.md', '# App\n');
  writeText(dir, 'docs/intro.md', '# Intro\n');
  writeText(dir, '.editorconfig', 'root = true\n');
  writeText(dir, 'node_modules/x/tailwind.config.js', '');
  const d = detect(dir);
  const kinds = d.designSystem.map((s) => s.kind);
  for (const k of ['tailwind', 'storybook', 'tokens', 'design-system']) assert.ok(kinds.includes(k), k);
  assert.ok(!d.designSystem.some((s) => s.path.startsWith('node_modules')));
  assert.deepEqual(d.ci, ['.github/workflows/ci.yml', '.gitlab-ci.yml']);
  assert.deepEqual(d.agents, ['helper']);
  assert.deepEqual(d.docs, { readme: 'README.md', folder: 'docs' });
  assert.ok(d.formatters.includes('editorconfig'));
  assert.equal(d.hasMonorepo, true);
  assert.ok(d.monorepoHints.includes('package.json workspaces'));
});

test('remotes give host and owner/repo, never credentials', () => {
  const dir = repo();
  execFileSync('git', ['init', '-q', dir]);
  execFileSync('git', ['-C', dir, 'remote', 'add', 'origin', 'https://bob:ghp_secretvalue123@github.com/acme/shop.git']);
  execFileSync('git', ['-C', dir, 'remote', 'add', 'gl', 'git@gitlab.com:team/sub/app.git']);
  const d = detect(dir);
  assert.deepEqual(d.remotes, [
    { name: 'gl', host: 'gitlab.com', repo: 'team/sub/app' },
    { name: 'origin', host: 'github.com', repo: 'acme/shop' },
  ]);
  assert.ok(!JSON.stringify(d).includes('secretvalue'));
  assert.ok(!JSON.stringify(d).includes('bob'));
});

test('detect is read only and a broken package.json is a note, not a crash', () => {
  const dir = nodeWebApp('package-lock.json');
  writeText(dir, 'package.json', '{ not json');
  const before = snapshot(dir);
  const d = detect(dir);
  assert.equal(snapshot(dir), before);
  assert.ok(d.notes.some((n) => /package\.json/.test(n)));
  assert.deepEqual(d.remotes, []);
});

test('sleekadd detect prints JSON', () => {
  const dir = nodeWebApp('package-lock.json');
  const r = spawnSync(process.execPath, [CLI, 'detect', '--json', '--repo', dir], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).commands.test, 'npm test');
  const t = spawnSync(process.execPath, [CLI, 'detect', '--repo', dir], { encoding: 'utf8' });
  assert.equal(t.status, 0, t.stderr);
  assert.match(t.stdout, /test: npm test/);
});

test('remote parsing drops credentials with @ in them and query strings', async () => {
  const { parseRemote } = await import('../scripts/lib/detect.mjs');
  assert.deepEqual(parseRemote('https://u:p@ss@h.com/o/r'), { host: 'h.com', repo: 'o/r' });
  assert.deepEqual(parseRemote('https://h.com/o/r.git?token=abc'), { host: 'h.com', repo: 'o/r' });
});
