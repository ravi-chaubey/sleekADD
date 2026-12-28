import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { AGENTS, READ_ONLY_AGENTS } from '../scripts/lib/config.mjs';
import { parseFrontMatter } from '../scripts/lib/frontmatter.mjs';
import { PACKS } from '../scripts/lib/compliance.mjs';

const T = fileURLToPath(new URL('../templates/', import.meta.url));
const read = (rel) => readFileSync(`${T}${rel}`, 'utf8');
const ALL = [...AGENTS, 'compliance'];
const ASKERS = ['manager', 'planner', 'architect', 'designer', 'release'];
const NO_WRITE = [...READ_ONLY_AGENTS, 'compliance'];
const CLI_LINE = 'node "$SLEEKADD_CLI"';
const tools = (data) => String(data.tools).split(',').map((s) => s.trim());
const count = (s, sub) => s.split(sub).length - 1;

test('there is one agent template for every agent, plus the compliance template', () => {
  for (const a of ALL) assert.ok(existsSync(`${T}agents/${a}.md`), a);
  const files = readdirSync(`${T}agents`).filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3)).sort();
  assert.deepEqual(files, [...ALL].sort());
});

test('each agent template has valid front matter: name, a one-line description, tools and the model placeholder', () => {
  for (const a of ALL) {
    const { data } = parseFrontMatter(read(`agents/${a}.md`));
    assert.equal(data.name, a === 'compliance' ? 'compliance-{{pack.id}}' : a);
    assert.equal(typeof data.description, 'string', a);
    assert.ok(data.description.length > 20 && data.description.length <= 200, a);
    assert.ok(!/:\s|\s#|^[\s"'[{>|*&!%@`-]/.test(data.description), `${a}: description must be a plain YAML value`);
    assert.match(data.description, /^Use /, `${a}: description says when to use it`);
    assert.equal(data.model, '{{model}}', a);
    assert.ok(tools(data).every((t) => /^[A-Z][A-Za-z]+$/.test(t)), a);
  }
});

test('reviewers, judges, compliance and the test runner cannot edit or write files', () => {
  for (const a of NO_WRITE) {
    const t = tools(parseFrontMatter(read(`agents/${a}.md`)).data);
    assert.deepEqual(t, ['Read', 'Grep', 'Glob', 'Bash'], a);
  }
  assert.deepEqual(tools(parseFrontMatter(read('agents/developer.md')).data), ['Read', 'Grep', 'Glob', 'Edit', 'Write', 'Bash']);
});

test('every agent template has the 3W1H1I, docs-first and keep-context-small sections and the effort line', () => {
  for (const a of ALL) {
    const body = parseFrontMatter(read(`agents/${a}.md`)).body;
    assert.ok(body.includes('## Answer format: 3W1H1I'), a);
    for (const w of ['**What:**', '**Why:**', '**Where:**', '**How:**', '**Impact:**']) assert.ok(body.includes(w), `${a}: ${w}`);
    assert.match(body, /blocked, say so in the first line and name who can unblock/i, a);
    assert.ok(body.includes('## Docs first') && body.includes('docs/okf/index.md'), a);
    assert.ok(body.includes('## Keep context small') && /never paste chat history/i.test(body), a);
    assert.ok(body.includes('## May') && body.includes('## Must not'), a);
    assert.ok(body.includes('Effort: {{effort}}'), a);
    assert.equal(count(body, CLI_LINE), 1, `${a}: the CLI path is explained once`);
    assert.ok(body.includes('{{#if knowledge.share}}') && body.includes('sleekadd lesson add'), a);
    assert.ok(body.length < 4500, `${a}: ${body.length} characters`);
  }
});

test('agents that ask people use the choice prompt with the recommended option first', () => {
  for (const a of ALL) {
    const body = read(`agents/${a}.md`);
    if (ASKERS.includes(a)) assert.match(body, /AskUserQuestion[^\n]*fixed options[^\n]*recommended[^\n]*first/, a);
    else assert.ok(!body.includes('AskUserQuestion'), a);
  }
});

test('the developer template holds the build rules', () => {
  const b = read('agents/developer.md');
  for (const s of ['tests first', '.sleekadd/rules.md', '.sleekadd/run.md', 'sleekadd proof mask', 'Never commit proof files',
    'Never merge', 'force-push', 'no fixed line limit', 'result', 'branch', 'commit', 'evidence', 'screenshots', 'test logs']) {
    assert.ok(b.toLowerCase().includes(s.toLowerCase()), s);
  }
});

test('the reviewer, judge, test-runner, release, deployer, manager and compliance templates hold their own rules', () => {
  for (const a of ['reviewer-correctness', 'reviewer-security', 'reviewer-maintainability']) {
    const b = read(`agents/${a}.md`);
    for (const s of ['file', 'line', 'failure case', 'severity', 'evidence', 'No findings', 'docs', 'proof']) assert.ok(b.includes(s), `${a}: ${s}`);
  }
  const sec = read('agents/reviewer-security.md');
  for (const s of ['OWASP Top 10', 'secrets', 'auth', 'input', 'dependencies']) assert.ok(sec.includes(s), s);
  assert.match(read('agents/final-judge.md'), /One proven bug counts/);
  assert.match(read('agents/final-judge.md'), /pass or fail/);
  assert.ok(read('agents/test-runner.md').includes('sleekadd gate run'));
  assert.match(read('agents/test-runner.md'), /real results only/i);
  assert.match(read('agents/release.md'), /rollback plan/);
  assert.match(read('agents/release.md'), /Never deploy/);
  assert.match(read('agents/deployer.md'), /recorded release approval/);
  for (const a of ['release', 'deployer']) assert.match(read(`agents/${a}.md`), /never hold deploy keys/i, a);
  const m = read('agents/manager.md');
  for (const c of ['manager claim', 'manager next', 'brief build', 'report check', 'gate run', 'qa record', 'task set-state', 'board build']) {
    assert.ok(m.includes(`sleekadd ${c}`), c);
  }
  assert.match(m, /silence/i);
  const c = read('agents/compliance.md');
  assert.ok(c.includes('{{pack.checklist}}') && c.includes('{{pack.name}}'));
  assert.match(c, /Never say that the product is "compliant"/);
  assert.ok(c.includes('task approve --kind compliance'));
});

test('each compliance pack is a short engineering checklist, not legal advice', () => {
  for (const p of PACKS) {
    const text = read(`compliance/${p.id}.md`);
    assert.ok(text.includes('This is a checklist for engineers, not legal advice.'), p.id);
    const items = text.split('\n').filter((l) => l.startsWith('- [ ] '));
    assert.ok(items.length >= 8 && items.length <= 12, `${p.id}: ${items.length} items`);
    assert.ok(!text.includes('{{'), p.id);
  }
});

test('the project and OKF templates exist and hold their required parts', () => {
  for (const f of ['run.md', 'setup.md', 'pull_request_template.md', 'CLAUDE.md', 'settings.json']) assert.ok(existsSync(`${T}project/${f}`), f);
  assert.ok(!existsSync(`${T}project/config.json`), 'config comes from defaultConfig');
  const s = JSON.parse(read('project/settings.json'));
  assert.deepEqual(s, {
    enabledPlugins: { 'sleekadd@sleekadd': true },
    extraKnownMarketplaces: { sleekadd: { source: { source: 'github', repo: 'ravi-chaubey/sleekADD' } } },
  });
  const pr = read('project/pull_request_template.md');
  for (const s2 of ['What', 'Why', 'Where', 'How', 'Impact', '## Proof', 'Screenshots', 'Test log', 'Server log', 'sleekadd proof mask', 'Never commit proof files']) {
    assert.ok(pr.includes(s2), s2);
  }
  const run = read('project/run.md');
  for (const s2 of ['emulator -avd', 'adb install', 'adb exec-out screencap -p', 'xcrun simctl boot', 'xcrun simctl install booted', 'xcrun simctl io booted screenshot']) {
    assert.ok(run.includes(s2), s2);
  }
  const claude = read('project/CLAUDE.md');
  for (const s2 of ['.sleekadd/rules.md', '.sleekadd/guide.md', 'docs/okf/index.md', '3W1H1I']) assert.ok(claude.includes(s2), s2);
  assert.ok(claude.length < 1200);
  for (const f of ['index.md', 'architecture.md', 'decision.md']) {
    const { data, body } = parseFrontMatter(read(`okf/${f}`));
    assert.ok(data.title && data.type && data.updated, f);
    if (f === 'architecture.md') for (const h of ['Context', 'Decision', 'Components', 'Data', 'Interfaces', 'Risks']) assert.ok(body.includes(`## ${h}`), h);
    if (f === 'decision.md') for (const h of ['What', 'Why', 'Where', 'How', 'Impact']) assert.ok(body.includes(`## ${h}`), h);
  }
});

test('no template uses CLAUDE_PLUGIN_ROOT: it is not set inside project agents', () => {
  const walk = (dir) => readdirSync(`${T}${dir}`, { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? walk(`${dir}${e.name}/`) : [`${dir}${e.name}`]));
  for (const f of walk('')) assert.ok(!read(f).includes('CLAUDE_PLUGIN_ROOT'), f);
  assert.ok(read('agents/architect.md').includes('.sleekadd/templates/decision.md'));
});

test('read-only agents check that the doc was updated; they do not update it', () => {
  for (const a of NO_WRITE) {
    const b = read(`agents/${a}.md`);
    assert.ok(!b.includes('update the doc'), a);
    assert.ok(b.includes('check that the doc was updated in the same pull request'), a);
  }
  for (const a of ALL.filter((x) => !NO_WRITE.includes(x))) assert.ok(read(`agents/${a}.md`).includes('update the doc'), a);
});

test('the dry rule extracts shared code at the third copy', () => {
  const dry = JSON.parse(read('practices/catalog.json')).practices.find((p) => p.id === 'dry');
  assert.ok(dry.rule.includes('Extract shared code when a third copy appears.'));
});

test('the final judge states the pass rule plainly', () => {
  const j = read('agents/final-judge.md');
  assert.match(j, /\*\*Fail\*\* when any confirmed finding breaks a done criterion/);
  assert.match(j, /\*\*Fail\*\* when any confirmed finding is high severity/);
  assert.match(j, /\*\*Pass with notes\*\* when every confirmed finding is low severity and breaks no done criterion/);
});

test('the manager and test runner agree on the gate: the test runner runs it, the manager reads it', () => {
  assert.match(read('agents/test-runner.md'), /sleekadd gate show --commit/);
  const m = read('agents/manager.md');
  assert.match(m, /test runner runs the real tests with `sleekadd gate run`/);
  assert.match(m, /Do not run the gate yourself/);
  assert.match(m, /--merged-by <name>/);
  assert.match(m, /--state building --branch <task branch>/);
  assert.match(read('agents/developer.md'), /no UI change/);
});
