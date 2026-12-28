import { loadPlan } from '../lib/plan.mjs';
import { doraMetrics, loadReleases } from '../lib/metrics.mjs';
import { contextFrom } from './_common.mjs';

const NAMES = [
  ['leadTime', 'Lead time (task start to done)'],
  ['deployFrequency', 'Deploy frequency'],
  ['changeFailureRate', 'Change failure rate'],
  ['timeToRestore', 'Time to restore'],
];

export function run({ flags, repo, out }) {
  const dir = contextFrom(flags, repo);
  const m = doraMetrics(loadPlan(dir).tasks, loadReleases(dir), new Date());
  if (flags.json) out(JSON.stringify(m, null, 2));
  else out(NAMES.map(([k, name]) => `${name}: ${m[k].text}`).join('\n'));
  return 0;
}
