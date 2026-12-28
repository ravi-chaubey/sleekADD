import { heartbeat } from '../lib/manager.mjs';
import { contextFrom, need, shareChange } from './_common.mjs';

export function run({ flags, repo, out }) {
  const team = need(flags, 'team');
  const s = heartbeat(contextFrom(flags, repo), team, need(flags, 'session'));
  out(`Heartbeat of session ${s.session} saved at ${s.heartbeatAt}.`);
  shareChange(flags, repo, `sleekadd: manager heartbeat ${team}`);
  return 0;
}
