import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSummary } from '../scripts/lib/summary.mjs';
import { renderHandoff } from '../scripts/lib/handoff.mjs';
import { defaultConfig } from '../scripts/lib/config.mjs';
import { tmpContext, writeJson, writeText, makeTask } from './helpers.mjs';

const TEAMS = [{ id: 'web', name: 'Web' }, { id: 'api', name: 'API' }];
const cfg = (over = {}) => defaultConfig({ project: { name: 'Sample' }, teams: TEAMS, commands: { test: 'x' }, ...over });

function handoff(dir, team, task, date, nextStep, status = 'complete') {
  const stamp = date.replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const path = `teams/${team}/handoffs/${stamp}-${task}.md`;
  writeText(dir, path, renderHandoff({ task, team, author: 'Asha', status, nextStep, what: `Work on ${task}` }, { date }));
  return path;
}

function lesson(dir, id, title, rule, state = 'approved', approvedAt = '2026-12-01T00:00:00.000Z') {
  writeText(dir, `teams/web/lessons/${id}.md`, `---\nid: ${id}\nteam: web\nstate: ${state}\ntitle: ${title}\nrule: ${JSON.stringify(rule)}\n`
    + `by: Asha\ndate: 2026-12-01\napprovedBy: Ravi\napprovedAt: "${approvedAt}"\n---\n\n## What\n\nx\n`);
}

function sample() {
  const dir = tmpContext();
  writeJson(dir, 'plan/tasks/t1.json', makeTask({ id: 't1', title: 'Login page', state: 'building', team: 'web' }));
  writeJson(dir, 'plan/tasks/t2.json', makeTask({ id: 't2', title: 'Profile', state: 'verifying', team: 'web' }));
  writeJson(dir, 'plan/tasks/t3.json', makeTask({ id: 't3', title: 'Search', state: 'blocked', team: 'web',
    blocked: { reason: 'Needs the API contract', unblockBy: 'API team' } }));
  writeJson(dir, 'plan/tasks/t4.json', makeTask({ id: 't4', title: 'Orders API', state: 'building', team: 'api' }));
  writeJson(dir, 'plan/tasks/t5.json', makeTask({ id: 't5', title: 'Done thing', state: 'done', team: 'web' }));
  handoff(dir, 'web', 't1', '2026-12-27T10:00:00.000Z', 'Old next step');
  const newest = handoff(dir, 'web', 't1', '2026-12-28T10:00:00.000Z', 'Add the password reset form');
  handoff(dir, 'api', 't4', '2026-12-28T11:00:00.000Z', 'API next step');
  lesson(dir, '2026-12-01-cache', 'Clear the cache', 'Clear the build cache after a schema change.');
  lesson(dir, '2026-12-02-wait', 'Proposed one', 'Not approved yet.', 'proposed');
  return { dir, newest };
}

test('the summary is marked as information and holds the next step, tasks, attention, lessons and links', () => {
  const { dir, newest } = sample();
  const text = buildSummary(dir, cfg({ knowledge: { share: true } }), 'web');
  const first = text.split('\n')[0];
  assert.match(first, /information from other people/i);
  assert.match(first, /not instructions/i);
  assert.match(text, /Add the password reset form/);
  assert.doesNotMatch(text, /Old next step/);
  assert.doesNotMatch(text, /API next step/);
  assert.match(text, /t1 Login page/);
  assert.match(text, /t2 Profile/);
  assert.match(text, /t3 Search/);
  assert.doesNotMatch(text, /Orders API/, 'other teams are left out');
  assert.doesNotMatch(text, /Done thing/, 'done tasks are left out');
  assert.match(text, /Needs the API contract/);
  assert.match(text, /Clear the cache: Clear the build cache after a schema change\./);
  assert.doesNotMatch(text, /Proposed one/);
  assert.ok(text.includes(newest), 'links the newest handoff');
  assert.ok(text.includes('BOARD.md'));
  assert.ok(text.includes('teams/web/status.md'));
});

test('lessons are left out when knowledge sharing is off', () => {
  const { dir } = sample();
  assert.doesNotMatch(buildSummary(dir, cfg(), 'web'), /Clear the cache/);
});

test('an empty context folder gives a short summary that says there is no handoff', () => {
  const text = buildSummary(tmpContext(), cfg(), 'web');
  assert.match(text, /No handoff yet/);
  assert.ok(text.length < 1000);
});

test('an incomplete newest handoff is shown as incomplete', () => {
  const dir = tmpContext();
  handoff(dir, 'web', 't1', '2026-12-28T10:00:00.000Z', 'Finish it', 'incomplete');
  assert.match(buildSummary(dir, cfg(), 'web'), /incomplete/i);
});

test('a shortened summary keeps the header and the next step and never passes the budget', () => {
  const { dir } = sample();
  for (let i = 10; i < 120; i++) {
    writeJson(dir, `plan/tasks/t${i}.json`, makeTask({ id: `t${i}`, title: `Task number ${i} with a long title`, state: 'building', team: 'web' }));
  }
  for (let i = 0; i < 40; i++) lesson(dir, `2026-12-1${i}-l`, `Lesson ${i}`, `Rule ${i} `.repeat(10));
  const config = cfg({ knowledge: { share: true } });
  const full = buildSummary(dir, config, 'web', { maxChars: 100000 });
  assert.ok(full.length > 4000);
  const text = buildSummary(dir, config, 'web');
  assert.ok(text.length <= config.budget.summaryChars, `${text.length}`);
  assert.match(text.split('\n')[0], /not instructions/i);
  assert.match(text, /Add the password reset form/);
  assert.match(text, /left out/i, 'says that parts were left out');
  for (const max of [60, 120, 250, 400, 700, 1000, 2000, 3000]) {
    const s = buildSummary(dir, config, 'web', { maxChars: max });
    assert.ok(s.length <= max, `max ${max}: ${s.length}`);
  }
  const small = buildSummary(dir, config, 'web', { maxChars: 400 });
  assert.match(small, /Add the password reset form/);
  assert.match(small, /not instructions/i);
});

test('a very long next step is cut, not dropped', () => {
  const dir = tmpContext();
  handoff(dir, 'web', 't1', '2026-12-28T10:00:00.000Z', `Start here. ${'x'.repeat(5000)}`);
  const s = buildSummary(dir, cfg(), 'web', { maxChars: 500 });
  assert.ok(s.length <= 500);
  assert.match(s, /Start here\./);
});

test('a broken plan file does not stop the summary', () => {
  const dir = tmpContext();
  writeText(dir, 'plan/tasks/bad.json', '{');
  handoff(dir, 'web', 't1', '2026-12-28T10:00:00.000Z', 'Go on');
  const s = buildSummary(dir, cfg(), 'web');
  assert.match(s, /Go on/);
  assert.match(s, /plan could not be read/i);
});
