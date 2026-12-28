import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildBoardData, renderMarkdown, renderHtml, writeBoard } from '../scripts/lib/board.mjs';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { formatFrontMatter } from '../scripts/lib/frontmatter.mjs';
import { addLesson, approveLesson } from '../scripts/lib/lessons.mjs';
import { tmpContext, writeJson, writeText, makeTask, config } from './helpers.mjs';

const NOW = '2026-02-01T00:00:00.000Z';
const passed = (commit) => [{ id: 'q1', criterion: 'd1', steps: 's', expected: 'e', type: 'manual', result: 'passed', evidence: 'ok', ranBy: 'Asha', commit }];

function fullContext() {
  const dir = tmpContext();
  writeText(dir, 'plan/goal.md', '# Ship login\n');
  writeJson(dir, 'plan/milestones/m1.json', { id: 'm1', title: 'Login', order: 1 });
  writeJson(dir, 'plan/milestones/m2.json', { id: 'm2', title: 'Profile', order: 2 });
  writeJson(dir, 'plan/tasks/t1.json', makeTask({ id: 't1', state: 'done', commit: 'abc1234', qa: passed('abc1234') }));
  writeJson(dir, 'plan/tasks/t2.json', makeTask({ id: 't2', state: 'verifying', commit: 'abc1234', qa: passed('abc1234') }));
  writeJson(dir, 'plan/tasks/t3.json', makeTask({
    id: 't3', state: 'blocked', owner: 'Ben', blocked: { reason: 'No API key', unblockBy: 'Ben', by: 'Ben', at: NOW, from: 'building' },
  }));
  const failed = passed('abc1234');
  failed[0].result = 'failed';
  writeJson(dir, 'plan/tasks/t4.json', makeTask({ id: 't4', milestone: 'm2', state: 'verifying', owner: 'Cy', commit: 'abc1234', qa: failed }));
  writeJson(dir, 'plan/tasks/t5.json', makeTask({ id: 't5', milestone: 'm2', state: 'verifying', risk: 'high', team: 'api', owner: 'Dee', commit: 'abc1234', qa: passed('abc1234') }));
  for (let i = 1; i <= 7; i++) {
    const day = String(i).padStart(2, '0');
    writeText(dir, `teams/web/handoffs/2026-01-${day}T10-00-t${i}.md`, formatFrontMatter({
      task: `t${i}`, team: 'web', author: 'Asha', status: i === 7 ? 'incomplete' : 'complete',
      branch: `task/t${i}`, commit: 'abc1234def', evidence: 'evidence/abc.json', date: `2026-01-${day}T10:00:00.000Z`,
    }, '## Summary (3W1H1I)\n\nSECRET_BODY_TEXT\n'));
  }
  writeText(dir, 'decisions/2026-01-03-use-postgres.md', '# Use PostgreSQL\n\nBecause.\n');
  writeText(dir, 'decisions/2026-01-01-monolith-first.md', 'Intro\n# Monolith first\n');
  const l = addLesson(dir, { team: 'web', title: 'Approved one', rule: 'Rule A', by: 'Asha', now: NOW });
  approveLesson(dir, l.path, 'Ben', NOW);
  addLesson(dir, { team: 'web', title: 'Waiting one', rule: 'Rule B', by: 'Asha', now: NOW });
  writeJson(dir, 'releases/r1.json', { id: 'r1', at: '2026-01-30T00:00:00.000Z', version: '1.0.0', result: 'ok', by: 'Ben', notes: '' });
  return dir;
}

test('an empty context folder gives a valid board', () => {
  const data = buildBoardData(tmpContext(), { now: NOW, commit: null });
  assert.deepEqual(data.progress, []);
  assert.deepEqual(data.needsAttention, { planProblems: [], blocked: [], failedQa: [], waitingApprovals: [], waitingMerge: [] });
  assert.deepEqual(data.tasks.list, []);
  assert.deepEqual(data.lessons, { approved: [], waiting: [] });
  assert.equal(data.metrics.leadTime.text, 'not enough data yet');
  assert.equal(data.updatedAt, NOW);
  const md = renderMarkdown(data);
  for (const h of ['## Progress by milestone', '## Needs attention', '## Tasks', '## QA plan and results',
    '## Latest handoffs', '## Latest decisions', '## Lessons', '## Speed (DORA)']) assert.ok(md.includes(h), h);
  assert.match(md, /not enough data yet/);
  const html = renderHtml(data);
  assert.match(html, /^<!doctype html>/i);
  assert.match(html, /<\/html>\s*$/);
  assert.doesNotMatch(html, /\{\{/);
});

test('progress counts finished tasks only, per milestone', () => {
  const data = buildBoardData(fullContext(), { now: NOW, commit: 'c0ffee1' });
  assert.deepEqual(data.progress, [
    { id: 'm1', title: 'Login', done: 1, total: 3, percent: 33 },
    { id: 'm2', title: 'Profile', done: 0, total: 2, percent: 0 },
  ]);
  assert.equal(data.goal, 'Ship login');
  assert.equal(data.commit, 'c0ffee1');
});

test('needs attention lists blocked tasks, failed QA and waiting high-risk approvals with a person', () => {
  const data = buildBoardData(fullContext(), { now: NOW, config: config() });
  assert.deepEqual(data.needsAttention.blocked, [{ task: 't3', title: 'Login page', owner: 'Ben', reason: 'No API key', unblockBy: 'Ben' }]);
  assert.deepEqual(data.needsAttention.failedQa, [{ task: 't4', case: 'q1', owner: 'Cy', commit: 'abc1234' }]);
  assert.deepEqual(data.needsAttention.waitingApprovals, [{ task: 't5', title: 'Login page', kind: 'highRisk', approver: 'Ben' }]);
});

test('tasks are grouped by state, team and owner', () => {
  const { tasks } = buildBoardData(fullContext(), { now: NOW });
  assert.deepEqual(tasks.byState, { planned: [], ready: [], building: [], verifying: ['t2', 't4', 't5'], blocked: ['t3'], done: ['t1'] });
  assert.deepEqual(tasks.byTeam, { api: ['t5'], web: ['t1', 't2', 't3', 't4'] });
  assert.deepEqual(Object.keys(tasks.byOwner), ['Asha', 'Ben', 'Cy', 'Dee']);
});

test('the board shows the latest 5 handoffs, decisions, lessons and QA without body text', () => {
  const data = buildBoardData(fullContext(), { now: NOW });
  assert.deepEqual(data.handoffs.map((h) => h.task), ['t7', 't6', 't5', 't4', 't3']);
  assert.equal(data.handoffs[0].status, 'incomplete');
  assert.equal(data.handoffs[0].commit, 'abc1234');
  assert.deepEqual(data.decisions.map((d) => d.title), ['Use PostgreSQL', 'Monolith first']);
  assert.deepEqual(data.lessons.approved.map((l) => l.title), ['Approved one']);
  assert.deepEqual(data.lessons.waiting.map((l) => l.title), ['Waiting one']);
  assert.equal(data.qa.length, 5);
  const md = renderMarkdown(data);
  assert.match(md, /Approved one/);
  assert.match(md, /Waiting one/);
  assert.doesNotMatch(md, /SECRET_BODY_TEXT/);
  assert.doesNotMatch(JSON.stringify(data), /SECRET_BODY_TEXT/);
  assert.equal(data.metrics.deployFrequency.value, 0.3);
});

test('a title with HTML is escaped in HTML and Markdown', () => {
  const dir = tmpContext();
  writeJson(dir, 'plan/tasks/t1.json', makeTask({ title: '<script>alert(1)</script>', owner: 'A & "B"' }));
  const data = buildBoardData(dir, { now: NOW });
  const html = renderHtml(data);
  assert.doesNotMatch(html, /<script>alert/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html, /A &amp; &quot;B&quot;/);
  assert.doesNotMatch(renderMarkdown(data), /<script>/);
});

test('the HTML page is self-contained', () => {
  const html = renderHtml(buildBoardData(fullContext(), { now: NOW }));
  assert.doesNotMatch(html, /<script/i);
  assert.doesNotMatch(html, /<link/i);
  assert.doesNotMatch(html, /(src|href)\s*=\s*["']?(https?:)?\/\//i);
  assert.doesNotMatch(html, /@import|url\(/i);
  assert.match(html, /Content-Security-Policy/);
});

test('the same input gives the same output', () => {
  const dir = fullContext();
  const a = buildBoardData(dir, { now: NOW, commit: 'abc' });
  const b = buildBoardData(dir, { now: NOW, commit: 'abc' });
  assert.deepEqual(a, b);
  assert.equal(renderMarkdown(a), renderMarkdown(b));
  assert.equal(renderHtml(a), renderHtml(b));
});

test('writeBoard writes BOARD.md', () => {
  const dir = fullContext();
  const file = writeBoard(dir, { now: NOW });
  assert.equal(file, join(dir, 'BOARD.md'));
  assert.equal(readFileSync(file, 'utf8'), renderMarkdown(buildBoardData(dir, { now: NOW })));
});

test('plan problems show on the board instead of failing it', () => {
  const dir = tmpContext();
  writeJson(dir, 'plan/tasks/a.json', makeTask({ id: 'a', dependsOn: ['ghost'] }));
  const data = buildBoardData(dir, { now: NOW });
  assert.match(data.needsAttention.planProblems.join('\n'), /unknown dependency "ghost"/);
  assert.match(renderMarkdown(data), /ghost/);
});

test('Markdown link and image syntax in user text is escaped', () => {
  const dir = tmpContext();
  const title = '![x](https://evil.example/p.png) [Approve](https://evil.example/a)';
  writeJson(dir, 'plan/tasks/t1.json', makeTask({ title, owner: 'a_b *c* `d` # e | f \\ g <h>' }));
  const out = renderMarkdown(buildBoardData(dir, { now: NOW }));
  assert.doesNotMatch(out, /(^|[^\\])!\[/m);
  assert.doesNotMatch(out, /(^|[^\\])\]\(/m);
  assert.doesNotMatch(out, /(^|[^\\])\[Approve/m);
  assert.match(out, /\\!\\\[x\\\]\\\(https:\/\/evil\.example\/p\.png\\\)/);
  assert.match(out, /a\\_b \\\*c\\\* \\`d\\` \\# e \\\| f \\\\ g \\<h\\>/);
});

test('bad task data shows as plan problems on the board, not a crash', () => {
  const dir = tmpContext();
  writeJson(dir, 'plan/tasks/t1.json', makeTask({ files: 'src/auth/x.js', state: 'constructor', qa: 'nope', approvals: 'x', history: 'y' }));
  const data = buildBoardData(dir, { now: NOW, config: config() });
  assert.deepEqual(data.qa, [], 'a string is not read as QA cases');
  const out = renderMarkdown(data);
  assert.match(out, /files must be a list/);
  assert.match(out, /unknown state/);
});

test('the task table shows branch and pull request, escaped', () => {
  const dir = tmpContext();
  writeJson(dir, 'plan/tasks/t1.json', makeTask({ state: 'verifying', branch: 'task/t1_x', pr: 'https://github.com/o/r/pull/7' }));
  const data = buildBoardData(dir, { now: NOW });
  assert.equal(data.tasks.list[0].branch, 'task/t1_x');
  assert.equal(data.tasks.list[0].pr, 'https://github.com/o/r/pull/7');
  const md = renderMarkdown(data);
  assert.match(md, /\| Branch \| PR \|/);
  assert.ok(md.includes('task/t1\\_x'), 'Markdown escapes the branch');
  assert.ok(md.includes('https://github.com/o/r/pull/7'));
  const html = renderHtml(data);
  assert.match(html, /<th>Branch<\/th><th>PR<\/th>/);
  writeJson(dir, 'plan/tasks/t1.json', makeTask({ state: 'verifying', branch: 'task/<b>', pr: 'https://x.example/"><script>' }));
  const bad = renderHtml(buildBoardData(dir, { now: NOW }));
  assert.doesNotMatch(bad, /<script>|task\/<b>/);
  assert.ok(bad.includes('task/&lt;b&gt;') && bad.includes('&quot;&gt;&lt;script&gt;'));
});

test('a task with open high compliance findings waits for a compliance approval', () => {
  const dir = tmpContext();
  writeJson(dir, 'plan/tasks/t1.json', makeTask({ state: 'verifying', complianceFindings: 1 }));
  writeJson(dir, 'plan/tasks/t2.json', makeTask({ id: 't2', state: 'verifying', complianceFindings: 1, commit: 'abc1234',
    approvals: [{ kind: 'compliance', by: 'Dana', at: NOW, commit: 'abc1234', findings: 1 }] }));
  // An approval for an earlier commit does not cover the current review.
  writeJson(dir, 'plan/tasks/t3.json', makeTask({ id: 't3', state: 'verifying', complianceFindings: 1, commit: 'def5678',
    approvals: [{ kind: 'compliance', by: 'Dana', at: NOW, commit: 'abc1234', findings: 1 }] }));
  const data = buildBoardData(dir, { now: NOW, config: config() });
  assert.deepEqual(data.needsAttention.waitingApprovals, [
    { task: 't1', title: 'Login page', kind: 'compliance', approver: null },
    { task: 't3', title: 'Login page', kind: 'compliance', approver: null },
  ]);
  assert.match(renderMarkdown(data), /needs a compliance approval from a named person/);
});

test('a verified task waits for the merge confirmation; a done task shows who confirmed the merge', () => {
  const dir = tmpContext();
  const passed = [{ ...makeTask().qa[0], result: 'passed', ranBy: 'Asha', commit: 'abc1234' }];
  writeJson(dir, 'plan/tasks/t1.json', makeTask({ state: 'verifying', commit: 'abc1234', qa: passed, pr: 'https://github.com/o/r/pull/3' }));
  writeJson(dir, 'plan/tasks/t2.json', makeTask({ id: 't2', state: 'verifying', commit: 'abc1234' }));
  writeJson(dir, 'plan/tasks/t3.json', makeTask({ id: 't3', state: 'done', commit: 'abc1234', qa: passed,
    merge: { by: 'Asha', at: NOW } }));
  const data = buildBoardData(dir, { now: NOW, config: config() });
  assert.deepEqual(data.needsAttention.waitingMerge, [{ task: 't1', title: 'Login page', owner: 'Asha', pr: 'https://github.com/o/r/pull/3' }]);
  const md = renderMarkdown(data);
  assert.match(md, /Waiting merge: t1 .*--merged-by/);
  assert.match(md, /\| Branch \| PR \| Merged by \|/);
  assert.match(md, /\| t3 \| Login page \| done \|.*\| Asha \|$/m);
  assert.match(md, /Lead time \\\(task start to done\\\)/);
  assert.match(renderHtml(data), /<th>Merged by<\/th>/);
});
