import { loadManager, reconcile } from '../lib/manager.mjs';
import { contextFrom, need } from './_common.mjs';

export function run({ flags, repo, out }) {
  const team = need(flags, 'team');
  const state = loadManager(contextFrom(flags, repo), team);
  const r = reconcile(state || { running: [] }, repo);
  if (flags.json) { out(JSON.stringify(r, null, 2)); return 0; }
  out(`Missing branch: ${r.missingBranch.join(', ') || 'none'}`);
  out(`New commits: ${r.advanced.map((a) => `${a.task} at ${a.commit.slice(0, 12)} (${a.where})`).join(', ') || 'none'}`);
  out(`No new commits: ${r.unchanged.join(', ') || 'none'}`);
  out('A branch with new commits is not done: check its report, run the gate and the reviews.');
  return 0;
}
