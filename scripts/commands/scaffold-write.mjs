import { writeScaffold } from '../lib/scaffold.mjs';
import { listFlag, planFromFlags } from './_scaffold.mjs';

export function run({ repo, flags, out }) {
  const plan = planFromFlags(repo, flags);
  const { written, skipped } = writeScaffold(plan, repo, { only: listFlag(flags, 'only'), overwrite: listFlag(flags, 'overwrite') || [] });
  const same = new Set(plan.filter((e) => e.same).map((e) => e.path));
  const kept = skipped.filter((p) => !same.has(p));
  const lines = [`Wrote ${written.length} files${written.length ? `: ${written.join(', ')}` : ''}.`];
  if (kept.length) lines.push(`Skipped ${kept.length} existing files: ${kept.join(', ')}. Name a file in --overwrite to replace it.`);
  const unchanged = skipped.length - kept.length;
  if (unchanged) lines.push(`${unchanged} files are already the same.`);
  out(lines.join('\n'));
  return 0;
}
