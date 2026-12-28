import { claimManager } from '../lib/manager.mjs';
import { contextFrom, need, configOrNull } from './_common.mjs';
import { heartbeatMinutes } from './_manager.mjs';

export function run({ flags, repo, out }) {
  const dir = contextFrom(flags, repo);
  const config = configOrNull(repo);
  const team = need(flags, 'team');
  const r = claimManager(dir, team, {
    session: need(flags, 'session'), person: need(flags, 'person'),
    takeover: flags.takeover === true, heartbeatMinutes: heartbeatMinutes(config),
  });
  if (flags.json) { out(JSON.stringify(r, null, 2)); return 0; }
  const how = r.takeover ? `took over from session ${r.previous.session}` : 'holds the team';
  out(`Session ${r.state.session} (${r.state.person}) ${how} as the ${team} manager.`);
  if (r.state.running.length) {
    out(`${r.state.running.length} running tasks are saved. Check them with real branches before you restart any: `
      + `sleekadd manager reconcile --team ${team}`);
  }
  return 0;
}
