import { loadPlan } from '../lib/plan.mjs';
import { proposeDaily, saveDaily } from '../lib/daily.mjs';
import { contextFrom, need, maybe } from './_common.mjs';

export function run({ flags, out }) {
  const dir = contextFrom(flags);
  const date = maybe(flags, 'date') ?? new Date().toISOString().slice(0, 10);
  const proposal = proposeDaily(loadPlan(dir), date, { team: need(flags, 'team') });
  const path = saveDaily(dir, proposal);
  out(`Daily plan proposed: ${path}. A lead confirms it before anyone is told (sleekadd daily confirm ${path} --by <name>).`);
  return 0;
}
