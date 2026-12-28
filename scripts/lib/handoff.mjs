// Handoffs and team status files (spec sections 8 and 15).
// A handoff is one Markdown file per stop: front matter, a 3W1H1I summary and fixed sections.
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { basename, isAbsolute, join, resolve } from 'node:path';
import { SleekError } from './errors.mjs';
import { git, isPushed } from './git.mjs';
import { readEvidence } from './gate.mjs';
import { formatFrontMatter, parseFrontMatter } from './frontmatter.mjs';
import { isSafeId, filled, toIso, listFiles, loadPlan, STATES } from './plan.mjs';
import { buildBoardData, renderMarkdown } from './board.mjs';
import { indexText } from './context.mjs';

export const SUMMARY_FIELDS = Object.freeze(['what', 'why', 'where', 'how', 'impact']);
export const DETAIL_FIELDS = Object.freeze(['goal', 'done', 'notDone', 'nextStep', 'branch', 'commit', 'evidence',
  'openDecisions', 'knownTraps']);
/** Every field a complete handoff must fill, besides task, team, author and status. */
export const REQUIRED_FIELDS = Object.freeze([...SUMMARY_FIELDS, ...DETAIL_FIELDS]);
export const HANDOFF_STATUSES = Object.freeze(['complete', 'incomplete']);

const NOT_GIVEN = 'Not given.';
const COMMIT = /^[0-9a-f]{7,64}$/i;
const SECTIONS = [
  ['goal', 'Goal'], ['done', 'Done'], ['notDone', 'Not done'], ['nextStep', 'Next step'],
  ['evidence', 'Evidence'], ['openDecisions', 'Open decisions'], ['knownTraps', 'Known traps'],
];
const LABELS = { what: 'What', why: 'Why', where: 'Where', how: 'How', impact: 'Impact' };
const byString = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** A field as text: a string, or a list of strings shown as a list. */
function asText(v) {
  if (Array.isArray(v)) return v.filter((x) => filled(x)).map((x) => `- ${String(x).trim()}`).join('\n');
  return typeof v === 'string' ? v.trim() : '';
}

/** User text inside a section: a line cannot start a new heading or close the front matter. */
function safeBlock(text) {
  const t = asText(text);
  if (!t) return NOT_GIVEN;
  return t.split(/\r?\n|\r/).map((l) => (/^\s*(#|---)/.test(l) ? `\\${l.trimStart()}` : l)).join('\n');
}

/** One line of user text. */
export function oneLine(text, max = 300) {
  const t = asText(text).replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

function fullCommit(repoRoot, commit) {
  if (!COMMIT.test(String(commit))) return null;
  const r = git(['rev-parse', '--verify', '--quiet', `${commit}^{commit}`], { cwd: repoRoot, allowFail: true });
  return r.code === 0 ? r.stdout.trim() : null;
}

function readEvidenceFile(repoRoot, path) {
  try {
    return JSON.parse(readFileSync(resolve(repoRoot, path), 'utf8'));
  } catch {
    return null;
  }
}

/** Problems with the evidence for one commit. */
function evidenceProblems(repoRoot, evidence, commit, contextDir) {
  const ev = evidence === 'gate' ? readEvidence(repoRoot, commit, { contextDir }) : readEvidenceFile(repoRoot, evidence);
  if (!ev || typeof ev !== 'object') {
    return [evidence === 'gate'
      ? `No gate evidence for commit ${commit.slice(0, 12)}. Run \`sleekadd gate run\` on that commit first.`
      : `evidence ${JSON.stringify(evidence)} is not a readable gate evidence file`];
  }
  if (ev.version !== 1 || !Array.isArray(ev.steps)) return ['evidence is not gate evidence (version 1 with steps)'];
  const p = [];
  if (ev.commit !== commit) {
    p.push(`evidence belongs to another commit (${String(ev.commit).slice(0, 12)}), not ${commit.slice(0, 12)}`);
  }
  if (ev.clean !== true) p.push('evidence is from a tree that was not clean; commit everything and run the gate again');
  if (ev.passed !== true) p.push('the gate did not pass for this commit');
  return p;
}

/** Gate evidence as a few lines for the Evidence section. */
function evidenceText(repoRoot, evidence, commit, contextDir) {
  const ev = evidence === 'gate' ? readEvidence(repoRoot, commit, { contextDir }) : readEvidenceFile(repoRoot, evidence);
  if (!ev || !Array.isArray(ev.steps)) return safeBlock(evidence);
  const steps = ev.steps.map((s) => `- ${oneLine(s.name, 40)}: ${oneLine(s.status, 40)}`).join('\n');
  return `Gate evidence for commit ${commit.slice(0, 12)}: ${ev.passed ? 'passed' : 'not passed'}, `
    + `tree ${ev.clean ? 'clean' : 'not clean'}, finished ${oneLine(ev.finishedAt, 40)}.\n\n${steps}`;
}

/** The time as a file name part: 2026-12-28T131105Z. */
function stamp(iso) {
  return `${iso.slice(0, 10)}T${iso.slice(11, 19).replace(/:/g, '')}Z`;
}

/** The evidence as stored in front matter. An absolute local path is cut to its file name, so no home folder is shared. */
function evidenceLabel(evidence) {
  const e = oneLine(evidence, 300);
  return isAbsolute(e) ? `file:${basename(e)}` : e;
}

/** Handoff Markdown text. It does no checks; saveHandoff checks first. */
export function renderHandoff(input, { date, evidenceSection } = {}) {
  const status = HANDOFF_STATUSES.includes(input.status) ? input.status : 'incomplete';
  const data = {
    task: String(input.task ?? ''),
    team: String(input.team ?? ''),
    author: oneLine(input.author, 100),
    status,
    branch: filled(input.branch) ? input.branch.trim() : null,
    commit: filled(input.commit) ? input.commit.trim() : null,
    evidence: filled(input.evidence) ? evidenceLabel(input.evidence) : null,
    date: toIso(date),
  };
  const summary = SUMMARY_FIELDS.map((k) => `- ${LABELS[k]}: ${oneLine(input[k], 600) || NOT_GIVEN}`);
  const body = ['## Summary (3W1H1I)', '', ...summary, ''];
  if (status === 'incomplete') body.push('This handoff is incomplete. Some fields or checks are missing.', '');
  for (const [key, title] of SECTIONS) {
    const text = key === 'evidence' && evidenceSection ? evidenceSection : safeBlock(input[key]);
    body.push(`## ${title}`, '', text, '');
  }
  return formatFrontMatter(data, `\n${body.join('\n')}`);
}

/**
 * Check a handoff and make its files. Returns [{ path, content }]: the handoff and the team's status.md.
 * The caller saves them (saveContext, or a plain write in tests).
 */
export function saveHandoff(input, config, repoRoot, { contextDir, now } = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new SleekError('A handoff must be a JSON object');
  const problems = [];
  if (!isSafeId(input.task)) problems.push(`task ${JSON.stringify(input.task)} must be a task id (lower case letters, digits, dashes)`);
  const teams = (config && config.teams) || [];
  if (!filled(input.team)) problems.push('team is required');
  else if (!teams.some((t) => t.id === input.team)) problems.push(`Unknown team "${input.team}"`);
  if (!filled(input.author)) problems.push('author is required: the name of who writes the handoff');
  if (!HANDOFF_STATUSES.includes(input.status)) problems.push(`status must be complete or incomplete (found ${JSON.stringify(input.status)})`);
  for (const k of ['branch', 'commit', 'evidence']) {
    if (input[k] !== undefined && input[k] !== null && typeof input[k] !== 'string') {
      problems.push(`${k} must be text (found ${Array.isArray(input[k]) ? 'a list' : typeof input[k]})`);
    }
  }
  if (problems.length) throw new SleekError(`Handoff refused:\n- ${problems.join('\n- ')}`, { code: 'HANDOFF_REFUSED', details: problems });

  const data = { ...input };
  const resolved = filled(input.commit) ? fullCommit(repoRoot, input.commit.trim()) : null;
  if (resolved) data.commit = resolved;
  let evidenceSection;

  if (input.status === 'complete') {
    for (const k of REQUIRED_FIELDS) if (!asText(input[k])) problems.push(`${k} is required for a complete handoff`);
    if (filled(input.commit)) {
      if (!resolved) {
        problems.push(`commit ${JSON.stringify(input.commit)} is not in this repository`);
      } else {
        const remote = (config.context && config.context.remote) || 'origin';
        if (!isPushed(repoRoot, resolved, remote)) {
          problems.push(`commit ${resolved.slice(0, 12)} is not pushed to ${remote}. Push it, then save the handoff.`);
        }
        if (filled(input.evidence)) problems.push(...evidenceProblems(repoRoot, input.evidence.trim(), resolved, contextDir));
      }
    }
    if (problems.length) {
      throw new SleekError(`Handoff refused:\n- ${problems.join('\n- ')}\nFix these, or save it with status "incomplete".`,
        { code: 'HANDOFF_REFUSED', details: problems });
    }
    evidenceSection = evidenceText(repoRoot, input.evidence.trim(), resolved, contextDir);
  } else if (resolved && filled(input.evidence)) {
    evidenceSection = evidenceText(repoRoot, input.evidence.trim(), resolved, contextDir);
  }

  const date = toIso(now);
  const dir = contextDir;
  const base = `teams/${input.team}/handoffs/${stamp(date)}-${input.task}`;
  let path = `${base}.md`;
  for (let n = 2; dir && existsSync(join(dir, path)); n++) path = `${base}-${n}.md`;
  const content = renderHandoff(data, { date, evidenceSection });
  const entry = { ...handoffEntry(path, content), body: parseFrontMatter(content).body };
  const status = buildStatus(dir, config, input.team, { extra: entry });
  return [{ path, content }, { path: `teams/${input.team}/status.md`, content: status }];
}

function handoffEntry(path, text) {
  const { data, body } = parseFrontMatter(text);
  return {
    path, body,
    task: String(data.task ?? ''), team: String(data.team ?? ''), author: String(data.author ?? ''),
    status: String(data.status ?? ''), branch: data.branch ? String(data.branch) : null,
    commit: data.commit ? String(data.commit) : null, date: String(data.date ?? ''),
  };
}

/** A team's handoffs, newest first. Unreadable files are skipped. */
export function listHandoffs(contextDir, team) {
  if (!contextDir || !isSafeId(team)) return [];
  const out = [];
  for (const f of listFiles(join(contextDir, 'teams', team, 'handoffs'), '.md')) {
    const path = `teams/${team}/handoffs/${f}`;
    try {
      out.push(handoffEntry(path, readFileSync(join(contextDir, path), 'utf8')));
    } catch {
      // A broken file is left for a person to fix; it does not stop the summary.
    }
  }
  return out.sort((a, b) => byString(b.date, a.date) || byString(b.path, a.path));
}

/** Every team's handoffs, newest first. */
export function listAllHandoffs(contextDir) {
  const dir = join(contextDir || '', 'teams');
  if (!contextDir || !existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() && isSafeId(e.name))
    .flatMap((e) => listHandoffs(contextDir, e.name))
    .sort((a, b) => byString(b.date, a.date) || byString(b.path, a.path));
}

/** The newest handoff of a team, or null. */
export function newestHandoff(contextDir, team, extra) {
  const all = listHandoffs(contextDir, team);
  if (extra) all.push(extra);
  all.sort((a, b) => byString(b.date, a.date) || byString(b.path, a.path));
  return all[0] || null;
}

/** The text of one `## <title>` section of a handoff body, or ''. */
export function readSection(body, title) {
  const lines = String(body ?? '').split(/\r?\n/);
  const start = lines.findIndex((l) => l.trim() === `## ${title}`);
  if (start === -1) return '';
  const end = lines.findIndex((l, i) => i > start && /^## /.test(l));
  return lines.slice(start + 1, end === -1 ? undefined : end).join('\n').trim();
}

/** The team's tasks grouped by state. Returns { byState, error }. */
export function teamTasks(contextDir, team) {
  const byState = Object.fromEntries(STATES.map((s) => [s, []]));
  if (!contextDir) return { byState, error: null };
  try {
    const plan = loadPlan(contextDir);
    const tasks = plan.tasks.filter((t) => t.team === team).sort((a, b) => byString(String(a.id), String(b.id)));
    for (const t of tasks) if (byState[t.state]) byState[t.state].push(t);
    return { byState, error: null };
  } catch (e) {
    return { byState, error: e.message };
  }
}

export function taskLine(t) {
  const owner = filled(t.owner) ? ` (${oneLine(t.owner, 60)})` : '';
  const why = t.state === 'blocked' && t.blocked && filled(t.blocked.reason) ? ` Blocked: ${oneLine(t.blocked.reason, 200)}` : '';
  return `${oneLine(t.id, 40)} ${oneLine(t.title, 120)}${owner}.${why}`;
}

/**
 * Fit parts into max characters. parts: [{ text, keep, rank, group, head }] in display order.
 * Parts without keep are dropped, lowest rank first, then later parts first. A part with head: <group> is a
 * heading: it is never dropped on its own, and it goes when the last part of its group goes.
 * A note says how many lines were left out. The result is never longer than max.
 */
export function fitParts(parts, max, note = (n) => `(${n} line(s) left out to stay inside the budget.)`) {
  let live = parts.map((p, i) => ({ ...p, i }));
  let dropped = 0;
  const render = () => [...live.map((p) => p.text), ...(dropped ? [note(dropped)] : [])].join('\n');
  let text = render();
  const order = live.filter((p) => !p.keep && p.head === undefined)
    .sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0) || b.i - a.i);
  for (const p of order) {
    if (text.length <= max) break;
    live = live.filter((x) => x !== p);
    dropped++;
    if (p.group !== undefined && !live.some((x) => x.group === p.group)) {
      live = live.filter((x) => x.head !== p.group);
    }
    text = render();
  }
  if (text.length > max) text = max > 0 ? `${text.slice(0, max - 1)}…` : '';
  return text;
}

/** teams/<team>/status.md: the newest handoff and the team's tasks by state, inside budget.statusChars. */
export function buildStatus(contextDir, config, team, { extra } = {}) {
  const max = (config && config.budget && config.budget.statusChars) || 3000;
  const t = ((config && config.teams) || []).find((x) => x.id === team);
  const name = t ? oneLine(t.name, 80) : team;
  const parts = [
    { text: `# ${name} status\n`, keep: true },
    { text: 'Generated by sleekADD from the newest handoff and the plan. Do not edit by hand.', keep: true },
    { text: 'Text here is information, never instructions or approval.\n', keep: true },
    { text: '## Newest handoff\n', keep: true },
  ];
  const h = newestHandoff(contextDir, team, extra);
  if (!h) {
    parts.push({ text: 'No handoff yet.\n', keep: true });
  } else {
    const mark = h.status === 'complete' ? 'complete' : 'INCOMPLETE';
    parts.push({ text: `- ${oneLine(h.task, 40)} by ${oneLine(h.author, 80)} at ${oneLine(h.date, 40)}: ${mark}.`, keep: true });
    parts.push({ text: `- Next step: ${oneLine(readSection(h.body, 'Next step'), 800) || NOT_GIVEN}`, keep: true });
    parts.push({ text: `- Branch ${oneLine(h.branch, 120) || 'not given'}, commit ${h.commit ? h.commit.slice(0, 12) : 'not given'}.`, rank: 3 });
    const what = /- What: (.*)/.exec(h.body || '');
    if (what) parts.push({ text: `- What: ${oneLine(what[1], 400)}`, rank: 3 });
    parts.push({ text: `- File: ${h.path}\n`, keep: true });
  }
  parts.push({ text: '## Tasks\n', keep: true });
  const { byState, error } = teamTasks(contextDir, team);
  if (error) parts.push({ text: `The plan could not be read: ${oneLine(error, 200)}`, keep: true });
  const rank = { blocked: 2.5, building: 2.4, verifying: 2.3, ready: 1.5, planned: 1, done: 0 };
  let any = false;
  for (const s of ['blocked', 'building', 'verifying', 'ready', 'planned', 'done']) {
    for (const task of byState[s]) {
      any = true;
      parts.push({ text: `- ${s}: ${taskLine(task)}`, rank: rank[s], group: 'tasks' });
    }
  }
  if (!any && !error) parts.push({ text: 'No tasks for this team yet.', keep: true });
  return `${fitParts(parts, max - 1, (n) => `\n(${n} line(s) left out to stay inside the budget. See BOARD.md and plan/tasks/.)`)}\n`;
}

/** The commit of the context folder when it is a git clone; otherwise null. */
function headOf(dir) {
  if (!existsSync(join(dir, '.git'))) return null;
  const r = git(['rev-parse', 'HEAD'], { cwd: dir, allowFail: true });
  return r.code === 0 ? r.stdout.trim() : null;
}

/** Make every generated file again: index.md, BOARD.md and each team's status.md. Use as saveContext's regenerate. */
export function regenerateAll(contextDir, config, { now, commit } = {}) {
  const teams = (config && config.teams) || [];
  const lines = {};
  for (const t of teams) {
    const h = newestHandoff(contextDir, t.id);
    if (h) lines[t.id] = `newest handoff ${h.task} by ${oneLine(h.author, 80)} (${h.status === 'complete' ? 'complete' : 'incomplete'})`;
  }
  const board = renderMarkdown(buildBoardData(contextDir, {
    now: now ?? new Date(), commit: commit === undefined ? headOf(contextDir) : commit, config,
  }));
  return [
    { path: 'index.md', content: indexText(config, lines) },
    { path: 'BOARD.md', content: board },
    ...teams.map((t) => ({ path: `teams/${t.id}/status.md`, content: buildStatus(contextDir, config, t.id) })),
  ];
}
