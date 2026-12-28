import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { addLesson, approveLesson, listLessons } from '../scripts/lib/lessons.mjs';
import { parseFrontMatter } from '../scripts/lib/frontmatter.mjs';
import { tmpContext } from './helpers.mjs';

const NOW = '2026-03-04T05:06:07.000Z';
const input = (o = {}) => ({
  team: 'web', title: 'Retry the token refresh once', rule: 'Retry a 401 once after a token refresh, never more.',
  by: 'developer agent', what: 'Login failed after a token refresh.', why: 'The old token was cached.',
  where: 'src/auth/', how: 'Clear the cache, then retry once.', impact: 'No more random log-outs.',
  area: ['src/auth/'], now: NOW, ...o,
});

test('addLesson writes a proposed lesson in 3W1H1I sections', () => {
  const dir = tmpContext();
  const l = addLesson(dir, input());
  assert.equal(l.path, 'teams/web/lessons/2026-03-04-retry-the-token-refresh-once.md');
  const { data, body } = parseFrontMatter(readFileSync(join(dir, l.path), 'utf8'));
  assert.deepEqual(data, {
    id: '2026-03-04-retry-the-token-refresh-once', team: 'web', state: 'proposed',
    title: 'Retry the token refresh once', area: ['src/auth/'],
    rule: 'Retry a 401 once after a token refresh, never more.', by: 'developer agent',
    date: '2026-03-04', approvedBy: null, approvedAt: null,
  });
  for (const h of ['## What', '## Why', '## Where', '## How', '## Impact']) assert.ok(body.includes(h), h);
  assert.match(body, /## How\n\nClear the cache, then retry once\.\n\nLearn this: Retry a 401 once/);
});

test('a lesson without a rule, title, team or author is refused', () => {
  const dir = tmpContext();
  assert.throws(() => addLesson(dir, input({ rule: '' })), /rule/);
  assert.throws(() => addLesson(dir, input({ title: ' ' })), /title/);
  assert.throws(() => addLesson(dir, input({ team: undefined })), /team/);
  assert.throws(() => addLesson(dir, input({ by: '' })), /name|by/);
  assert.throws(() => addLesson(dir, input({ team: '../x' })), /team/);
  assert.equal(existsSync(join(dir, 'teams')), false);
});

test('optional sections get a short default and the same title twice makes two files', () => {
  const dir = tmpContext();
  const a = addLesson(dir, { team: 'web', title: 'Use UTC', rule: 'Store times in UTC.', by: 'Asha', now: NOW });
  const b = addLesson(dir, { team: 'web', title: 'Use UTC', rule: 'Store times in UTC.', by: 'Asha', now: NOW });
  assert.notEqual(a.path, b.path);
  assert.match(b.path, /-use-utc-2\.md$/);
  const body = readFileSync(join(dir, a.path), 'utf8');
  assert.match(body, /## What\n\nNot given\./);
});

test('approval needs a name and records it', () => {
  const dir = tmpContext();
  const l = addLesson(dir, input());
  assert.throws(() => approveLesson(dir, l.path, '', NOW), /name/);
  const a = approveLesson(dir, l.path, 'Ben', '2026-03-05T00:00:00.000Z');
  assert.equal(a.state, 'approved');
  const { data } = parseFrontMatter(readFileSync(join(dir, l.path), 'utf8'));
  assert.equal(data.state, 'approved');
  assert.equal(data.approvedBy, 'Ben');
  assert.equal(data.approvedAt, '2026-03-05T00:00:00.000Z');
  assert.throws(() => approveLesson(dir, l.path, 'Ben', NOW), /already approved/);
});

test('approveLesson refuses a path outside a lessons folder', () => {
  const dir = tmpContext();
  assert.throws(() => approveLesson(dir, '../outside.md', 'Ben', NOW), /lessons/);
  assert.throws(() => approveLesson(dir, 'plan/goal.md', 'Ben', NOW), /lessons/);
  assert.throws(() => approveLesson(dir, 'teams/web/lessons/none.md', 'Ben', NOW), /no lesson/i);
});

test('listLessons lists approved and waiting lessons in a fixed order', () => {
  const dir = tmpContext();
  const a = addLesson(dir, input({ team: 'web', title: 'B lesson' }));
  addLesson(dir, input({ team: 'api', title: 'A lesson' }));
  approveLesson(dir, a.path, 'Ben', NOW);
  const list = listLessons(dir);
  assert.deepEqual(list.map((l) => [l.team, l.state]), [['api', 'proposed'], ['web', 'approved']]);
  assert.equal(list[1].path, a.path);
  assert.deepEqual(listLessons(tmpContext()), []);
});

test('a long lesson title is cut at a word boundary in the file name', async () => {
  const { slugify } = await import('../scripts/lib/lessons.mjs');
  assert.equal(slugify('Always start the contract stub before building any UI'), 'always-start-the-contract-stub-before');
  assert.equal(slugify('Use UTC'), 'use-utc');
  assert.equal(slugify('x'.repeat(50)), 'x'.repeat(40), 'one long word is cut at 40');
  assert.ok(slugify('Retry the token refresh once after a 401 error').length <= 40);
});
