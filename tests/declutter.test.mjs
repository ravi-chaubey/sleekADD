import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { defaultConfig } from '../scripts/lib/config.mjs';
import { formatFrontMatter } from '../scripts/lib/frontmatter.mjs';
import { addLesson } from '../scripts/lib/lessons.mjs';
import { planDeclutter, applyDeclutter, START_BUDGETS } from '../scripts/lib/declutter.mjs';
import { tmpContext, writeText, writeJson } from './helpers.mjs';

const CLI = fileURLToPath(new URL('../scripts/cli.mjs', import.meta.url));
const NOW = '2026-03-01T09:00:00.000Z';
const config = () => defaultConfig({ project: { name: 'Shop' }, teams: [{ id: 'web', name: 'Web' }, { id: 'api', name: 'API' }], commands: { test: 'npm test' } });

function snapshot(dir) {
  const out = [];
  const walk = (abs, rel) => {
    for (const e of readdirSync(abs, { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(join(abs, e.name), r);
      else out.push(`${r} ${statSync(join(abs, e.name)).mtimeMs} ${readFileSync(join(abs, e.name), 'utf8').length}`);
    }
  };
  walk(dir, '');
  return out.sort().join('\n');
}

function handoff(dir, team, i, extra = {}) {
  const day = String(i).padStart(2, '0');
  return writeText(dir, `teams/${team}/handoffs/2026-01-${day}T10-00-t${i}.md`, formatFrontMatter({
    task: `t${i}`, team, author: 'Asha', status: 'complete', commit: 'abc1234def', date: `2026-01-${day}T10:00:00.000Z`, ...extra,
  }, `## Summary (3W1H1I)\n\nWork on t${i}.\n`));
}

function world() {
  const repo = mkdtempSync(join(tmpdir(), 'sleekadd-decl-'));
  writeJson(repo, '.sleekadd/config.json', config());
  writeText(repo, 'CLAUDE.md', `# Notes\n\n${'x'.repeat(4100)}\n`);
  writeText(repo, '.claude/agents/developer.md', '---\nname: developer\n---\nShort.\n');
  writeText(repo, '.sleekadd/rules.md', '# Rules\n\n- Always run the gate before a push.\n');
  writeText(repo, '.sleekadd/guide.md', '# Guide\n');
  writeText(repo, 'src/big.js', 'y'.repeat(50000));
  const ctx = tmpContext();
  for (let i = 1; i <= 7; i++) handoff(ctx, 'web', i, i === 1 ? { title: 'First\nline | two' } : {});
  for (let i = 1; i <= 3; i++) handoff(ctx, 'api', i);
  writeText(ctx, 'teams/web/status.md', `# Web status\n\n${'s'.repeat(3100)}\n`);
  writeText(ctx, 'teams/api/status.md', '# API status\n\nFine.\n');
  const merged = addLesson(ctx, { team: 'web', title: 'Gate first', rule: 'Always run the gate  before a push.', by: 'Asha', now: NOW });
  const kept = addLesson(ctx, { team: 'api', title: 'Other', rule: 'Mock the clock in tests.', by: 'Ben', now: NOW });
  return { repo, ctx, merged, kept };
}

test('the plan lists start files with their budget and marks the ones over it', () => {
  const { repo, ctx } = world();
  const plan = planDeclutter(repo, ctx, config());
  const claude = plan.startFiles.find((f) => f.path === 'CLAUDE.md');
  assert.equal(claude.budget, START_BUDGETS.claude);
  assert.equal(claude.over, true);
  assert.ok(claude.chars > 4000);
  const dev = plan.startFiles.find((f) => f.path === '.claude/agents/developer.md');
  assert.deepEqual([dev.budget, dev.over], [START_BUDGETS.agent, false]);
  assert.equal(plan.startFiles.find((f) => f.path === '.sleekadd/rules.md').budget, START_BUDGETS.rules);
  assert.equal(plan.startFiles.find((f) => f.path === '.sleekadd/guide.md').budget, START_BUDGETS.guide);
  assert.deepEqual(plan.summaryOver.map((s) => s.path), ['teams/web/status.md']);
  assert.ok(plan.largeMainFiles.some((f) => f.path === 'CLAUDE.md' && f.suggestion));
});

test('the plan keeps the newest five handoffs per team and finds lessons merged into rules', () => {
  const { repo, ctx, merged } = world();
  const plan = planDeclutter(repo, ctx, config());
  assert.deepEqual(plan.oldHandoffs.map((h) => h.path), [
    'teams/web/handoffs/2026-01-01T10-00-t1.md', 'teams/web/handoffs/2026-01-02T10-00-t2.md',
  ]);
  assert.deepEqual(plan.mergedLessons.map((l) => l.path), [merged.path]);
  const fewer = planDeclutter(repo, ctx, defaultConfig({ ...config(), budget: { keepHandoffs: 2 } }));
  assert.equal(fewer.oldHandoffs.length, 6);
});

test('apply removes old files, writes one archive line each and never touches main', () => {
  const { repo, ctx, merged, kept } = world();
  const before = snapshot(repo);
  const plan = planDeclutter(repo, ctx, config());
  const r = applyDeclutter(plan, ctx, { now: NOW, commit: '0123456789abcdef' });
  assert.equal(snapshot(repo), before);
  assert.deepEqual(r.removed.sort(), [...plan.oldHandoffs.map((h) => h.path), merged.path].sort());
  assert.deepEqual(r.changed, ['teams/web/archive.md']);
  const remaining = readdirSync(join(ctx, 'teams/web/handoffs')).sort();
  assert.deepEqual(remaining, ['03', '04', '05', '06', '07'].map((d, i) => `2026-01-${d}T10-00-t${i + 3}.md`));
  assert.equal(readdirSync(join(ctx, 'teams/api/handoffs')).length, 3);
  assert.ok(existsSync(join(ctx, kept.path)));
  assert.ok(!existsSync(join(ctx, merged.path)));
  const lines = readFileSync(join(ctx, 'teams/web/archive.md'), 'utf8').split('\n').filter((l) => l.startsWith('- '));
  assert.equal(lines.length, 3);
  assert.equal(lines[0], '- 2026-03-01 teams/web/handoffs/2026-01-01T10-00-t1.md: First line \\| two (commit 0123456)');
  assert.equal(lines[1], '- 2026-03-01 teams/web/handoffs/2026-01-02T10-00-t2.md: Handoff t2, complete (commit 0123456)');
  assert.match(lines[2], /^- 2026-03-01 teams\/web\/lessons\/.*: Lesson: Gate first \(commit 0123456\)$/);
  // A second run adds lines; it never rewrites earlier ones.
  handoff(ctx, 'web', 8);
  applyDeclutter(planDeclutter(repo, ctx, config()), ctx, { now: NOW, commit: null });
  const again = readFileSync(join(ctx, 'teams/web/archive.md'), 'utf8').split('\n').filter((l) => l.startsWith('- '));
  assert.equal(again.length, 4);
  assert.match(again[3], /t3\.md: Handoff t3, complete \(commit unknown\)$/);
});

test('apply refuses a path outside the old handoffs and lessons', () => {
  const { ctx } = world();
  for (const path of ['../x.md', 'teams/web/status.md', 'plan/tasks/t1.json', 'teams/web/handoffs/../status.md']) {
    assert.throws(() => applyDeclutter({ oldHandoffs: [{ team: 'web', path, title: 'x' }], mergedLessons: [] }, ctx, { now: NOW }), /Refused/);
  }
  assert.ok(existsSync(join(ctx, 'teams/web/status.md')));
});

test('sleekadd declutter shows the plan, and changes files only with --apply', () => {
  const { repo, ctx } = world();
  const before = snapshot(ctx);
  let r = spawnSync(process.execPath, [CLI, 'declutter', '--repo', repo, '--context', ctx], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /CLAUDE\.md: \d[\d,]* of 4,000 characters/);
  assert.match(r.stdout, /2026-01-01T10-00-t1\.md/);
  assert.match(r.stdout, /--apply/);
  assert.equal(snapshot(ctx), before);
  r = spawnSync(process.execPath, [CLI, 'declutter', '--apply', '--repo', repo, '--context', ctx], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Removed 3 file/);
  assert.ok(!existsSync(join(ctx, 'teams/web/handoffs/2026-01-01T10-00-t1.md')));
  r = spawnSync(process.execPath, [CLI, 'declutter', '--json', '--repo', repo, '--context', ctx], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout).oldHandoffs, []);
});

test('a very short lesson rule is not taken as merged into rules.md', () => {
  const { repo, ctx } = world();
  addLesson(ctx, { team: 'web', title: 'Tiny', rule: 'gate', by: 'Asha', now: NOW });
  const plan = planDeclutter(repo, ctx, config());
  assert.ok(!plan.mergedLessons.some((l) => l.title === 'Lesson: Tiny'));
  assert.equal(plan.mergedLessons.length, 1);
});
