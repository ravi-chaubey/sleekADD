import { loadPlan } from '../lib/plan.mjs';
import { loadManager, nextTasks } from '../lib/manager.mjs';
import { contextFrom, need, configOrNull } from './_common.mjs';
import { positiveInt } from './_manager.mjs';

export function run({ flags, repo, out }) {
  const dir = contextFrom(flags, repo);
  const config = configOrNull(repo);
  const team = need(flags, 'team');
  const limit = positiveInt(flags, 'limit');
  const state = loadManager(dir, team);
  const r = nextTasks(loadPlan(dir), state ? state.running : [], limit, config, { team });
  if (flags.json) { out(JSON.stringify(r, null, 2)); return 0; }
  out(r.tasks.length ? `Start: ${r.tasks.join(', ')}` : 'No task can start now.');
  for (const s of r.skipped) out(`- ${s.id}: ${s.reason}`);
  return 0;
}
