import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { planFromFlags } from './_scaffold.mjs';

/** Lines added and removed, counted as lists of lines (order is not compared). */
export function diffCount(before, after) {
  const count = new Map();
  for (const l of before.split('\n')) count.set(l, (count.get(l) || 0) + 1);
  let added = 0;
  for (const l of after.split('\n')) {
    const n = count.get(l) || 0;
    if (n > 0) count.set(l, n - 1);
    else added++;
  }
  let removed = 0;
  for (const n of count.values()) removed += n;
  return { added, removed };
}

function status(e) {
  return !e.exists ? 'NEW' : e.same ? 'SAME' : 'CHANGED';
}

export function run({ repo, flags, out }) {
  const plan = planFromFlags(repo, flags);
  if (flags.json) {
    out(JSON.stringify(plan.map((e) => ({ path: e.path, status: status(e), ...(e.note ? { note: e.note } : {}), content: e.content })), null, 2));
    return 0;
  }
  const lines = [];
  for (const e of plan) {
    const s = status(e);
    let extra = '';
    if (s === 'CHANGED') {
      let current = '';
      try {
        current = readFileSync(join(repo, e.path), 'utf8');
      } catch {
        current = '';
      }
      const d = diffCount(current, e.content);
      extra = ` (+${d.added} -${d.removed} lines)`;
    } else if (s === 'NEW') extra = ` (${e.content.split('\n').length} lines)`;
    lines.push(`${s.padEnd(8)}${e.path}${extra}${e.note ? `. Note: ${e.note}` : ''}`);
  }
  const n = (x) => plan.filter((e) => status(e) === x).length;
  lines.push(`Plan: ${n('NEW')} new, ${n('CHANGED')} changed, ${n('SAME')} same.`);
  if (n('CHANGED')) lines.push('A changed file is written only when you name it: `sleekadd scaffold write --answers <file> --overwrite <path,...>`.');
  out(lines.join('\n'));
  return 0;
}
