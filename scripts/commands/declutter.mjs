import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { planDeclutter, applyDeclutter } from '../lib/declutter.mjs';
import { contextDirFor } from '../lib/context.mjs';
import { git } from '../lib/git.mjs';
import { contextFrom, configOrNull, contextCommit } from './_common.mjs';

const num = (n) => n.toLocaleString('en-US');

/** --context, or the local clone of the context branch when it exists, or none. */
function contextDirOf(flags, repo, config) {
  if (flags.context !== undefined) return contextFrom(flags, repo);
  if (!config) return null;
  try {
    const dir = contextDirFor(config, repo);
    return existsSync(join(dir, '.git')) ? dir : null;
  } catch {
    return null;
  }
}

function formatPlan(plan, contextDir) {
  const lines = ['Start-up files:'];
  if (!plan.startFiles.length) lines.push('  none found');
  for (const f of plan.startFiles) lines.push(`  ${f.over ? 'OVER' : 'ok  '} ${f.path}: ${num(f.chars)} of ${num(f.budget)} characters`);
  for (const f of plan.largeMainFiles) lines.push(`  Suggestion for ${f.path}: ${f.suggestion}`);
  if (!contextDir) {
    lines.push('Context branch: no local clone found. Run `sleekadd context init`, or give --context <dir>.');
    return lines;
  }
  lines.push('Team status files over budget:', ...(plan.summaryOver.length
    ? plan.summaryOver.map((s) => `  ${s.path}: ${num(s.chars)} of ${num(s.budget)} characters`) : ['  none']));
  lines.push('Old handoffs to remove:', ...(plan.oldHandoffs.length ? plan.oldHandoffs.map((h) => `  ${h.path}`) : ['  none']));
  lines.push('Lessons already in rules.md, to remove:', ...(plan.mergedLessons.length ? plan.mergedLessons.map((l) => `  ${l.path}`) : ['  none']));
  return lines;
}

export function run({ repo, flags, out }) {
  const config = configOrNull(repo);
  const contextDir = contextDirOf(flags, repo, config);
  const plan = planDeclutter(repo, contextDir, config);
  if (!flags.apply) {
    if (flags.json) out(JSON.stringify(plan, null, 2));
    else {
      out(formatPlan(plan, contextDir).join('\n'));
      if (plan.oldHandoffs.length + plan.mergedLessons.length) out('Nothing was changed. Run again with --apply to remove the old files.');
      else out('Nothing to remove.');
    }
    return 0;
  }
  if (!contextDir) {
    out(formatPlan(plan, contextDir).join('\n'));
    out('Nothing to apply without a context folder. Main files are never changed.');
    return 0;
  }
  const commit = contextCommit(contextDir);
  const r = applyDeclutter(plan, contextDir, { now: new Date(), commit });
  let committed = false;
  if (commit && r.removed.length) {
    // A clone of the context branch: commit the change there. Push it with `sleekadd context sync`.
    git(['add', '-A', '--', 'teams'], { cwd: contextDir });
    committed = git(['commit', '-q', '-m', `sleekadd: declutter ${r.removed.length} old file(s)`], { cwd: contextDir, allowFail: true }).code === 0;
  }
  if (flags.json) out(JSON.stringify({ ...r, committed }, null, 2));
  else {
    out(`Removed ${r.removed.length} file(s) from ${contextDir}:`);
    for (const p of r.removed) out(`  ${p}`);
    if (r.changed.length) out(`Archive lines added to: ${r.changed.join(', ')}`);
    if (committed) out('Committed in the context clone. Push it with `sleekadd context sync --message <text>`.');
  }
  return 0;
}
