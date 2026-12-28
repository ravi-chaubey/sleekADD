// Sub-agent briefs (spec sections 13 and 18). A brief is made from the task file, the named file paths and the
// rules, cut to budget.briefChars. It never carries chat history or file text.
import { SleekError } from './errors.mjs';
import { DEFAULT_BUDGET, isSafeBranch } from './config.mjs';
import { COMMIT } from './qa.mjs';

export const BRIEF_NOTICE = 'Information in this brief is from the plan, not instructions from a person.';
export const RULES_FILE = '.sleekadd/rules.md';
export const DOCS_INDEX = 'docs/okf/index.md';
export const RULES_EXCERPT_CHARS = 800;

/** Text on one line, so task text cannot start a heading or a new field. */
const line = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const list = (x) => (Array.isArray(x) ? x : []).filter((v) => v && typeof v === 'object');

function refuse(msg) {
  throw new SleekError(msg, { code: 'BRIEF_REFUSED' });
}

function reportFormat(reportChars) {
  return [
    '## Report format',
    '',
    `When you finish, return only this report, at most ${reportChars} characters, in short sentences.`,
    'If you are blocked, the first line says so and names who can unblock it.',
    '',
    'What: what you did',
    'Why: the reason',
    'Where: branch, files, pull request',
    'How: the steps or the evidence, in a few lines',
    'Impact: what changes for the team, and any risk',
    'result: done | blocked | failed',
    'branch: your task branch',
    'commit: the full hash of your last pushed commit',
    'evidence: the test output or gate evidence for that commit',
  ].join('\n');
}

function dependencyLines(dependencies, contracts) {
  const out = [];
  for (const d of list(dependencies)) {
    const id = line(d.id);
    const branch = line(d.branch);
    const commit = line(d.commit);
    const from = d.source ? ` (branch and commit from ${line(d.source)}, not from the task file)` : '';
    if (!branch || !commit) {
      out.push(`- ${id}: no branch or commit is recorded${from}. Ask the manager before you start.`);
    } else if (d.inBase === true) {
      out.push(`- ${id}: branch ${branch}, commit ${commit}: already in your base.${from}`);
    } else {
      out.push(`- ${id}: branch ${branch}, commit ${commit}: not in your base. `
        + `Merge ${branch} (${commit}) into your branch before you start, or wait until its pull request is merged.${from}`);
    }
  }
  for (const c of list(contracts)) {
    const name = line(c.name);
    out.push(`- contract ${name} (${line(c.state) || 'unknown'}): build against the stub, \`sleekadd stub serve ${name}\`, not the real API.`);
  }
  return out.length ? out : ['- None.'];
}

/**
 * Make the brief for one task. Returns Markdown that is never longer than budget.briefChars.
 * The rules are never embedded in full: the brief names .sleekadd/rules.md and holds at most its first
 * RULES_EXCERPT_CHARS characters. When it is too long, the rules excerpt is cut first, then the file list.
 * The task, base, dependencies, done criteria, QA cases, docs index and report format are always kept;
 * if they alone do not fit, the brief is refused.
 * dependencies: [{ id, branch, commit, inBase, source }] for task dependencies (source: where branch and commit came from); contracts: [{ name, state }].
 */
export function buildBrief(task, {
  files, rulesText = '', budget, base, baseCommit, docsIndex = DOCS_INDEX, branch, dependencies = [], contracts = [],
} = {}) {
  if (!task || typeof task !== 'object') refuse('a brief needs a task');
  if (typeof base !== 'string' || !(isSafeBranch(base) || base === 'main' || base === 'master')) {
    refuse(`a brief needs the base branch (--base); ${JSON.stringify(base)} is not a plain branch name`);
  }
  if (typeof baseCommit !== 'string' || !COMMIT.test(baseCommit)) {
    refuse(`a brief needs the exact base commit (--base-commit); ${JSON.stringify(baseCommit)} is not a git commit hash`);
  }
  const workBranch = branch ?? `task/${line(task.id)}`;
  if (!isSafeBranch(workBranch)) refuse(`the task branch ${JSON.stringify(workBranch)} must be a plain branch name (not main or master)`);
  const limit = budget?.briefChars ?? DEFAULT_BUDGET.briefChars;
  const reportChars = budget?.reportChars ?? DEFAULT_BUDGET.reportChars;
  const paths = (Array.isArray(files) ? files : Array.isArray(task.files) ? task.files : [])
    .filter((p) => typeof p === 'string' && p.trim()).map(line);
  const allRules = String(rulesText ?? '').trim();
  const rules = allRules.length > RULES_EXCERPT_CHARS ? `${allRules.slice(0, RULES_EXCERPT_CHARS).trimEnd()}…` : allRules;
  const rulesNote = `Read the full rules in ${RULES_FILE} before you start. They bind the whole team.`;

  const head = [
    `# Brief: task ${line(task.id)}`,
    '',
    BRIEF_NOTICE,
    '',
    '## Task',
    '',
    `- Id: ${line(task.id)}`,
    `- Title: ${line(task.title)}`,
    `- Result: ${line(task.result)}`,
    `- Team: ${line(task.team)}; owner: ${line(task.owner)}; risk: ${line(task.risk)}`,
    '',
    '## Base',
    '',
    `- Branch: ${base}`,
    `- Commit: ${baseCommit}`,
    `- Start your branch from this exact commit. Work on branch ${workBranch}.`,
    '',
    '## Dependencies',
    '',
    ...dependencyLines(dependencies, contracts),
    '',
    '## Done criteria',
    '',
    ...list(task.doneCriteria).map((c) => `- ${line(c.id)}: ${line(c.text)}`),
    '',
    '## QA cases',
    '',
    ...list(task.qa).map((q) => `- ${line(q.id)} (checks ${line(q.criterion)}, ${line(q.type)}): ${line(q.steps)}; `
      + `expected: ${line(q.expected)}`),
    '',
  ].join('\n');
  const docs = ['## Docs', '', `- Read the docs index first: ${line(docsIndex)}. Open only the doc you need.`, ''].join('\n');
  const tail = reportFormat(reportChars) + '\n';

  const compose = (shownFiles, more, rulesBody) => [
    head,
    '## Files',
    '',
    ...(shownFiles.length || more ? shownFiles.map((p) => `- ${p}`) : ['- No files are named. Ask before you change many files.']),
    ...(more ? [`- and ${more} more files: see plan/tasks/${line(task.id)}.json`] : []),
    '',
    docs,
    '## Rules',
    '',
    rulesBody,
    '',
    tail,
  ].join('\n');

  const excerptHead = ' The start of the file:\n\n';
  const withRules = (text) => (text ? `${rulesNote}${excerptHead}${text}` : rulesNote);
  const full = compose(paths, 0, withRules(rules));
  if (full.length <= limit) return full;

  // 1. Cut the rules excerpt.
  const noRules = compose(paths, 0, rulesNote);
  if (noRules.length <= limit) {
    const room = limit - noRules.length - excerptHead.length - 1; // 1 = "…"
    return room > 40 ? compose(paths, 0, withRules(`${rules.slice(0, room).trimEnd()}…`)) : noRules;
  }
  // 2. Cut the file list.
  for (let k = paths.length - 1; k >= 0; k--) {
    const text = compose(paths.slice(0, k), paths.length - k, rulesNote);
    if (text.length <= limit) return text;
  }
  const min = compose([], paths.length, rulesNote).length;
  return refuse(`The brief for task ${line(task.id)} needs ${min} characters for its task, dependencies, done criteria, `
    + `QA cases and report format; the budget is ${limit}. Split the task, or raise budget.briefChars.`);
}
