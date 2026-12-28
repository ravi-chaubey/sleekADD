import { releaseManager } from '../lib/manager.mjs';
import { contextFrom, need } from './_common.mjs';

export function run({ flags, repo, out }) {
  const team = need(flags, 'team');
  const s = releaseManager(contextFrom(flags, repo), team, need(flags, 'session'));
  out(`The ${team} manager is free. ${s.running.length} running tasks stay saved for the next manager.`);
  return 0;
}
