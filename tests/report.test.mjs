import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkReport } from '../scripts/lib/report.mjs';

const BUDGET = { reportChars: 1500 };
const C = 'c0ffee1234567890c0ffee1234567890c0ffee12';
const good = (over = {}) => {
  const f = {
    What: 'Added the login form.', Why: 'Task t1 needs it.', Where: 'task/t1, src/login/form.js',
    How: 'Tests first, then code.\nAll 12 tests pass.', Impact: 'People can log in. Low risk.',
    result: 'done', branch: 'task/t1', commit: C, evidence: 'node --test: 12 passed', ...over,
  };
  return Object.entries(f).filter(([, v]) => v !== null).map(([k, v]) => `${k}: ${v}`).join('\n');
};

test('a full report is parsed', () => {
  const r = checkReport(good(), BUDGET);
  assert.deepEqual(r, {
    what: 'Added the login form.', why: 'Task t1 needs it.', where: 'task/t1, src/login/form.js',
    how: 'Tests first, then code.\nAll 12 tests pass.', impact: 'People can log in. Low risk.',
    result: 'done', branch: 'task/t1', commit: C, evidence: 'node --test: 12 passed',
  });
});

test('bold field names are accepted', () => {
  const text = good().replace(/^(\w+):/gm, '**$1:**').replace('**How:**', '- **How**:');
  const r = checkReport(text, BUDGET);
  assert.equal(r.what, 'Added the login form.');
  assert.equal(r.how, 'Tests first, then code.\nAll 12 tests pass.');
  assert.equal(r.commit, C);
});

test('a report without a 3W1H1I field is refused and names the field', () => {
  for (const f of ['What', 'Why', 'Where', 'How', 'Impact']) {
    assert.throws(() => checkReport(good({ [f]: null }), BUDGET), (e) => e.code === 'REPORT_REFUSED' && e.message.includes(f));
  }
  assert.throws(() => checkReport(good({ Why: '  ' }), BUDGET), /Why/);
});

test('a report that is too long is refused', () => {
  assert.throws(() => checkReport(good({ How: 'x'.repeat(1500) }), BUDGET), /1,?500/);
  assert.throws(() => checkReport(good(), { reportChars: 100 }), /100/);
});

test('a report without a commit, or with a bad one, is refused', () => {
  assert.throws(() => checkReport(good({ commit: null }), BUDGET), /commit/);
  assert.throws(() => checkReport(good({ commit: 'abc' }), BUDGET), /commit/);
  assert.throws(() => checkReport(good({ commit: 'zzzzzzz' }), BUDGET), /commit/);
  assert.throws(() => checkReport(good({ commit: 'a'.repeat(41) }), BUDGET), /commit/);
  assert.throws(() => checkReport(good({ commit: 'abc1234' }), BUDGET), /full git commit/);
  const full = 'abc1234'.padEnd(40, '0');
  assert.equal(checkReport(good({ commit: full }), BUDGET).commit, full);
});

test('result, branch and evidence are checked', () => {
  assert.throws(() => checkReport(good({ result: 'merged' }), BUDGET), /result/);
  assert.throws(() => checkReport(good({ branch: null }), BUDGET), /branch/);
  assert.throws(() => checkReport(good({ branch: 'main' }), BUDGET), /branch/);
  assert.throws(() => checkReport(good({ evidence: null }), BUDGET), /evidence/);
  assert.equal(checkReport(good({ result: 'Blocked' }), BUDGET).result, 'blocked');
});

test('a field given twice is refused', () => {
  assert.throws(() => checkReport(`${good()}\nWhat: again`, BUDGET), /twice/);
});

test('the budget defaults to 1,500 characters', () => {
  assert.ok(checkReport(good()));
  assert.throws(() => checkReport(good({ How: 'x'.repeat(1400) })), /1,?500/);
});
