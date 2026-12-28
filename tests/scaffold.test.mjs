import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, symlinkSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { AGENTS, READ_ONLY_AGENTS, validateConfig } from '../scripts/lib/config.mjs';
import { parseFrontMatter } from '../scripts/lib/frontmatter.mjs';
import { render, planScaffold, writeScaffold, scaffoldInputs, CLAUDE_START, CLAUDE_END } from '../scripts/lib/scaffold.mjs';
import { health } from '../scripts/lib/health.mjs';
import { buildGuide } from '../scripts/lib/guide.mjs';
import { writeText, writeJson } from './helpers.mjs';

const CLI = fileURLToPath(new URL('../scripts/cli.mjs', import.meta.url));
const ROOT = mkdtempSync(join(tmpdir(), 'sleekadd-scaffold-'));
const NOW = new Date('2026-03-04T10:00:00Z');
const g = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const hasClaude = spawnSync('claude', ['--version'], { encoding: 'utf8' }).status === 0;

const ANSWERS = {
  project: { name: 'Shop', description: 'An online shop for books' },
  teams: [{ id: 'web', name: 'Web' }],
  commands: { test: 'npm test', lint: 'npm run lint', format: 'npm run format', run: 'npm run dev' },
  models: { developer: { model: 'opus', effort: 'high' }, 'test-runner': { model: 'haiku', effort: 'low' } },
  approvers: { design: 'Asha', highRisk: 'Ravi', release: 'Ravi' },
  release: { gitops: true, pipeline: 'GitHub Actions', secretStore: 'GitHub Actions secrets' },
  communication: { medium: 'Slack', connections: ['Slack', 'GitHub'] },
  knowledge: { share: true },
  architecture: 'monolith', domain: 'health', regions: ['US'], dataKinds: ['health'], public: false,
};

/** A small web app repo with git. */
function repo(name = 'r') {
  const dir = mkdtempSync(join(ROOT, `${name}-`));
  g(dir, 'init', '-q');
  g(dir, 'config', 'user.name', 'Asha');
  g(dir, 'config', 'user.email', 'asha@example.invalid');
  writeJson(dir, 'package.json', { name: 'shop', scripts: { test: 'node --test', dev: 'vite' }, dependencies: { react: '1' } });
  return dir;
}

function plan(dir, answers = ANSWERS, extra = {}) {
  const inputs = scaffoldInputs(answers, dir);
  return planScaffold(inputs.config, dir, { ...inputs.options, now: NOW, ...extra });
}

const byPath = (p) => Object.fromEntries(p.map((e) => [e.path, e]));
const tools = (text) => String(parseFrontMatter(text).data.tools).split(',').map((s) => s.trim());

test('render fills placeholders and simple conditionals, and refuses a missing value', () => {
  assert.equal(render('Hi {{a.b}} and {{c}}', { a: { b: 'x' }, c: 2 }), 'Hi x and 2');
  assert.equal(render('A\n{{#if on}}\nyes\n{{/if}}\nB', { on: true }), 'A\nyes\nB');
  assert.equal(render('A\n{{#if on}}\nyes\n{{/if}}\nB', { on: false }), 'A\nB');
  assert.equal(render('{{v}}', { v: '{{w}}', w: 'no' }), '{{w}}', 'values are not rendered again');
  assert.throws(() => render('{{missing.key}}', {}), /missing\.key/);
  assert.throws(() => render('{{obj}}', { obj: { a: 1 } }), /obj/);
});

test('the plan lists every file once, with its content', () => {
  const dir = repo();
  const p = plan(dir);
  const paths = p.map((e) => e.path);
  assert.equal(new Set(paths).size, paths.length);
  for (const f of ['.sleekadd/config.json', '.sleekadd/rules.md', '.sleekadd/run.md', '.sleekadd/setup.md', '.sleekadd/guide.md',
    '.claude/settings.json', '.github/pull_request_template.md', 'docs/okf/index.md', 'docs/okf/architecture.md', 'CLAUDE.md',
    ...AGENTS.map((a) => `.claude/agents/${a}.md`), '.claude/agents/compliance-hipaa.md', '.claude/agents/compliance-health-data.md']) {
    assert.ok(paths.includes(f), f);
  }
  for (const e of p) {
    assert.equal(e.exists, false, e.path);
    assert.equal(e.same, false, e.path);
    assert.ok(e.content.length > 0, e.path);
    assert.ok(!e.content.includes('{{'), `${e.path} has an unfilled placeholder`);
  }
  validateConfig(JSON.parse(byPath(p)['.sleekadd/config.json'].content));
});

test('the scaffold writes every agent with the model and effort from the table', () => {
  const dir = repo();
  const p = plan(dir);
  const { written, skipped } = writeScaffold(p, dir);
  assert.equal(skipped.length, 0);
  assert.equal(written.length, p.length);
  const cfg = JSON.parse(readFileSync(join(dir, '.sleekadd/config.json'), 'utf8'));
  for (const a of AGENTS) {
    const text = readFileSync(join(dir, `.claude/agents/${a}.md`), 'utf8');
    const { data, body } = parseFrontMatter(text);
    assert.equal(data.name, a);
    assert.equal(data.model, cfg.models[a].model, a);
    assert.ok(body.includes(`Effort: ${cfg.models[a].effort}`), a);
    assert.ok(body.includes('**What:**') && body.includes('## Docs first'), a);
    assert.ok(body.includes('Shop'), `${a} names the project`);
    assert.ok(text.length < 5000, `${a}: ${text.length}`);
  }
  assert.equal(parseFrontMatter(readFileSync(join(dir, '.claude/agents/developer.md'), 'utf8')).data.model, 'opus');
  assert.match(readFileSync(join(dir, '.claude/agents/developer.md'), 'utf8'), /Effort: high/);
  assert.match(readFileSync(join(dir, '.claude/agents/manager.md'), 'utf8'), /sleekadd lesson add/);
});

test('reviewers, judges, compliance and the test runner get no Edit or Write tool', () => {
  const dir = repo();
  const p = byPath(plan(dir));
  for (const a of [...READ_ONLY_AGENTS, 'compliance-hipaa', 'compliance-health-data']) {
    const t = tools(p[`.claude/agents/${a}.md`].content);
    assert.ok(!t.includes('Edit') && !t.includes('Write'), a);
  }
  const hipaa = p['.claude/agents/compliance-hipaa.md'].content;
  assert.match(hipaa, /HIPAA/);
  assert.match(hipaa, /not legal advice/);
  assert.match(hipaa, /- \[ \] /);
  assert.equal(parseFrontMatter(hipaa).data.name, 'compliance-hipaa');
});

test('knowledge sharing off leaves the lessons section out', () => {
  const dir = repo();
  const p = byPath(plan(dir, { ...ANSWERS, knowledge: { share: false } }));
  assert.ok(!p['.claude/agents/developer.md'].content.includes('sleekadd lesson add'));
});

test('an existing file is not overwritten unless it is named', () => {
  const dir = repo();
  writeText(dir, '.sleekadd/rules.md', '# Our own rules\n');
  const p = plan(dir);
  const rules = byPath(p)['.sleekadd/rules.md'];
  assert.equal(rules.exists, true);
  assert.equal(rules.same, false);
  const r1 = writeScaffold(p, dir);
  assert.ok(r1.skipped.includes('.sleekadd/rules.md'));
  assert.equal(readFileSync(join(dir, '.sleekadd/rules.md'), 'utf8'), '# Our own rules\n');
  const r2 = writeScaffold(plan(dir), dir, { overwrite: ['.sleekadd/rules.md'] });
  assert.deepEqual(r2.written, ['.sleekadd/rules.md']);
  assert.match(readFileSync(join(dir, '.sleekadd/rules.md'), 'utf8'), /Engineering rules/);
  const again = plan(dir);
  assert.ok(again.every((e) => e.exists && e.same), 'a second plan finds every file the same');
  assert.deepEqual(writeScaffold(again, dir).written, []);
});

test('only writes the named files, and unknown names are refused', () => {
  const dir = repo();
  const r = writeScaffold(plan(dir), dir, { only: ['.sleekadd/run.md'] });
  assert.deepEqual(r.written, ['.sleekadd/run.md']);
  assert.ok(!existsSync(join(dir, '.sleekadd/rules.md')));
  assert.throws(() => writeScaffold(plan(dir), dir, { only: ['nope.md'] }), /nope\.md/);
  assert.throws(() => writeScaffold(plan(dir), dir, { overwrite: ['nope.md'] }), /nope\.md/);
});

test('paths outside the repository are refused', () => {
  const dir = repo();
  for (const path of ['../evil.md', '/tmp/evil.md', 'a/../../evil.md', '.git/config']) {
    assert.throws(() => writeScaffold([{ path, content: 'x', exists: false, same: false }], dir), /outside|refused/i, path);
  }
  const out = mkdtempSync(join(ROOT, 'out-'));
  symlinkSync(out, join(dir, 'docs'));
  assert.throws(() => writeScaffold([{ path: 'docs/okf/index.md', content: 'x', exists: false, same: false }], dir), /outside|refused/i);
  assert.ok(!existsSync(join(out, 'okf')));
});

test('settings.json is merged into an existing file and keeps its other keys', () => {
  const dir = repo();
  writeJson(dir, '.claude/settings.json', {
    permissions: { allow: ['Bash(npm test)'] }, enabledPlugins: { 'other@market': true }, env: { A: '1' },
  });
  const e = byPath(plan(dir))['.claude/settings.json'];
  assert.equal(e.exists, true);
  const merged = JSON.parse(e.content);
  assert.deepEqual(merged.permissions, { allow: ['Bash(npm test)'] });
  assert.deepEqual(merged.env, { A: '1' });
  assert.deepEqual(merged.enabledPlugins, { 'other@market': true, 'sleekadd@sleekadd': true });
  assert.deepEqual(merged.extraKnownMarketplaces.sleekadd.source, { source: 'github', repo: 'ravi-chaubey/sleekADD' });
  writeScaffold(plan(dir), dir, { overwrite: ['.claude/settings.json'] });
  assert.equal(byPath(plan(dir))['.claude/settings.json'].same, true);
});

test('CLAUDE.md gets a block between markers, and a second run replaces only the block', () => {
  const dir = repo();
  writeText(dir, 'CLAUDE.md', '# Team notes\n\nUse tabs.\n');
  const e = byPath(plan(dir))['CLAUDE.md'];
  assert.equal(e.exists, true);
  assert.ok(e.content.startsWith('# Team notes\n\nUse tabs.\n'));
  assert.ok(e.content.includes(CLAUDE_START) && e.content.includes(CLAUDE_END));
  writeScaffold(plan(dir), dir, { overwrite: ['CLAUDE.md'] });
  const first = readFileSync(join(dir, 'CLAUDE.md'), 'utf8');
  writeFileSync(join(dir, 'CLAUDE.md'), `${first}\n## Added later\n`);
  const next = byPath(plan(dir, { ...ANSWERS, project: { name: 'Bookshop' } }))['CLAUDE.md'].content;
  assert.ok(next.startsWith('# Team notes\n\nUse tabs.\n') && next.endsWith('\n## Added later\n'));
  assert.equal(next.split(CLAUDE_START).length, 2, 'one block only');
  assert.match(next, /Bookshop/);
  writeText(dir, 'CLAUDE.md', `x\n${CLAUDE_START}\nno end\n`);
  assert.throws(() => plan(dir), /sleekadd:end/);
});

test('a fresh CLAUDE.md is only the block', () => {
  const dir = repo();
  const c = byPath(plan(dir))['CLAUDE.md'].content;
  assert.ok(c.startsWith(CLAUDE_START) && c.trimEnd().endsWith(CLAUDE_END));
});

test('setup.md holds the answers, the tools to connect and the release rules; the public warning only when public', () => {
  const dir = repo();
  const s = byPath(plan(dir))['.sleekadd/setup.md'].content;
  for (const x of ['Shop', 'Slack', '- [ ] GitHub', 'GitHub Actions secrets', 'Agents never hold deploy keys', 'monolith', 'hipaa',
    'not legal advice', 'health', 'US']) assert.ok(s.includes(x), x);
  assert.ok(!/public/i.test(s.match(/^.*Warning.*$/m)?.[0] || ''));
  const pub = byPath(plan(dir, { ...ANSWERS, public: true }))['.sleekadd/setup.md'].content;
  assert.match(pub, /Warning: this repository is public/);
});

test('run.md has sections only for the detected platforms', () => {
  const dir = repo();
  const web = byPath(plan(dir))['.sleekadd/run.md'].content;
  assert.ok(web.includes('## Web') && web.includes('npm run dev'));
  assert.ok(!web.includes('## Android') && !web.includes('## iOS'));
  const mobile = byPath(plan(dir, ANSWERS, { detected: { platforms: ['android', 'ios'], frameworks: [], commands: {} } }))['.sleekadd/run.md'].content;
  assert.ok(mobile.includes('## Android') && mobile.includes('adb exec-out screencap -p'));
  assert.ok(mobile.includes('## iOS') && mobile.includes('xcrun simctl io booted screenshot'));
  assert.ok(!mobile.includes('## Web'));
});

test('explicit practices and packs win over the picked ones', () => {
  const dir = repo();
  const p = byPath(plan(dir, { ...ANSWERS, practices: ['tdd', 'kiss'], packs: ['gdpr'] }));
  const rules = p['.sleekadd/rules.md'].content;
  assert.ok(rules.includes('## Tests first (TDD)') && !rules.includes('## SOLID'));
  assert.ok(p['.claude/agents/compliance-gdpr.md'] && !p['.claude/agents/compliance-hipaa.md']);
  assert.throws(() => plan(dir, { ...ANSWERS, practices: ['nope'] }), /nope/);
  assert.throws(() => plan(dir, { ...ANSWERS, packs: ['nope'] }), /nope/);
});

test('the guide in the plan lists the rendered agents, compliance agents too', () => {
  const dir = repo();
  const guide = byPath(plan(dir))['.sleekadd/guide.md'].content;
  for (const a of [...AGENTS, 'compliance-hipaa']) assert.ok(guide.includes(`| ${a} |`), a);
  assert.ok(!guide.includes('No agent file yet'));
  writeScaffold(plan(dir), dir);
  const cfg = JSON.parse(readFileSync(join(dir, '.sleekadd/config.json'), 'utf8'));
  assert.equal(buildGuide(dir, cfg), readFileSync(join(dir, '.sleekadd/guide.md'), 'utf8'), 'guide build gives the same guide');
});

test('health passes on a freshly scaffolded project, except for the context branch', () => {
  const dir = repo();
  writeScaffold(plan(dir), dir);
  const plugin = mkdtempSync(join(ROOT, 'plugin-'));
  writeJson(plugin, 'hooks/hooks.json', { hooks: { SessionStart: [{}], PreToolUse: [{}], Stop: [{}] } });
  const list = health(dir, { pluginRoot: plugin, timeoutMs: 2000, cliPath: CLI });
  for (const c of list) {
    if (c.check === 'context-branch') continue;
    assert.equal(c.status, 'pass', `${c.check}: ${c.detail}`);
  }
});

test('the rendered agents pass claude plugin validate', { skip: !hasClaude && 'claude is not on PATH' }, () => {
  const dir = repo();
  writeScaffold(plan(dir), dir);
  const pv = mkdtempSync(join(ROOT, 'pv-'));
  writeJson(pv, '.claude-plugin/plugin.json', { name: 'scaffold-check', version: '0.0.1', description: 'Checks rendered agents', author: { name: 'test' }, license: 'Apache-2.0' });
  cpSync(join(dir, '.claude/agents'), join(pv, 'agents'), { recursive: true });
  const r = spawnSync('claude', ['plugin', 'validate', '--strict', '--json', pv], { encoding: 'utf8', timeout: 60000 });
  const report = JSON.parse(r.stdout);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(report.success, true);
});

test('CLI: scaffold plan shows NEW, SAME and CHANGED; scaffold write writes only after naming', () => {
  const dir = repo();
  const answers = join(ROOT, `answers-${Date.now()}.json`);
  writeFileSync(answers, JSON.stringify(ANSWERS));
  const run = (...args) => spawnSync(process.execPath, [CLI, ...args, '--repo', dir], { encoding: 'utf8' });
  let r = run('scaffold', 'plan', '--answers', answers, '--json');
  assert.equal(r.status, 0, r.stderr);
  const list = JSON.parse(r.stdout);
  assert.ok(list.length > 15 && list.every((e) => e.status === 'NEW'));
  r = run('scaffold', 'plan', '--answers', answers);
  assert.match(r.stdout, /^NEW +\.sleekadd\/config\.json/m);
  r = run('scaffold', 'write', '--answers', answers, '--only', '.sleekadd/rules.md,.sleekadd/run.md');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Wrote 2 files/);
  writeFileSync(join(dir, '.sleekadd/run.md'), '# Run\n\nmine\n');
  r = run('scaffold', 'plan', '--answers', answers);
  assert.match(r.stdout, /^SAME +\.sleekadd\/rules\.md/m);
  assert.match(r.stdout, /^CHANGED +\.sleekadd\/run\.md +\(\+\d+ -\d+ lines\)/m);
  r = run('scaffold', 'write', '--answers', answers);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Skipped .*\.sleekadd\/run\.md/);
  assert.equal(readFileSync(join(dir, '.sleekadd/run.md'), 'utf8'), '# Run\n\nmine\n');
  r = run('scaffold', 'write', '--answers', answers, '--overwrite', '.sleekadd/run.md');
  assert.match(readFileSync(join(dir, '.sleekadd/run.md'), 'utf8'), /npm run dev/);
  r = run('scaffold', 'plan');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /--answers/);
  const bad = join(ROOT, 'bad.json');
  writeFileSync(bad, '[1]');
  r = run('scaffold', 'plan', '--answers', bad);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /object/);
});

test('detected commands fill answers that leave them out', () => {
  const dir = repo();
  const { config } = scaffoldInputs({ project: { name: 'Shop' }, teams: [{ id: 'web', name: 'Web' }] }, dir);
  assert.equal(config.commands.test, 'npm test');
  assert.equal(config.commands.run, 'npm run dev');
  const own = scaffoldInputs({ ...ANSWERS, commands: { test: 'vitest' } }, dir).config;
  assert.equal(own.commands.test, 'vitest');
});

test('scaffold writes the decision template into the project for the architect', () => {
  const dir = repo();
  const p = byPath(plan(dir));
  const d = p['.sleekadd/templates/decision.md'];
  assert.ok(d, 'decision template in the plan');
  assert.equal(d.content, readFileSync(fileURLToPath(new URL('../templates/okf/decision.md', import.meta.url)), 'utf8'));
  assert.ok(p['.claude/agents/architect.md'].content.includes('.sleekadd/templates/decision.md'));
  for (const e of Object.values(p)) assert.ok(!e.content.includes('CLAUDE_PLUGIN_ROOT'), e.path);
});

test('a team can add its own compliance pack in .sleekadd/compliance/<id>.md', () => {
  const dir = repo();
  writeText(dir, '.sleekadd/compliance/iso-27001.md', '# ISO 27001\n\nThis is a checklist for engineers, not legal advice.\n\n- [ ] Keep an asset list.\n- [ ] Log access to customer data.\n');
  const p = byPath(plan(dir, { ...ANSWERS, packs: ['gdpr', 'iso-27001'] }));
  const agent = p['.claude/agents/compliance-iso-27001.md'];
  assert.ok(agent, 'team pack agent');
  assert.ok(agent.content.includes('- [ ] Log access to customer data.'));
  assert.ok(agent.content.includes('ISO 27001'));
  assert.equal(parseFrontMatter(agent.content).data.name, 'compliance-iso-27001');
  assert.ok(p['.sleekadd/setup.md'].content.includes('`iso-27001`'));
  assert.ok(p['.sleekadd/guide.md'].content.includes('compliance-iso-27001'));
  assert.ok(p['.claude/agents/compliance-gdpr.md']);
  // Unknown and unsafe ids are refused.
  assert.throws(() => plan(dir, { ...ANSWERS, packs: ['missing-pack'] }), /missing-pack/);
  assert.throws(() => plan(dir, { ...ANSWERS, packs: ['../x'] }), /\.\.\/x/);
  assert.throws(() => plan(dir, { ...ANSWERS, packs: ['Bad_ID'] }), /Bad_ID/);
  // A pack file that is a link is refused.
  const outside = mkdtempSync(join(ROOT, 'outside-'));
  writeFileSync(join(outside, 'x.md'), '# X\n\n- [ ] item\n');
  symlinkSync(join(outside, 'x.md'), join(dir, '.sleekadd/compliance/linked.md'));
  assert.throws(() => plan(dir, { ...ANSWERS, packs: ['linked'] }), /link/);
  // A linked compliance folder is refused too.
  const dir2 = repo();
  mkdirSync(join(dir2, '.sleekadd'), { recursive: true });
  writeText(outside, 'compliance/evil.md', '# Evil\n\n- [ ] item\n');
  symlinkSync(join(outside, 'compliance'), join(dir2, '.sleekadd/compliance'));
  assert.throws(() => plan(dir2, { ...ANSWERS, packs: ['evil'] }), /link/);
});

test('a project name with comment markers or a new line cannot break the CLAUDE.md block', () => {
  const dir = repo();
  const p = byPath(plan(dir, { ...ANSWERS, project: { name: 'Shop <!-- x --> end -->', description: 'd' } }));
  const claude = p['CLAUDE.md'].content;
  assert.equal(claude.split('<!--').length - 1, 2, 'only the two markers');
  assert.equal(claude.split('-->').length - 1, 2, 'only the two markers');
  assert.ok(claude.startsWith(CLAUDE_START) && claude.trimEnd().endsWith(CLAUDE_END));
  assert.throws(() => plan(dir, { ...ANSWERS, project: { name: 'Shop\nEvil', description: 'd' } }), /new line/i);
});

test('scaffold refuses unknown top-level answer keys and lists the allowed keys', () => {
  const dir = repo();
  assert.throws(() => scaffoldInputs({ ...ANSWERS, projectName: 'Shop', team: [] }, dir), (e) => {
    assert.match(e.message, /projectName/);
    assert.match(e.message, /team\b/);
    for (const k of ['project', 'teams', 'commands', 'packs', 'practices', 'architecture', 'domain']) assert.match(e.message, new RegExp(k));
    return true;
  });
  const answers = join(ROOT, `unknown-${Date.now()}.json`);
  writeFileSync(answers, JSON.stringify({ ...ANSWERS, colour: 'blue' }));
  for (const cmd of ['plan', 'write']) {
    const r = spawnSync(process.execPath, [CLI, 'scaffold', cmd, '--answers', answers, '--repo', dir], { encoding: 'utf8' });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /colour/);
    assert.match(r.stderr, /Allowed keys/);
  }
  assert.equal(existsSync(join(dir, '.sleekadd/config.json')), false);
});

test('config.json stores packs, practices and architecture, and scaffold restores a compliance agent from it', () => {
  const dir = repo();
  const answers = join(ROOT, `restore-${Date.now()}.json`);
  writeFileSync(answers, JSON.stringify(ANSWERS));
  const run = (...args) => spawnSync(process.execPath, [CLI, ...args, '--repo', dir], { encoding: 'utf8' });
  let r = run('scaffold', 'write', '--answers', answers);
  assert.equal(r.status, 0, r.stderr);
  const cfg = JSON.parse(readFileSync(join(dir, '.sleekadd/config.json'), 'utf8'));
  assert.ok(cfg.packs.includes('hipaa'), JSON.stringify(cfg.packs));
  assert.ok(cfg.practices.includes('tdd'));
  assert.equal(cfg.architecture, 'monolith');
  assert.doesNotThrow(() => validateConfig(cfg));
  const agent = join(dir, '.claude/agents/compliance-hipaa.md');
  const text = readFileSync(agent, 'utf8');
  execFileSync('rm', [agent]);
  r = spawnSync(process.execPath, [CLI, 'scaffold', 'write', '--answers', '.sleekadd/config.json', '--only', '.claude/agents/compliance-hipaa.md', '--repo', dir], { encoding: 'utf8', cwd: dir });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(readFileSync(agent, 'utf8'), text);
  r = spawnSync(process.execPath, [CLI, 'scaffold', 'plan', '--answers', '.sleekadd/config.json', '--json', '--repo', dir], { encoding: 'utf8', cwd: dir });
  assert.equal(r.status, 0, r.stderr);
  const st = Object.fromEntries(JSON.parse(r.stdout).map((e) => [e.path, e.status]));
  assert.equal(st['.sleekadd/config.json'], 'SAME');
  assert.equal(st['.sleekadd/rules.md'], 'SAME');
});

test('validateConfig checks the optional packs, practices and architecture fields', () => {
  const base = { ...JSON.parse(JSON.stringify(scaffoldInputs(ANSWERS, repo()).config)) };
  assert.doesNotThrow(() => validateConfig({ ...base, packs: ['gdpr'], practices: ['tdd'], architecture: '' }));
  assert.throws(() => validateConfig({ ...base, packs: ['../x'] }), /packs/);
  assert.throws(() => validateConfig({ ...base, practices: 'tdd' }), /practices/);
  assert.throws(() => validateConfig({ ...base, architecture: 'serverless' }), /architecture/);
});
