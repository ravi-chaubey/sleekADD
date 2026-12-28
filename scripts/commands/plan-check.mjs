import { loadPlan, checkPlan } from '../lib/plan.mjs';
import { contextFrom } from './_common.mjs';

export function run({ flags, repo, out }) {
  const plan = loadPlan(contextFrom(flags, repo));
  const problems = checkPlan(plan);
  if (flags.json) out(JSON.stringify({ ok: problems.length === 0, problems }, null, 2));
  else if (problems.length) out(`Plan problems:\n- ${problems.join('\n- ')}`);
  else out(`Plan is valid: ${plan.tasks.length} task(s), ${plan.milestones.length} milestone(s).`);
  return problems.length ? 1 : 0;
}
