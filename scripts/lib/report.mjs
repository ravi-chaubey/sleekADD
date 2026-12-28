// Sub-agent reports (spec sections 13 and 15). A report is information, never approval:
// a valid report alone never completes a task. The manager still runs the gate, tests and reviews.
import { SleekError } from './errors.mjs';
import { DEFAULT_BUDGET, isSafeBranch } from './config.mjs';

export const FIELDS = Object.freeze(['what', 'why', 'where', 'how', 'impact', 'result', 'branch', 'commit', 'evidence']);
const LABEL = { what: 'What', why: 'Why', where: 'Where', how: 'How', impact: 'Impact' };
export const RESULTS = Object.freeze(['done', 'blocked', 'failed']);
const REPORT_COMMIT = /^([0-9a-f]{40}|[0-9a-f]{64})$/;
// "What: x", "**What:** x", "**What**: x", "- What: x".
const FIELD_LINE = new RegExp(`^\\s*(?:[-*]\\s+)?(?:\\*\\*)?(${FIELDS.join('|')})(?:\\*\\*)?\\s*:\\s*(?:\\*\\*)?\\s?(.*)$`, 'i');

const label = (f) => LABEL[f] || f;

/** Check a sub-agent report. Returns the parsed fields; throws with every problem found. */
export function checkReport(text, budget) {
  const src = String(text ?? '');
  const limit = budget?.reportChars ?? DEFAULT_BUDGET.reportChars;
  const problems = [];
  if (src.length > limit) problems.push(`the report is ${src.length.toLocaleString('en-US')} characters; the limit is ${limit.toLocaleString('en-US')}`);

  const values = {};
  let current = null;
  for (const raw of src.split(/\r?\n/)) {
    const m = FIELD_LINE.exec(raw);
    if (m) {
      const key = m[1].toLowerCase();
      if (Object.hasOwn(values, key)) problems.push(`${label(key)} is given twice`);
      values[key] = [m[2]];
      current = key;
    } else if (current) values[current].push(raw);
  }
  const out = {};
  for (const f of FIELDS) {
    const v = (values[f] || []).join('\n').trim();
    if (!v) problems.push(`${label(f)} is missing`);
    out[f] = v;
  }
  if (out.result) {
    out.result = out.result.toLowerCase();
    if (!RESULTS.includes(out.result)) problems.push(`result must be ${RESULTS.join(', ')} (found ${JSON.stringify(out.result)})`);
  }
  if (out.commit && !REPORT_COMMIT.test(out.commit)) problems.push(`commit ${JSON.stringify(out.commit)} must be a full git commit hash (40 or 64 lower-case hex characters)`);
  if (out.branch && !isSafeBranch(out.branch)) problems.push(`branch ${JSON.stringify(out.branch)} must be the task branch (not main or master)`);
  if (problems.length) throw new SleekError(`Report refused:\n- ${problems.join('\n- ')}`, { code: 'REPORT_REFUSED', details: problems });
  return out;
}
