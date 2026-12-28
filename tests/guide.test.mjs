import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { AGENTS, defaultConfig } from '../scripts/lib/config.mjs';
import { buildGuide } from '../scripts/lib/guide.mjs';
import { COMMAND_REFERENCE } from '../scripts/lib/reference.mjs';
import { writeText, writeJson } from './helpers.mjs';

const CLI = fileURLToPath(new URL('../scripts/cli.mjs', import.meta.url));
const NAMES = ['setup', 'manage', 'plan', 'build', 'verify', 'release', 'board', 'daily', 'handoff', 'resume', 'learn',
  'health', 'declutter', 'adjust'];

function world() {
  const repo = mkdtempSync(join(tmpdir(), 'sleekadd-guide-'));
  const cfg = defaultConfig({
    project: { name: 'Shop' }, teams: [{ id: 'web', name: 'Web' }], commands: { test: 'npm test' },
    models: { planner: { model: 'fable', effort: 'high' } },
  });
  writeJson(repo, '.sleekadd/config.json', cfg);
  for (const a of AGENTS) writeText(repo, `.claude/agents/${a}.md`, `---\nname: ${a}\ndescription: Does the ${a} job | well\nmodel: haiku\n---\nBody\n`);
  writeText(repo, '.claude/agents/compliance-hipaa.md', '---\nname: compliance-hipaa\ndescription: Checks changes against the HIPAA pack\nmodel: opus\neffort: medium\n---\n');
  writeText(repo, '.claude/agents/broken.md', '---\nname broken\n---\n');
  writeText(repo, '.claude/skills/seed-data/SKILL.md', '---\nname: seed-data\ndescription: Load test data into the local database\n---\nSteps\n');
  return { repo, cfg };
}

test('the command reference has one plain entry for each command', () => {
  assert.deepEqual(COMMAND_REFERENCE.map((c) => c.command), NAMES.map((n) => `/sleekadd:${n}`));
  for (const c of COMMAND_REFERENCE) {
    assert.ok(c.when && c.what, c.command);
    assert.ok(c.when.length <= 120 && c.what.length <= 140, c.command);
  }
  assert.ok(Object.isFrozen(COMMAND_REFERENCE));
});

test('the guide explains agent and skill, lists every agent with its model and ends with the adjust line', () => {
  const { repo, cfg } = world();
  const text = buildGuide(repo, cfg);
  assert.match(text, /^# Shop team guide/);
  assert.match(text, /## Agent or skill\?/);
  assert.match(text, /An \*\*agent\*\* is a role/);
  assert.match(text, /A \*\*skill\*\* is a step-by-step method/);
  for (const a of AGENTS) {
    const m = cfg.models[a];
    assert.match(text, new RegExp(`\\| ${a} \\| ${m.model} \\| ${m.effort} \\| Does the ${a} job \\\\\\| well \\|`), a);
  }
  assert.match(text, /\| planner \| fable \| high \|/);
  assert.match(text, /\| compliance-hipaa \| opus \| medium \| Checks changes against the HIPAA pack \|/);
  assert.match(text, /\| broken \| - \| - \| No description \|/);
  for (const c of COMMAND_REFERENCE) assert.ok(text.includes(`| \`${c.command}\` |`), c.command);
  assert.match(text, /\| `seed-data` \(project skill\) \|.*Load test data into the local database \|/);
  assert.ok(text.trimEnd().endsWith('To change an agent or a skill, run `/sleekadd:adjust` or just ask.'));
});

test('the guide is deterministic and takes a given command list', () => {
  const { repo, cfg } = world();
  assert.equal(buildGuide(repo, cfg), buildGuide(repo, cfg));
  const one = buildGuide(repo, cfg, { commands: [{ command: '/sleekadd:health', when: 'Something is off', what: 'Checks the setup' }] });
  assert.match(one, /\| `\/sleekadd:health` \| Something is off \| Checks the setup \|/);
  assert.ok(!one.includes('/sleekadd:setup`'));
});

test('an agent in the models table without a file is still listed', () => {
  const repo = mkdtempSync(join(tmpdir(), 'sleekadd-guide-'));
  const cfg = defaultConfig({ project: { name: 'Shop' }, teams: [{ id: 'web', name: 'Web' }], commands: { test: 'npm test' } });
  const text = buildGuide(repo, cfg);
  assert.match(text, /\| developer \| sonnet \| medium \| No agent file yet\. Run `sleekadd scaffold write`\. \|/);
  assert.match(text, /No project skills yet\./);
});

test('sleekadd guide build prints the guide and writes it with --write', () => {
  const { repo } = world();
  let r = spawnSync(process.execPath, [CLI, 'guide', 'build', '--repo', repo], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /# Shop team guide/);
  assert.ok(!existsSync(join(repo, '.sleekadd/guide.md')));
  r = spawnSync(process.execPath, [CLI, 'guide', 'build', '--write', '--repo', repo], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(readFileSync(join(repo, '.sleekadd/guide.md'), 'utf8'), /\/sleekadd:adjust/);
  assert.match(r.stdout, /Wrote .*guide\.md/);
});
