import { loadPlan } from '../lib/plan.mjs';
import { proposeDaily, saveDaily } from '../lib/daily.mjs';
import { contextFrom, need, maybe } from './_common.mjs';

export function run({ flags, repo, out }) {
  const dir = contextFrom(flags, repo);
  const now = new Date();
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const date = maybe(flags, 'date') ?? local;
  const proposal = proposeDaily(loadPlan(dir), date, { team: need(flags, 'team') });
  const path = saveDaily(dir, proposal);
  out(`Daily plan proposed: ${path}. A lead confirms it before anyone is told (sleekadd daily confirm ${path} --by <name>).`);
  return 0;
}
