import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { doraMetrics, recordRelease, loadReleases, NOT_ENOUGH } from '../scripts/lib/metrics.mjs';
import { tmpContext, makeTask } from './helpers.mjs';

const NOW = '2026-02-01T00:00:00.000Z';
const h = (state, at) => ({ state, at, by: 'x' });

test('no data gives "not enough data yet" and no number', () => {
  const m = doraMetrics([], [], NOW);
  assert.equal(NOT_ENOUGH, 'not enough data yet');
  for (const k of ['leadTime', 'deployFrequency', 'changeFailureRate', 'timeToRestore']) {
    assert.equal(m[k].value, null, k);
    assert.equal(m[k].text, 'not enough data yet', k);
  }
  const notDone = makeTask({ state: 'building', history: [h('building', '2026-01-01T00:00:00Z')] });
  assert.equal(doraMetrics([notDone], [{ id: 'r1', at: '2026-01-30T00:00:00Z', result: 'ok' }], NOW).leadTime.value, null);
  assert.equal(doraMetrics([], [{ id: 'r1', at: '2026-01-30T00:00:00Z', result: 'ok' }], NOW).timeToRestore.value, null);
});

test('a known set of tasks and releases gives the right values', () => {
  const tasks = [
    makeTask({ id: 'a', state: 'done', history: [h('planned', '2025-12-30T00:00:00Z'), h('building', '2026-01-01T00:00:00Z'), h('done', '2026-01-01T10:00:00Z')] }),
    makeTask({ id: 'b', state: 'done', history: [h('building', '2026-01-02T00:00:00Z'), h('verifying', '2026-01-02T05:00:00Z'), h('building', '2026-01-02T08:00:00Z'), h('done', '2026-01-03T00:00:00Z')] }),
    makeTask({ id: 'c', state: 'done', history: [h('building', '2026-01-05T00:00:00Z'), h('done', '2026-01-05T04:00:00Z')] }),
    makeTask({ id: 'd', state: 'building', history: [h('building', '2026-01-05T00:00:00Z')] }),
    makeTask({ id: 'e', state: 'done', history: [h('done', '2026-01-05T00:00:00Z')] }),
  ];
  const releases = [
    { id: 'r1', at: '2026-01-01T00:00:00Z', result: 'ok' },
    { id: 'r3', at: '2026-01-10T06:00:00Z', result: 'ok' },
    { id: 'r2', at: '2026-01-10T00:00:00Z', result: 'failed' },
    { id: 'r4', at: '2026-01-20T00:00:00Z', result: 'rolled-back' },
    { id: 'r5', at: '2026-01-20T02:00:00Z', result: 'failed' },
    { id: 'r6', at: '2026-01-21T00:00:00Z', result: 'ok' },
    { id: 'r7', at: '2026-01-30T00:00:00Z', result: 'ok' },
  ];
  const m = doraMetrics(tasks, releases, NOW);
  assert.deepEqual(m.leadTime, { value: 10, unit: 'hours', count: 3, text: '10 hours (median of 3 tasks)' });
  assert.deepEqual(m.deployFrequency, { value: 1.5, unit: 'per week', count: 6, text: '1.5 per week (6 releases in the last 4 weeks)' });
  assert.deepEqual(m.changeFailureRate, { value: 42.9, unit: '%', count: 7, text: '42.9% (3 of 7 releases failed or rolled back)' });
  assert.deepEqual(m.timeToRestore, { value: 15, unit: 'hours', count: 2, text: '15 hours (median of 2 restores)' });
});

test('recordRelease checks and writes releases/<id>.json', () => {
  const dir = tmpContext();
  const r = recordRelease(dir, { id: 'r1', result: 'ok', by: 'Ben', version: '1.2.0', now: NOW });
  assert.deepEqual(r, { id: 'r1', at: NOW, version: '1.2.0', result: 'ok', by: 'Ben', notes: '' });
  const text = readFileSync(join(dir, 'releases', 'r1.json'), 'utf8');
  assert.equal(text, JSON.stringify(r, null, 2) + '\n');
  assert.deepEqual(loadReleases(dir), [r]);
  assert.throws(() => recordRelease(dir, { id: 'r1', result: 'ok', by: 'Ben', now: NOW }), /already exists/);
  assert.throws(() => recordRelease(dir, { id: 'r2', result: 'great', by: 'Ben', now: NOW }), /ok, failed or rolled-back/);
  assert.throws(() => recordRelease(dir, { id: 'r2', result: 'ok', by: '', now: NOW }), /name/);
  assert.throws(() => recordRelease(dir, { id: '../r', result: 'ok', by: 'Ben', now: NOW }), /release id/);
  assert.throws(() => recordRelease(dir, { id: 'r3', result: 'ok', by: 'Ben', at: 'yesterday' }), /time/);
  assert.deepEqual(loadReleases(tmpContext()), []);
});

test('lead time and time to restore under one hour show minutes', () => {
  const tasks = [makeTask({ id: 'a', state: 'done', history: [h('building', '2026-01-01T00:00:00Z'), h('done', '2026-01-01T00:25:00Z')] })];
  const releases = [{ id: 'r1', at: '2026-01-10T00:00:00Z', result: 'failed' }, { id: 'r2', at: '2026-01-10T00:40:00Z', result: 'ok' }];
  const m = doraMetrics(tasks, releases, NOW);
  assert.deepEqual(m.leadTime, { value: 25, unit: 'minutes', count: 1, text: '25 minutes (median of 1 task)' });
  assert.deepEqual(m.timeToRestore, { value: 40, unit: 'minutes', count: 1, text: '40 minutes (median of 1 restore)' });
  const one = [makeTask({ id: 'b', state: 'done', history: [h('building', '2026-01-01T00:00:00Z'), h('done', '2026-01-01T01:00:00Z')] })];
  assert.equal(doraMetrics(one, [], NOW).leadTime.text, '1 hours (median of 1 task)');
});
