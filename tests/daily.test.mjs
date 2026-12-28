import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { proposeDaily, saveDaily, confirmDaily, DAILY_NOTICE } from '../scripts/lib/daily.mjs';
import { parseFrontMatter } from '../scripts/lib/frontmatter.mjs';
import { tmpContext, makeTask, planOf } from './helpers.mjs';

const plan = () => planOf([
  makeTask({ id: 'a', state: 'ready', owner: 'Ben' }),
  makeTask({ id: 'b', state: 'building', owner: 'Asha' }),
  makeTask({ id: 'c', state: 'verifying', owner: 'Asha' }),
  makeTask({ id: 'd', state: 'done', owner: 'Asha' }),
  makeTask({ id: 'e', state: 'planned', owner: 'Ben' }),
  makeTask({ id: 'f', state: 'ready', owner: 'Cy', team: 'api' }),
  makeTask({ id: 'g', state: 'ready', owner: '' }),
]);

test('the daily plan is marked as a proposal and groups ready, building and verifying tasks by owner', () => {
  const d = proposeDaily(plan(), '2026-12-28', { team: 'web' });
  assert.equal(d.path, 'teams/web/daily/2026-12-28.md');
  const { data, body } = parseFrontMatter(d.content);
  assert.equal(data.state, 'proposed');
  assert.equal(data.team, 'web');
  assert.equal(data.date, '2026-12-28');
  assert.equal(DAILY_NOTICE, 'Proposal: a lead confirms this before anyone is told.');
  assert.ok(body.includes(DAILY_NOTICE));
  assert.match(body, /What:.*Why:.*Where:.*How:.*Impact:/);
  const asha = body.indexOf('## Asha');
  const ben = body.indexOf('## Ben');
  assert.ok(asha > 0 && ben > asha);
  assert.ok(body.indexOf('- c ') < body.indexOf('- b '), 'verifying comes before building');
  for (const id of ['d', 'e', 'f']) assert.doesNotMatch(body, new RegExp(`^- ${id} `, 'm'));
  assert.match(body, /## \(no owner\)[\s\S]*- g /);
});

test('the daily plan needs a team and a real date', () => {
  assert.throws(() => proposeDaily(plan(), '2026-12-28', {}), /team/);
  assert.throws(() => proposeDaily(plan(), '2026-02-30', { team: 'web' }), /date/);
  assert.throws(() => proposeDaily(plan(), '28-12-2026', { team: 'web' }), /date/);
});

test('confirm needs a name and sets the state', () => {
  const dir = tmpContext();
  const d = proposeDaily(plan(), '2026-12-28', { team: 'web' });
  saveDaily(dir, d);
  assert.throws(() => confirmDaily(dir, d.path, ' '), /name/);
  const data = confirmDaily(dir, d.path, 'Ravi', '2026-12-28T09:00:00.000Z');
  assert.equal(data.state, 'confirmed');
  assert.equal(data.confirmedBy, 'Ravi');
  const text = readFileSync(join(dir, d.path), 'utf8');
  assert.equal(parseFrontMatter(text).data.state, 'confirmed');
  assert.match(text, /Confirmed by Ravi/);
  assert.doesNotMatch(text, /^Proposal:/m);
  assert.throws(() => confirmDaily(dir, d.path, 'Mia'), /already confirmed/);
  assert.throws(() => saveDaily(dir, d), /confirmed/);
});

test('confirm refuses a path that is not a daily plan', () => {
  const dir = tmpContext();
  assert.throws(() => confirmDaily(dir, '../x.md', 'Ravi'), /daily plan path/);
  assert.throws(() => confirmDaily(dir, 'teams/web/daily/2026-12-28.md', 'Ravi'), /No daily plan/);
});
