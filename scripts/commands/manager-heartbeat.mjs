import { heartbeat } from '../lib/manager.mjs';
import { contextFrom, need } from './_common.mjs';

export function run({ flags, repo, out }) {
  const s = heartbeat(contextFrom(flags, repo), need(flags, 'team'), need(flags, 'session'));
  out(`Heartbeat of session ${s.session} saved at ${s.heartbeatAt}.`);
  return 0;
}
