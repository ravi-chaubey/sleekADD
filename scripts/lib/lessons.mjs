// Shared lessons (spec section 24). One file per lesson, in 3W1H1I form.
// A lesson binds only after a named person approves it.
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { join, posix } from 'node:path';
import { SleekError } from './errors.mjs';
import { parseFrontMatter, formatFrontMatter } from './frontmatter.mjs';
import { isSafeId, listFiles, filled, toIso } from './plan.mjs';

const LESSON_PATH = /^teams\/([a-z0-9][a-z0-9-]{0,39})\/lessons\/([a-z0-9][a-z0-9-]*)\.md$/;
const NOT_GIVEN = 'Not given.';

const SLUG_CHARS = 40;

/** A file name part from a title: lower case words joined by dashes, cut at a word boundary to 40 characters. */
export function slugify(title) {
  let s = String(title).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  if (s.length > SLUG_CHARS) {
    const head = s.slice(0, SLUG_CHARS + 1);
    const cut = head.lastIndexOf('-');
    // One word longer than the limit is cut inside the word.
    s = cut > 0 ? head.slice(0, cut) : s.slice(0, SLUG_CHARS);
  }
  return s.replace(/-+$/, '') || 'lesson';
}

function section(text) {
  return filled(text) ? text.trim() : NOT_GIVEN;
}

/** Write a proposed lesson. Returns { path, id, data } with a path relative to contextDir. */
export function addLesson(contextDir, input = {}) {
  const { team, title, rule, by } = input;
  const problems = [];
  if (!filled(team)) problems.push('team is required (--team)');
  else if (!isSafeId(team)) problems.push(`team ${JSON.stringify(team)} must be lower case letters, digits and dashes`);
  if (!filled(title)) problems.push('title is required (--title)');
  if (!filled(rule)) problems.push('rule is required (--rule): the "learn this" rule');
  if (!filled(by)) problems.push('by is required (--by): the name of who learned it');
  if (problems.length) throw new SleekError(`Lesson refused:\n- ${problems.join('\n- ')}`, { code: 'LESSON_REFUSED' });
  const area = input.area === undefined ? [] : (Array.isArray(input.area) ? input.area : String(input.area).split(','))
    .map((a) => String(a).trim()).filter(Boolean);
  const at = toIso(input.now);
  const date = at.slice(0, 10);
  const dir = join(contextDir, 'teams', team, 'lessons');
  const base = `${date}-${slugify(title)}`;
  let id = base;
  for (let n = 2; existsSync(join(dir, `${id}.md`)); n++) id = `${base}-${n}`;
  const data = {
    id, team, state: 'proposed', title: title.trim(), area, rule: rule.trim(), by: by.trim(), date,
    approvedBy: null, approvedAt: null,
  };
  const how = filled(input.how) ? `${input.how.trim()}\n\nLearn this: ${data.rule}` : `Learn this: ${data.rule}`;
  const body = [
    '## What', section(input.what),
    '## Why', section(input.why),
    '## Where', filled(input.where) ? input.where.trim() : (area.length ? area.join(', ') : NOT_GIVEN),
    '## How', how,
    '## Impact', section(input.impact),
  ].join('\n\n') + '\n';
  mkdirSync(dir, { recursive: true });
  const path = `teams/${team}/lessons/${id}.md`;
  writeFileSync(join(contextDir, path), formatFrontMatter(data, `\n${body}`));
  return { path, id, data };
}

function checkPath(path) {
  const p = posix.normalize(String(path).replace(/\\/g, '/'));
  if (p !== String(path).replace(/\\/g, '/') || !LESSON_PATH.test(p)) {
    throw new SleekError(`${JSON.stringify(path)} is not a lesson path (teams/<team>/lessons/<file>.md)`);
  }
  return p;
}

/** Approve a lesson with a person's name. Returns the new front matter. */
export function approveLesson(contextDir, path, by, now) {
  const rel = checkPath(path);
  if (!filled(by)) throw new SleekError('approving a lesson needs the name of the person who approves (--by)');
  const file = join(contextDir, rel);
  if (!existsSync(file)) throw new SleekError(`No lesson at ${rel}`);
  const { data, body } = parseFrontMatter(readFileSync(file, 'utf8'));
  if (data.state === 'approved') throw new SleekError(`Lesson ${rel} is already approved by ${data.approvedBy}`);
  const next = { ...data, state: 'approved', approvedBy: by.trim(), approvedAt: toIso(now) };
  writeFileSync(file, formatFrontMatter(next, body));
  return next;
}

/** All lessons, sorted by path. Each entry is its front matter plus `path`. */
export function listLessons(contextDir) {
  const teamsDir = join(contextDir, 'teams');
  if (!existsSync(teamsDir)) return [];
  const out = [];
  const teams = readdirSync(teamsDir, { withFileTypes: true }).filter((e) => e.isDirectory() && isSafeId(e.name)).map((e) => e.name).sort();
  for (const team of teams) {
    for (const f of listFiles(join(teamsDir, team, 'lessons'), '.md')) {
      const path = `teams/${team}/lessons/${f}`;
      let data;
      try {
        ({ data } = parseFrontMatter(readFileSync(join(contextDir, path), 'utf8')));
      } catch {
        data = { state: 'unreadable' };
      }
      out.push({ ...data, team: data.team || team, path });
    }
  }
  return out.sort((a, b) => a.path.localeCompare(b.path));
}
