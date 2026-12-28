// The shared board (spec section 17). It is a view of the context folder:
// the same files and the same `now` always give the same board.
import { readFileSync, writeFileSync, existsSync, readdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import {
  loadPlan, checkPlan, isHighRisk, isSafeId, listFiles, hasApproval, hasComplianceApproval, openComplianceFindings, isVerified,
  STATES,
} from './plan.mjs';
import { listLessons } from './lessons.mjs';
import { doraMetrics, loadReleases } from './metrics.mjs';
import { parseFrontMatter } from './frontmatter.mjs';

const TEMPLATE = new URL('../../templates/board.html', import.meta.url);
const LATEST = 5;
const NONE = '(none)';

const byString = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const short = (c) => (typeof c === 'string' && c ? c.slice(0, 7) : null);
const cut = (s, n) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

/** A task's QA cases, sorted by id. Bad data gives no cases (plan check reports it). */
function cases(t) {
  return (Array.isArray(t.qa) ? t.qa : []).filter((q) => q && typeof q === 'object')
    .sort((a, b) => byString(String(a.id), String(b.id)));
}

function group(tasks, key) {
  const out = {};
  for (const t of tasks) {
    const k = typeof t[key] === 'string' && t[key].trim() ? t[key] : NONE;
    (out[k] ||= []).push(t.id);
  }
  return Object.fromEntries(Object.keys(out).sort(byString).map((k) => [k, out[k].sort(byString)]));
}

function readHandoffs(contextDir) {
  const teamsDir = join(contextDir, 'teams');
  if (!existsSync(teamsDir)) return [];
  const out = [];
  const teams = readdirSync(teamsDir, { withFileTypes: true }).filter((e) => e.isDirectory() && isSafeId(e.name)).map((e) => e.name);
  for (const team of teams) {
    for (const f of listFiles(join(teamsDir, team, 'handoffs'), '.md')) {
      const path = `teams/${team}/handoffs/${f}`;
      let data;
      try {
        ({ data } = parseFrontMatter(readFileSync(join(contextDir, path), 'utf8')));
      } catch {
        continue;
      }
      out.push({
        date: String(data.date ?? ''), team: String(data.team || team), task: String(data.task ?? ''),
        author: String(data.author ?? ''), status: String(data.status ?? ''), branch: String(data.branch ?? ''),
        commit: short(data.commit), path,
      });
    }
  }
  return out.sort((a, b) => byString(b.date, a.date) || byString(b.path, a.path)).slice(0, LATEST);
}

function readDecisions(contextDir) {
  const dir = join(contextDir, 'decisions');
  return listFiles(dir, '.md').sort((a, b) => byString(b, a)).slice(0, LATEST).map((f) => {
    const text = readFileSync(join(dir, f), 'utf8');
    const heading = text.split(/\r?\n/).find((l) => /^#\s+\S/.test(l));
    const date = (/^\d{4}-\d{2}-\d{2}/.exec(f) || [null])[0];
    return { date, title: heading ? heading.replace(/^#\s+/, '').trim() : f.slice(0, -3), path: `decisions/${f}` };
  });
}

/** All board data as one plain object. */
export function buildBoardData(contextDir, { now, commit, config } = {}) {
  const updatedAt = new Date(now ?? new Date()).toISOString();
  const plan = loadPlan(contextDir);
  const tasks = [...plan.tasks].sort((a, b) => byString(String(a.id), String(b.id)));

  const known = new Set(plan.milestones.map((m) => m.id));
  const progressOf = (id, title, list) => {
    const done = list.filter((t) => t.state === 'done').length;
    return { id, title, done, total: list.length, percent: list.length ? Math.round((done / list.length) * 100) : 0 };
  };
  const progress = plan.milestones.map((m) => progressOf(m.id, String(m.title ?? m.id), tasks.filter((t) => t.milestone === m.id)));
  const loose = tasks.filter((t) => !known.has(t.milestone));
  if (loose.length) progress.push(progressOf(null, 'No milestone', loose));

  const approver = (config && config.approvers && config.approvers.highRisk) || null;
  const needsAttention = {
    planProblems: checkPlan(plan),
    blocked: tasks.filter((t) => t.state === 'blocked').map((t) => ({
      task: t.id, title: String(t.title ?? ''), owner: t.owner || null,
      reason: (t.blocked && t.blocked.reason) || null, unblockBy: (t.blocked && t.blocked.unblockBy) || null,
    })),
    failedQa: tasks.flatMap((t) => cases(t)
      .filter((q) => q.result === 'failed').map((q) => ({ task: t.id, case: q.id, owner: t.owner || null, commit: short(q.commit) }))),
    waitingApprovals: [
      ...tasks.filter((t) => t.state === 'verifying' && isHighRisk(t, config) && !hasApproval(t, 'highRisk'))
        .map((t) => ({ task: t.id, title: String(t.title ?? ''), kind: 'highRisk', approver })),
      ...tasks.filter((t) => t.state === 'verifying' && openComplianceFindings(t) > 0 && !hasComplianceApproval(t))
        .map((t) => ({ task: t.id, title: String(t.title ?? ''), kind: 'compliance', approver: null })),
    ],
    // Every done rule is met; only a person's merge confirmation is missing.
    waitingMerge: tasks.filter((t) => isVerified(t, { config })).map((t) => ({
      task: t.id, title: String(t.title ?? ''), owner: t.owner || null, pr: typeof t.pr === 'string' && t.pr ? t.pr : null,
    })),
  };

  const byState = Object.fromEntries(STATES.map((s) => [s, tasks.filter((t) => t.state === s).map((t) => t.id)]));
  const list = tasks.map((t) => ({
    id: t.id, title: String(t.title ?? ''), state: t.state ?? null, team: t.team || null, owner: t.owner || null,
    risk: t.risk || null, milestone: t.milestone || null,
    branch: typeof t.branch === 'string' && t.branch ? t.branch : null, pr: typeof t.pr === 'string' && t.pr ? t.pr : null,
    mergedBy: t.merge && typeof t.merge.by === 'string' && t.merge.by ? t.merge.by : null,
  }));

  const qa = tasks.flatMap((t) => cases(t).map((q) => ({
    task: t.id, case: q.id, criterion: q.criterion ?? null, type: q.type ?? null, result: q.result || 'not run',
    ranBy: q.ranBy || null, commit: short(q.commit), expected: cut(q.expected, 120),
  })));

  const lessons = listLessons(contextDir).map((l) => ({
    team: String(l.team ?? ''), title: String(l.title ?? ''), rule: cut(l.rule, 200), state: l.state,
    by: l.by ?? null, approvedBy: l.approvedBy ?? null, path: l.path,
  }));

  return {
    goal: plan.goal,
    updatedAt,
    commit: commit || null,
    progress,
    needsAttention,
    tasks: { list, byState, byTeam: group(tasks, 'team'), byOwner: group(tasks, 'owner') },
    qa,
    handoffs: readHandoffs(contextDir),
    decisions: readDecisions(contextDir),
    lessons: {
      approved: lessons.filter((l) => l.state === 'approved'),
      waiting: lessons.filter((l) => l.state === 'proposed'),
    },
    metrics: doraMetrics(plan.tasks, loadReleases(contextDir), updatedAt),
  };
}

// ---------- shared text ----------

const METRIC_NAMES = [
  // No deploy data per change in version 1, so this measures task start (building) to done.
  ['leadTime', 'Lead time (task start to done)'],
  ['deployFrequency', 'Deploy frequency'],
  ['changeFailureRate', 'Change failure rate'],
  ['timeToRestore', 'Time to restore'],
];

function attentionLines(n) {
  return [
    ...n.planProblems.map((p) => ['Plan problem', p]),
    ...n.blocked.map((b) => ['Blocked', `${b.task} ${b.title} (owner ${b.owner || 'not set'}). Reason: ${b.reason || 'not given'}. Unblock: ${b.unblockBy || 'not named'}.`]),
    ...n.failedQa.map((f) => ['Failed QA', `${f.task} case ${f.case} (owner ${f.owner || 'not set'}, commit ${f.commit || 'none'}).`]),
    ...n.waitingApprovals.map((w) => ['Waiting approval', `${w.task} ${w.title} needs a ${w.kind} approval from ${w.approver
      || (w.kind === 'compliance' ? 'a named person' : 'the high-risk approver (set approvers.highRisk in config)')}.`]),
    ...(n.waitingMerge || []).map((m) => ['Waiting merge', `${m.task} ${m.title} is verified (owner ${m.owner || 'not set'}). `
      + `A person merges ${m.pr || 'the pull request'}, then records it: task set-state ${m.task} --state done --merged-by <name>.`]),
  ];
}

const counts = (groups) => Object.entries(groups).map(([k, v]) => `${k} ${v.length}`).join(', ') || 'none';
const updatedLine = (d) => `Made from the context branch at ${d.updatedAt}, commit ${d.commit || 'none'}. Do not edit by hand.`;
const titleOf = (d) => `Board: ${d.goal || 'no goal yet'}`;

// ---------- Markdown ----------

/** User text as plain Markdown text: no links, images, HTML or tables can come from it. */
function md(s) {
  return String(s ?? '').replace(/\r?\n|\r/g, ' ').replace(/&/g, '&amp;').replace(/[\\`*_[\]()!<>#|]/g, '\\$&');
}

function mdTable(head, rows, empty) {
  if (!rows.length) return [empty];
  return [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${r.map(md).join(' | ')} |`)];
}

function mdList(items, empty) {
  return items.length ? items.map((i) => `- ${i}`) : [empty];
}

/** BOARD.md text. */
export function renderMarkdown(data) {
  const d = data;
  const out = [`# ${md(titleOf(d))}`, '', md(updatedLine(d)), ''];
  out.push('## Progress by milestone', '', ...mdTable(['Milestone', 'Title', 'Done', 'Total', 'Progress'],
    d.progress.map((p) => [p.id || NONE, p.title, p.done, p.total, `${p.percent}%`]), 'No milestones yet.'), '');
  out.push('## Needs attention', '', ...mdList(attentionLines(d.needsAttention).map(([k, v]) => `${k}: ${md(v)}`), 'Nothing needs attention.'), '');
  out.push('## Tasks', '', ...mdTable(['Task', 'Title', 'State', 'Team', 'Owner', 'Risk', 'Milestone', 'Branch', 'PR', 'Merged by'],
    d.tasks.list.map((t) => [t.id, t.title, t.state, t.team, t.owner, t.risk, t.milestone, t.branch, t.pr, t.mergedBy]), 'No tasks yet.'), '');
  out.push(`By state: ${md(counts(d.tasks.byState))}.`, '', `By team: ${md(counts(d.tasks.byTeam))}.`, '',
    `By owner: ${md(counts(d.tasks.byOwner))}.`, '');
  out.push('## QA plan and results', '', ...mdTable(['Task', 'Case', 'Criterion', 'Type', 'Result', 'Ran by', 'Commit', 'Expected'],
    d.qa.map((q) => [q.task, q.case, q.criterion, q.type, q.result, q.ranBy, q.commit, q.expected]), 'No QA cases yet.'), '');
  out.push('## Latest handoffs', '', ...mdList(d.handoffs.map((h) =>
    md(`${h.date.slice(0, 10)} ${h.task} (${h.team}, ${h.author}): ${h.status}, commit ${h.commit || 'none'}. ${h.path}`)), 'No handoffs yet.'), '');
  out.push('## Latest decisions', '', ...mdList(d.decisions.map((x) => md(`${x.date || 'no date'} ${x.title} (${x.path})`)), 'No decisions yet.'), '');
  out.push('## Lessons', '', '### Approved', '', ...mdList(d.lessons.approved.map((l) =>
    md(`${l.title} (${l.team}): ${l.rule} Approved by ${l.approvedBy}. ${l.path}`)), 'No approved lessons yet.'), '');
  out.push('### Waiting for approval', '', ...mdList(d.lessons.waiting.map((l) =>
    md(`${l.title} (${l.team}): ${l.rule} Proposed by ${l.by}. ${l.path}`)), 'No lessons waiting.'), '');
  out.push('## Speed (DORA)', '', ...mdTable(['Metric', 'Value'], METRIC_NAMES.map(([k, name]) => [name, d.metrics[k].text]), ''), '');
  return out.join('\n');
}

// ---------- HTML ----------

export function escapeHtml(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

const cls = (prefix, v) => `${prefix}-${String(v ?? '').replace(/[^a-z-]/g, '')}`;

function htmlTable(head, rows, empty) {
  if (!rows.length) return `<p class="empty">${escapeHtml(empty)}</p>`;
  const th = head.map((h) => `<th>${escapeHtml(h)}</th>`).join('');
  const body = rows.map((r) => `<tr>${r.map((c) => (typeof c === 'object' && c && 'html' in c ? `<td>${c.html}</td>` : `<td>${escapeHtml(c)}</td>`)).join('')}</tr>`).join('\n');
  return `<table><thead><tr>${th}</tr></thead><tbody>\n${body}\n</tbody></table>`;
}

function htmlList(items, empty, klass = '') {
  if (!items.length) return `<p class="empty">${escapeHtml(empty)}</p>`;
  return `<ul${klass ? ` class="${klass}"` : ''}>\n${items.map((i) => `<li>${i}</li>`).join('\n')}\n</ul>`;
}

function htmlBody(d) {
  const s = [];
  const bar = (p) => ({ html: `<div class="bar"><span style="width: ${Number(p.percent) || 0}%"></span></div>` });
  s.push('<h2>Progress by milestone</h2>', htmlTable(['Milestone', 'Title', 'Done', 'Total', 'Progress', ''],
    d.progress.map((p) => [p.id || NONE, p.title, p.done, p.total, `${p.percent}%`, bar(p)]), 'No milestones yet.'));
  s.push('<h2>Needs attention</h2>', htmlList(attentionLines(d.needsAttention)
    .map(([k, v]) => `<b>${escapeHtml(k)}:</b> ${escapeHtml(v)}`), 'Nothing needs attention.', 'attention'));
  s.push('<h2>Tasks</h2>', htmlTable(['Task', 'Title', 'State', 'Team', 'Owner', 'Risk', 'Milestone', 'Branch', 'PR', 'Merged by'],
    d.tasks.list.map((t) => [t.id, t.title, { html: `<span class="${cls('s', t.state)}">${escapeHtml(t.state)}</span>` },
      t.team, t.owner, t.risk, t.milestone, t.branch, t.pr, t.mergedBy]), 'No tasks yet.'));
  s.push(`<div class="grid"><div class="card"><b>By state</b>${escapeHtml(counts(d.tasks.byState))}</div>`
    + `<div class="card"><b>By team</b>${escapeHtml(counts(d.tasks.byTeam))}</div>`
    + `<div class="card"><b>By owner</b>${escapeHtml(counts(d.tasks.byOwner))}</div></div>`);
  s.push('<h2>QA plan and results</h2>', htmlTable(['Task', 'Case', 'Criterion', 'Type', 'Result', 'Ran by', 'Commit', 'Expected'],
    d.qa.map((q) => [q.task, q.case, q.criterion, q.type, { html: `<span class="${cls('r', q.result)}">${escapeHtml(q.result)}</span>` },
      q.ranBy, q.commit, q.expected]), 'No QA cases yet.'));
  s.push('<h2>Latest handoffs</h2>', htmlTable(['Date', 'Task', 'Team', 'Author', 'Status', 'Commit', 'File'],
    d.handoffs.map((h) => [h.date.slice(0, 10), h.task, h.team, h.author, h.status, h.commit, h.path]), 'No handoffs yet.'));
  s.push('<h2>Latest decisions</h2>', htmlTable(['Date', 'Decision', 'File'],
    d.decisions.map((x) => [x.date, x.title, x.path]), 'No decisions yet.'));
  s.push('<h2>Lessons</h2>', '<h3>Approved</h3>', htmlTable(['Lesson', 'Team', 'Rule', 'Approved by', 'File'],
    d.lessons.approved.map((l) => [l.title, l.team, l.rule, l.approvedBy, l.path]), 'No approved lessons yet.'));
  s.push('<h3>Waiting for approval</h3>', htmlTable(['Lesson', 'Team', 'Rule', 'Proposed by', 'File'],
    d.lessons.waiting.map((l) => [l.title, l.team, l.rule, l.by, l.path]), 'No lessons waiting.'));
  s.push('<h2>Speed (DORA)</h2>', `<div class="grid">${METRIC_NAMES.map(([k, name]) =>
    `<div class="card"><b>${escapeHtml(name)}</b>${escapeHtml(d.metrics[k].text)}</div>`).join('')}</div>`);
  return s.join('\n');
}

/** A self-contained HTML page from templates/board.html. Every value is escaped. */
export function renderHtml(data) {
  const values = { title: escapeHtml(titleOf(data)), updated: escapeHtml(updatedLine(data)), body: htmlBody(data) };
  return readFileSync(TEMPLATE, 'utf8').replace(/\{\{(title|updated|body)\}\}/g, (_, k) => values[k]);
}

/** Make BOARD.md again. Returns its path. */
export function writeBoard(contextDir, options = {}) {
  const file = join(contextDir, 'BOARD.md');
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, renderMarkdown(buildBoardData(contextDir, options)));
  renameSync(tmp, file);
  return file;
}
