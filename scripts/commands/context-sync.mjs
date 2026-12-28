import { loadConfig } from '../lib/config.mjs';
import { syncContext } from '../lib/context.mjs';
import { SleekError } from '../lib/errors.mjs';
import { regenerateAll } from '../lib/handoff.mjs';
import { need, maybe } from './_common.mjs';

export function run({ repo, flags, out }) {
  const message = need(flags, 'message');
  const cfg = loadConfig(repo);
  const team = maybe(flags, 'team');
  if (team !== undefined && !cfg.teams.some((t) => t.id === team)) throw new SleekError(`Unknown team "${team}"`);
  const now = new Date();
  const r = syncContext(cfg, repo, message, { team, regenerate: (d) => regenerateAll(d, cfg, { now }) });
  if (flags.json) out(JSON.stringify({ ok: true, branch: cfg.context.branch, ...r }, null, 2));
  else if (!r.changed) out(`Nothing to sync. ${cfg.context.branch} is at ${r.commit.slice(0, 12)}.`);
  else out(`Synced ${r.paths.length} changed file(s) to ${cfg.context.branch} at ${r.commit.slice(0, 12)} (commit ${r.commit}).`);
  return 0;
}
