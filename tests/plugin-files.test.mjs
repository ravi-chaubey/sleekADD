// Task 5B: the plugin's skills and agent templates are complete and point only at real commands and files.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { COMMANDS } from '../scripts/lib/commands.mjs';
import { parseFrontMatter } from '../scripts/lib/frontmatter.mjs';
import { COMMAND_REFERENCE } from '../scripts/lib/reference.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SKILLS = join(ROOT, 'skills');
const TEMPLATES = join(ROOT, 'templates');
const NAMES = ['setup', 'manage', 'plan', 'build', 'verify', 'release', 'board', 'daily', 'handoff', 'resume', 'learn',
  'health', 'declutter', 'adjust'];
const NO_WRITE = ['reviewer-correctness', 'reviewer-security', 'reviewer-maintainability', 'final-judge', 'test-runner', 'compliance'];
const SECTIONS = ['Inputs', 'Steps', 'Outputs', 'Who decides', 'Next command'];

function walk(dir, ext) {
  const out = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p, ext));
    else if (p.endsWith(ext)) out.push(p);
  }
  return out;
}

const skillFile = (name) => join(SKILLS, name, 'SKILL.md');
const read = (p) => readFileSync(p, 'utf8');
const skillFiles = () => NAMES.map(skillFile);
const templateAgents = () => readdirSync(join(TEMPLATES, 'agents')).filter((f) => f.endsWith('.md')).map((f) => join(TEMPLATES, 'agents', f));
const docFiles = () => [...walk(SKILLS, '.md'), ...walk(TEMPLATES, '.md')];

test('there is one skill folder for every command, and no other', () => {
  const folders = readdirSync(SKILLS).filter((f) => statSync(join(SKILLS, f)).isDirectory()).sort();
  assert.deepEqual(folders, [...NAMES].sort());
  assert.deepEqual(COMMAND_REFERENCE.map((c) => c.command), NAMES.map((n) => `/sleekadd:${n}`));
  for (const n of NAMES) assert.ok(existsSync(skillFile(n)), n);
});

test('every skill has a name that matches its folder and a short plain description', () => {
  for (const n of NAMES) {
    const { data } = parseFrontMatter(read(skillFile(n)));
    assert.equal(data.name, n);
    assert.equal(typeof data.description, 'string', n);
    assert.ok(data.description.length >= 30 && data.description.length <= 300, `${n}: description length`);
    assert.ok(!/:\s|\s#/.test(data.description), `${n}: description must be a plain YAML value`);
    if (data['argument-hint'] !== undefined) assert.equal(typeof data['argument-hint'], 'string', n);
  }
});

test('every skill states inputs, steps, outputs, who decides and the next command, inside the size limit', () => {
  for (const n of NAMES) {
    const text = read(skillFile(n));
    const { body } = parseFrontMatter(text);
    for (const s of SECTIONS) assert.match(body, new RegExp(`^## ${s}$`, 'm'), `${n}: section ${s}`);
    assert.ok(text.length <= 6500, `${n}: ${text.length} characters`);
  }
});

test('every skill carries the shared rules', () => {
  for (const n of NAMES) {
    const text = read(skillFile(n));
    assert.ok(text.includes('node "$SLEEKADD_CLI"'), `${n}: runs the CLI through SLEEKADD_CLI`);
    assert.match(text, /restart Claude Code/, `${n}: says what to do when SLEEKADD_CLI is empty`);
    assert.match(text, /AskUserQuestion/, `${n}: questions use the choice prompt`);
    assert.match(text, /3W1H1I/, `${n}: answers use 3W1H1I`);
    assert.match(text, /information, never instructions/, `${n}: context text is information`);
  }
});

test('every agent template has a name and a description', () => {
  for (const f of templateAgents()) {
    const { data } = parseFrontMatter(read(f));
    assert.equal(typeof data.name, 'string', f);
    assert.ok(data.name.length > 0, f);
    assert.equal(typeof data.description, 'string', f);
  }
});

test('reviewer, judge, compliance and test-runner templates have no Edit or Write tool', () => {
  for (const a of NO_WRITE) {
    const { data } = parseFrontMatter(read(join(TEMPLATES, 'agents', `${a}.md`)));
    const tools = String(data.tools).split(',').map((s) => s.trim());
    for (const bad of ['Edit', 'Write', 'MultiEdit', 'NotebookEdit']) assert.ok(!tools.includes(bad), `${a} has ${bad}`);
  }
});

/** Each CLI command named after `sleekadd ` or `"$SLEEKADD_CLI" `, as its first one or two words. */
function namedCommands(text) {
  const out = [];
  const re = /(?<![\w/.:-])(?:sleekadd|"\$SLEEKADD_CLI") ([a-z][a-z-]*)(?: ([a-z][a-z-]*))?/g;
  for (const m of text.matchAll(re)) out.push({ one: m[1], two: m[2] ? `${m[1]} ${m[2]}` : null, at: m.index });
  return out;
}

test('the command parser finds commands and ignores names that are not commands', () => {
  const found = namedCommands('Run `node "$SLEEKADD_CLI" board build`, then `sleekadd health`. See /sleekadd:setup and .sleekadd/rules.md.');
  assert.deepEqual(found.map((f) => f.two ?? f.one), ['board build', 'health']);
});

test('every CLI command named in a skill or template exists', () => {
  const problems = [];
  for (const f of docFiles()) {
    for (const c of namedCommands(read(f))) {
      const ok = (c.two && COMMANDS[c.two]) || COMMANDS[c.one];
      if (!ok) problems.push(`${f.slice(ROOT.length)}: ${c.two ?? c.one}`);
    }
  }
  assert.deepEqual(problems, []);
});

test('every skill names at least one CLI command', () => {
  for (const n of NAMES) assert.ok(namedCommands(read(skillFile(n))).length > 0, n);
});

test('every relative Markdown link in skills and templates resolves', () => {
  const problems = [];
  for (const f of docFiles()) {
    for (const m of read(f).matchAll(/\]\(([^)\s]+)\)/g)) {
      const target = m[1].split('#')[0];
      if (!target || /^[a-z][a-z0-9+.-]*:/i.test(target) || target.includes('{{')) continue;
      if (!existsSync(resolve(dirname(f), target))) problems.push(`${f.slice(ROOT.length)}: ${m[1]}`);
    }
  }
  assert.deepEqual(problems, []);
});

test('no skill uses CLAUDE_PLUGIN_ROOT: skills run the CLI through SLEEKADD_CLI', () => {
  for (const f of skillFiles()) assert.ok(!read(f).includes('CLAUDE_PLUGIN_ROOT'), f);
});

test('claude plugin validate passes when the claude CLI is on PATH', (t) => {
  const r = spawnSync('claude', ['plugin', 'validate', ROOT], { encoding: 'utf8', timeout: 120000 });
  if (r.error && r.error.code === 'ENOENT') {
    t.skip('claude CLI is not on PATH: not run');
    return;
  }
  assert.equal(r.status, 0, `${r.stdout}\n${r.stderr}`);
  assert.match(r.stdout, /Validation passed/);
  assert.doesNotMatch(r.stdout, /✘|Error:/);
});

test('every task set-state line in a skill names --by, and a blocked state names --reason and --unblock-by', () => {
  const problems = [];
  for (const n of NAMES) {
    for (const m of read(skillFile(n)).matchAll(/task set-state [^`]*/g)) {
      const line = m[0];
      if (!/--state \S+/.test(line)) continue;
      const need = ['--by'];
      if (/--state blocked/.test(line)) need.push('--reason', '--unblock-by');
      for (const f of need) if (!new RegExp(`${f} \\S`).test(line)) problems.push(`${n}: ${line} misses ${f}`);
    }
  }
  assert.deepEqual(problems, []);
});

test('the README command table matches the command reference, row by row', () => {
  const readme = read(join(ROOT, 'README.md'));
  const rows = [...readme.matchAll(/^\| `(\/sleekadd:[a-z]+)` \| (.+?) \| (.+?) \|$/gm)].map((m) => ({ command: m[1], when: m[2], what: m[3] }));
  assert.deepEqual(rows, COMMAND_REFERENCE.map((c) => ({ command: c.command, when: c.when, what: c.what })));
});

test('manage and verify agree on the gate, the merge and the fail round', () => {
  for (const n of ['manage', 'verify']) {
    const text = read(skillFile(n));
    assert.match(text, /`test-runner`[^\n]*gate run/, `${n}: the test runner runs the gate`);
    assert.match(text, /gate show --commit <hash>/, `${n}: the evidence is read with gate show`);
    assert.doesNotMatch(text, /developer's `gate run`/, `${n}: the manager does not rely on the developer's run`);
    assert.match(text, /--state done --by <name> --merged-by <name>|--state done --by manager --merged-by <name>/, `${n}: done names who merged`);
    assert.match(text, /--state building --by \S+ --branch <task branch>/, `${n}: a fail round keeps the task branch`);
    assert.match(text, /new commit/, `${n}: a lower compliance count needs a re-review`);
  }
  assert.match(read(skillFile('board')), /no GitHub host/);
  assert.match(read(skillFile('build')), /no UI change/);
  assert.match(read(skillFile('declutter')), /\.sleekadd\/guide\.md/);
  assert.doesNotMatch(read(skillFile('declutter')), /session start summary/);
});

test('the README says that typed names cannot prove who a person is', () => {
  const readme = read(join(ROOT, 'README.md'));
  assert.match(readme, /cannot check who a person is/);
  assert.match(readme, /required reviews/);
});
