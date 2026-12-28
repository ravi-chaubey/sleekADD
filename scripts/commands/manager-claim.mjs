import { claimManager } from '../lib/manager.mjs';
import { contextFrom, need, configOrNull, pullContext, shareChange } from './_common.mjs';
import { heartbeatMinutes } from './_manager.mjs';

export function run({ flags, repo, out }) {
  const dir = contextFrom(flags, repo);
  const config = configOrNull(repo);
  const team = need(flags, 'team');
  // Read the remote first, so a fresh claim by another session is seen before this one is made.
  pullContext(flags, repo, dir);
  const r = claimManager(dir, team, {
    session: need(flags, 'session'), person: need(flags, 'person'),
    takeover: flags.takeover === true, heartbeatMinutes: heartbeatMinutes(config),
  });
  const shared = shareChange(flags, repo, `sleekadd: manager claim ${team}`);
  if (shared.code === 'CONTEXT_CONFLICT') {
    process.stderr.write(`The claim is not made: another session changed manager/${team}.json at the same time. `
      + `Run \`node "$SLEEKADD_CLI" context summary --team ${team}\` to see who holds the team.\n`);
    return 1;
  }
  if (flags.json) { out(JSON.stringify({ ...r, shared: shared.shared }, null, 2)); return 0; }
  const how = r.takeover ? `took over from session ${r.previous.session}` : 'holds the team';
  out(`Session ${r.state.session} (${r.state.person}) ${how} as the ${team} manager.`);
  if (r.state.running.length) {
    out(`${r.state.running.length} running tasks are saved. Check them with real branches before you restart any: `
      + `sleekadd manager reconcile --team ${team}`);
  }
  return 0;
}
