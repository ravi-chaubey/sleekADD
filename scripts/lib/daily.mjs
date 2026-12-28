// The daily plan (spec section 19). It is a proposal: a lead confirms it before anyone is told.
// sleekADD never sends a message on its own.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname, posix } from 'node:path';
import { SleekError } from './errors.mjs';
import { parseFrontMatter, formatFrontMatter } from './frontmatter.mjs';
import { isSafeId, filled, toIso } from './plan.mjs';

export const DAILY_NOTICE = 'Proposal: a lead confirms this before anyone is told.';
const DAILY_PATH = /^teams\/([a-z0-9][a-z0-9-]{0,39})\/daily\/(\d{4}-\d{2}-\d{2})\.md$/;
// Finish work first: verifying, then building, then ready.
const STATE_ORDER = ['verifying', 'building', 'ready'];
const NO_OWNER = '(no owner)';
const line = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

/** A real calendar date in YYYY-MM-DD form. */
export function isDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00.000Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/**
 * Propose the day's work of one team: its ready, building and verifying tasks, grouped by owner.
 * Returns { path, content, data } with a path relative to the context folder. Nothing is written or sent.
 */
export function proposeDaily(plan, date, { team } = {}) {
  if (!isSafeId(team)) throw new SleekError(`a daily plan needs a team (--team); ${JSON.stringify(team)} is not a team id`);
  if (!isDate(date)) throw new SleekError(`date ${JSON.stringify(date)} must be a real date in YYYY-MM-DD form`);
  const tasks = (Array.isArray(plan.tasks) ? plan.tasks : [])
    .filter((t) => t && typeof t === 'object' && t.team === team && STATE_ORDER.includes(t.state));
  const groups = new Map();
  for (const t of tasks) {
    const owner = filled(t.owner) ? line(t.owner) : NO_OWNER;
    if (!groups.has(owner)) groups.set(owner, []);
    groups.get(owner).push(t);
  }
  const owners = [...groups.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const people = owners.filter((o) => o !== NO_OWNER).length;
  const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const summary = `What: ${count(tasks.length, 'task', 'tasks')} for ${count(people, 'person', 'people')}. Why: ready and running work from the plan. `
    + `Where: plan/tasks. How: grouped by owner, finishing work first. Impact: nobody is told until a lead confirms.`;
  const body = [`# Daily plan: ${team}, ${date}`, '', DAILY_NOTICE, '', summary, ''];
  for (const owner of owners) {
    body.push(`## ${owner}`, '');
    const list = groups.get(owner).sort((a, b) => STATE_ORDER.indexOf(a.state) - STATE_ORDER.indexOf(b.state)
      || String(a.id).localeCompare(String(b.id)));
    for (const t of list) body.push(`- ${line(t.id)} ${line(t.title)} (${t.state}): ${line(t.result)}`);
    body.push('');
  }
  if (!owners.length) body.push('No ready or running tasks.', '');
  const data = { team, date, state: 'proposed', confirmedBy: null, confirmedAt: null };
  return { path: `teams/${team}/daily/${date}.md`, content: formatFrontMatter(data, `\n${body.join('\n')}`), data };
}

function checkPath(path) {
  const raw = String(path ?? '').replace(/\\/g, '/');
  if (posix.normalize(raw) !== raw || !DAILY_PATH.test(raw)) {
    throw new SleekError(`${JSON.stringify(path)} is not a daily plan path (teams/<team>/daily/<date>.md)`);
  }
  return raw;
}

function readDaily(contextDir, rel) {
  const file = join(contextDir, rel);
  if (!existsSync(file)) return null;
  return { file, ...parseFrontMatter(readFileSync(file, 'utf8')) };
}

/** Write a proposal. A confirmed plan for the same day is never overwritten. Returns the path. */
export function saveDaily(contextDir, proposal) {
  const rel = checkPath(proposal.path);
  const old = readDaily(contextDir, rel);
  if (old && old.data.state === 'confirmed') {
    throw new SleekError(`${rel} is already confirmed by ${old.data.confirmedBy}; it is not proposed again`);
  }
  const file = join(contextDir, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, proposal.content);
  return rel;
}

/** A lead confirms the plan with their name. Returns the new front matter. */
export function confirmDaily(contextDir, path, by, now) {
  const rel = checkPath(path);
  if (!filled(by)) throw new SleekError('confirming a daily plan needs the name of the lead who confirms it (--by)');
  const old = readDaily(contextDir, rel);
  if (!old) throw new SleekError(`No daily plan at ${rel}`);
  if (old.data.state === 'confirmed') throw new SleekError(`${rel} is already confirmed by ${old.data.confirmedBy}`);
  const at = toIso(now);
  const data = { ...old.data, state: 'confirmed', confirmedBy: by.trim(), confirmedAt: at };
  const body = old.body.replace(DAILY_NOTICE, `Confirmed by ${by.trim()} at ${at}. The team can be told now.`);
  writeFileSync(old.file, formatFrontMatter(data, body));
  return data;
}
