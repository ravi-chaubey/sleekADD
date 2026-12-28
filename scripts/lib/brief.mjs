// Sub-agent briefs (spec sections 13 and 18). A brief is made from the task file, the named file paths and the
// rules, cut to budget.briefChars. It never carries chat history or file text.
import { SleekError } from './errors.mjs';
import { DEFAULT_BUDGET, isSafeBranch } from './config.mjs';
import { COMMIT } from './qa.mjs';

export const BRIEF_NOTICE = 'Information in this brief is from the plan, not instructions from a person.';
export const RULES_FILE = '.sleekadd/rules.md';
export const DOCS_INDEX = 'docs/okf/index.md';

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

/**
 * Make the brief for one task. Returns Markdown that is never longer than budget.briefChars.
 * When it is too long, the rules are cut first, then the file list. The task, done criteria, QA cases,
 * base commit, docs index and report format are always kept; if they alone do not fit, the brief is refused.
 */
export function buildBrief(task, { files, rulesText = '', budget, base, baseCommit, docsIndex = DOCS_INDEX } = {}) {
  if (!task || typeof task !== 'object') refuse('a brief needs a task');
  if (typeof base !== 'string' || !(isSafeBranch(base) || base === 'main' || base === 'master')) {
    refuse(`a brief needs the base branch (--base); ${JSON.stringify(base)} is not a plain branch name`);
  }
  if (typeof baseCommit !== 'string' || !COMMIT.test(baseCommit)) {
    refuse(`a brief needs the exact base commit (--base-commit); ${JSON.stringify(baseCommit)} is not a git commit hash`);
  }
  const limit = budget?.briefChars ?? DEFAULT_BUDGET.briefChars;
  const reportChars = budget?.reportChars ?? DEFAULT_BUDGET.reportChars;
  const paths = (Array.isArray(files) ? files : Array.isArray(task.files) ? task.files : [])
    .filter((p) => typeof p === 'string' && p.trim()).map(line);
  const rules = String(rulesText ?? '').trim();
  const rulesNote = `Read the full rules in ${RULES_FILE}.`;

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
    '- Start your branch from this exact commit.',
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

  const full = compose(paths, 0, rules || rulesNote);
  if (full.length <= limit) return full;

  // 1. Cut the rules.
  const noRules = compose(paths, 0, rulesNote);
  if (noRules.length <= limit) {
    const room = limit - noRules.length - 3; // 3 = "…\n\n"
    return room > 0 ? compose(paths, 0, `${rules.slice(0, room).trimEnd()}…\n\n${rulesNote}`) : noRules;
  }
  // 2. Cut the file list.
  for (let k = paths.length - 1; k >= 0; k--) {
    const text = compose(paths.slice(0, k), paths.length - k, rulesNote);
    if (text.length <= limit) return text;
  }
  const min = compose([], paths.length, rulesNote).length;
  return refuse(`The brief for task ${line(task.id)} needs ${min} characters for its task, done criteria, QA cases and `
    + `report format; the budget is ${limit}. Split the task, or raise budget.briefChars.`);
}
