// The four DORA metrics (spec section 25), made from task history and release records.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { SleekError } from './errors.mjs';
import { isSafeId, listFiles } from './plan.mjs';

export const NOT_ENOUGH = 'not enough data yet';
export const RELEASE_RESULTS = Object.freeze(['ok', 'failed', 'rolled-back']);
const HOUR = 3600 * 1000;
const WEEK = 7 * 24 * HOUR;
const WINDOW_WEEKS = 4;

const round1 = (x) => Math.round(x * 10) / 10;
const time = (s) => new Date(s).getTime();
const isFailure = (r) => r.result === 'failed' || r.result === 'rolled-back';
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function median(values) {
  const v = [...values].sort((a, b) => a - b);
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

/** A median time in hours as a metric: minutes when it is under one hour, hours otherwise. */
function duration(hours, count, word) {
  const m = median(hours);
  const [value, unit] = m < 1 ? [Math.round(m * 60), 'minutes'] : [round1(m), 'hours'];
  return { value, unit, count, text: `${value} ${unit} (median of ${plural(count, word)})` };
}

function none() {
  return { value: null, unit: null, count: 0, text: NOT_ENOUGH };
}

function leadTimes(tasks) {
  const out = [];
  for (const t of tasks || []) {
    if (t.state !== 'done') continue;
    const h = (Array.isArray(t.history) ? t.history : []).filter((e) => e && !Number.isNaN(time(e.at)));
    const start = h.find((e) => e.state === 'building');
    const end = [...h].reverse().find((e) => e.state === 'done');
    if (start && end && time(end.at) >= time(start.at)) out.push((time(end.at) - time(start.at)) / HOUR);
  }
  return out;
}

function restoreTimes(sorted) {
  const out = [];
  let failedAt = null;
  for (const r of sorted) {
    if (isFailure(r)) { if (failedAt === null) failedAt = time(r.at); }
    else if (r.result === 'ok' && failedAt !== null) { out.push((time(r.at) - failedAt) / HOUR); failedAt = null; }
  }
  return out;
}

/** Lead time, deploy frequency, change failure rate and time to restore. Each value is null without data. */
export function doraMetrics(tasks, releases, now) {
  const nowMs = time(now ?? new Date());
  const rel = (releases || []).filter((r) => r && !Number.isNaN(time(r.at)) && RELEASE_RESULTS.includes(r.result))
    .sort((a, b) => time(a.at) - time(b.at) || String(a.id).localeCompare(String(b.id)));

  const lt = leadTimes(tasks);
  const leadTime = lt.length ? duration(lt, lt.length, 'task') : none();

  let deployFrequency = none();
  let changeFailureRate = none();
  if (rel.length) {
    const inWindow = rel.filter((r) => time(r.at) <= nowMs && time(r.at) > nowMs - WINDOW_WEEKS * WEEK).length;
    const perWeek = round1(inWindow / WINDOW_WEEKS);
    deployFrequency = { value: perWeek, unit: 'per week', count: inWindow,
      text: `${perWeek} per week (${plural(inWindow, 'release')} in the last ${WINDOW_WEEKS} weeks)` };
    const failed = rel.filter(isFailure).length;
    const rate = round1((failed / rel.length) * 100);
    changeFailureRate = { value: rate, unit: '%', count: rel.length,
      text: `${rate}% (${failed} of ${plural(rel.length, 'release')} failed or rolled back)` };
  }

  const tr = restoreTimes(rel);
  const timeToRestore = tr.length ? duration(tr, tr.length, 'restore') : none();

  return { leadTime, deployFrequency, changeFailureRate, timeToRestore };
}

/** All release records, oldest first. */
export function loadReleases(contextDir) {
  const dir = join(contextDir, 'releases');
  return listFiles(dir, '.json').map((f) => {
    try {
      return JSON.parse(readFileSync(join(dir, f), 'utf8'));
    } catch (e) {
      throw new SleekError(`releases/${f} is not valid JSON: ${e.message}`);
    }
  }).sort((a, b) => time(a.at) - time(b.at) || String(a.id).localeCompare(String(b.id)));
}

/** Check and write releases/<id>.json. Returns the record. */
export function recordRelease(contextDir, input = {}) {
  const { id, result, by } = input;
  if (!isSafeId(id)) throw new SleekError(`release id ${JSON.stringify(id)} must be lower case letters, digits and dashes (max 40)`);
  if (!RELEASE_RESULTS.includes(result)) throw new SleekError(`release result must be ok, failed or rolled-back (found ${JSON.stringify(result)})`);
  if (typeof by !== 'string' || !by.trim()) throw new SleekError('a release record needs the name of the person who records it (--by)');
  const atRaw = input.at ?? input.now ?? new Date();
  const at = new Date(atRaw);
  if (Number.isNaN(at.getTime())) throw new SleekError(`release time ${JSON.stringify(atRaw)} is not a valid time`);
  const record = {
    id, at: at.toISOString(), version: String(input.version ?? ''), result, by: by.trim(), notes: String(input.notes ?? ''),
  };
  const dir = join(contextDir, 'releases');
  const file = join(dir, `${id}.json`);
  if (existsSync(file)) throw new SleekError(`release ${id} already exists`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, JSON.stringify(record, null, 2) + '\n', { flag: 'wx' });
  return record;
}
