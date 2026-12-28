// Declutter (spec section 13): find context that is too large, show a plan, and remove old files only on apply.
// It reads the main files but never changes them. On the context folder it removes only old handoffs and lessons
// that were moved into rules.md, and writes one archive line for each. The full files stay in git history.
import { appendFileSync, existsSync, lstatSync, readFileSync, readdirSync, realpathSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, relative, isAbsolute } from 'node:path';
import { DEFAULT_BUDGET } from './config.mjs';
import { SleekError } from './errors.mjs';
import { parseFrontMatter } from './frontmatter.mjs';
import { listLessons } from './lessons.mjs';
import { isSafeId, listFiles, toIso } from './plan.mjs';
import { cell } from './guide.mjs';

/** Character budgets for files that load at session start. */
export const START_BUDGETS = Object.freeze({ claude: 4000, agent: 6000, rules: 8000, guide: 6000 });

const HANDOFF = /^teams\/([a-z0-9][a-z0-9-]{0,39})\/handoffs\/[A-Za-z0-9][A-Za-z0-9._-]*\.md$/;
const LESSON = /^teams\/([a-z0-9][a-z0-9-]{0,39})\/lessons\/[a-z0-9][a-z0-9-]*\.md$/;
// A shorter rule could match rules.md by chance, so its lesson is kept.
const MIN_RULE_CHARS = 10;
const byString = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

const SUGGEST = {
  claude: 'Keep only a short pointer to .sleekadd/rules.md. Move details to docs/okf/ and link them.',
  agent: 'Move long checklists into a project skill in .claude/skills/, which loads only when needed.',
  rules: 'Keep only binding rules. Move examples and background to docs/okf/ and link them.',
  guide: 'Run `sleekadd guide build --write`. Keep project notes in docs/okf/.',
};

function readOrNull(file) {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

function size(file) {
  const t = readOrNull(file);
  return t === null ? null : t.length;
}

function measure(root, rel, budget, kind) {
  const chars = size(join(root, rel));
  return chars === null ? null : { path: rel, kind, chars, budget, over: chars > budget };
}

/** The files that load at session start, with their size and budget. */
export function measureStartFiles(repoRoot) {
  const out = [measure(repoRoot, 'CLAUDE.md', START_BUDGETS.claude, 'claude')];
  const agents = join(repoRoot, '.claude', 'agents');
  if (existsSync(agents)) {
    for (const f of listFiles(agents, '.md')) out.push(measure(repoRoot, `.claude/agents/${f}`, START_BUDGETS.agent, 'agent'));
  }
  out.push(measure(repoRoot, '.sleekadd/rules.md', START_BUDGETS.rules, 'rules'));
  out.push(measure(repoRoot, '.sleekadd/guide.md', START_BUDGETS.guide, 'guide'));
  return out.filter(Boolean);
}

function teamsIn(contextDir) {
  const dir = join(contextDir, 'teams');
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() && isSafeId(e.name)).map((e) => e.name).sort(byString);
}

function frontMatterOf(file) {
  try {
    return parseFrontMatter(readFileSync(file, 'utf8')).data;
  } catch {
    return {};
  }
}

const filledText = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const norm = (s) => String(s ?? '').replace(/\s+/g, ' ').trim().toLowerCase();

/** The declutter plan. Nothing is changed. */
export function planDeclutter(repoRoot, contextDir, config) {
  const budget = { ...DEFAULT_BUDGET, ...(config?.budget || {}) };
  const startFiles = measureStartFiles(repoRoot);
  const statusFiles = [];
  const oldHandoffs = [];
  let mergedLessons = [];
  if (contextDir) {
    for (const team of teamsIn(contextDir)) {
      const s = measure(contextDir, `teams/${team}/status.md`, budget.statusChars, 'status');
      if (s) statusFiles.push({ ...s, team });
      // Handoff names start with their time, so the name order is the time order.
      const handoffs = listFiles(join(contextDir, 'teams', team, 'handoffs'), '.md')
        .map((f) => `teams/${team}/handoffs/${f}`).filter((p) => HANDOFF.test(p)).sort(byString).reverse();
      for (const path of handoffs.slice(budget.keepHandoffs).reverse()) {
        const d = frontMatterOf(join(contextDir, path));
        const task = filledText(d.task) || 'unknown task';
        const title = filledText(d.title) || `Handoff ${task}${filledText(d.status) ? `, ${d.status.trim()}` : ''}`;
        oldHandoffs.push({ team, path, title, date: filledText(d.date) });
      }
    }
    const rules = norm(readOrNull(join(repoRoot, '.sleekadd/rules.md')));
    mergedLessons = listLessons(contextDir)
      .filter((l) => LESSON.test(l.path) && norm(l.rule).length >= MIN_RULE_CHARS && rules.includes(norm(l.rule)))
      .map((l) => ({ team: LESSON.exec(l.path)[1], path: l.path, title: `Lesson: ${filledText(l.title) || l.path}`, rule: l.rule }));
  }
  const largeMainFiles = startFiles.filter((f) => f.over).map((f) => ({ path: f.path, chars: f.chars, suggestion: SUGGEST[f.kind] }));
  return {
    startFiles,
    statusFiles,
    summaryOver: statusFiles.filter((s) => s.over),
    oldHandoffs,
    mergedLessons,
    largeMainFiles,
  };
}

function refused(path, why) {
  return new SleekError(`Refused to remove ${JSON.stringify(path)}: ${why}`, { code: 'DECLUTTER_REFUSED' });
}

/** Check that path is an old handoff or lesson inside contextDir, with no symlink on the way. Returns its team. */
function checkRemovable(contextDir, item) {
  const path = String(item?.path ?? '');
  const m = HANDOFF.exec(path) || LESSON.exec(path);
  if (!m || path.split('/').some((p) => p === '..' || p === '.')) throw refused(path, 'only old handoffs and lessons are removed');
  if (item.team !== undefined && item.team !== m[1]) throw refused(path, `it is not in team ${item.team}`);
  let cur = contextDir;
  for (const part of path.split('/')) {
    cur = join(cur, part);
    if (lstatSync(cur, { throwIfNoEntry: false })?.isSymbolicLink()) throw refused(path, 'it goes through a symlink');
  }
  const rel = relative(realpathSync(contextDir), realpathSync(join(contextDir, path)));
  if (rel.startsWith('..') || isAbsolute(rel)) throw refused(path, 'it is outside the context folder');
  return m[1];
}

/**
 * Remove the old handoffs and merged lessons of a plan from contextDir.
 * Each removed file gets one line in teams/<team>/archive.md. Returns { removed, changed } as relative paths.
 */
export function applyDeclutter(plan, contextDir, { now, commit } = {}) {
  const items = [...(plan?.oldHandoffs || []), ...(plan?.mergedLessons || [])];
  const date = toIso(now).slice(0, 10);
  const short = typeof commit === 'string' && /^[0-9a-f]{7,64}$/i.test(commit) ? commit.slice(0, 7) : 'unknown';
  // Check every path, and every archive file, before anything is removed.
  const ready = [];
  for (const it of items) {
    const path = String(it?.path ?? '');
    if (!HANDOFF.test(path) && !LESSON.test(path)) throw refused(path, 'only old handoffs and lessons are removed');
    if (!existsSync(join(contextDir, path))) continue;
    const team = checkRemovable(contextDir, it);
    ready.push({ path, team, line: `- ${date} ${path}: ${cell(it.title || path)} (commit ${short})` });
  }
  const byTeam = new Map();
  for (const r of ready) {
    if (!byTeam.has(r.team)) byTeam.set(r.team, []);
    byTeam.get(r.team).push(r);
  }
  for (const team of byTeam.keys()) {
    const rel = `teams/${team}/archive.md`;
    if (lstatSync(join(contextDir, rel), { throwIfNoEntry: false })?.isSymbolicLink()) throw refused(rel, 'the archive is a symlink');
  }
  const removed = [];
  const changed = [];
  for (const team of [...byTeam.keys()].sort(byString)) {
    const list = byTeam.get(team);
    for (const { path } of list) {
      unlinkSync(join(contextDir, path));
      removed.push(path);
    }
    const rel = `teams/${team}/archive.md`;
    const file = join(contextDir, rel);
    if (!existsSync(file)) writeFileSync(file, `# ${team} archive\n\nFiles that declutter removed. The full files stay in git history.\n\n`);
    appendFileSync(file, `${list.map((x) => x.line).join('\n')}\n`);
    changed.push(rel);
  }
  return { removed, changed };
}
