import { loadConfig } from '../lib/config.mjs';
import { SleekError } from '../lib/errors.mjs';
import { buildSummary } from '../lib/summary.mjs';
import { contextFrom } from './_common.mjs';

export function run({ flags, repo, out }) {
  const cfg = loadConfig(repo);
  const team = typeof flags.team === 'string' ? flags.team : cfg.teams[0].id;
  if (!cfg.teams.some((t) => t.id === team)) throw new SleekError(`Unknown team "${team}"`);
  const dir = contextFrom(flags, repo);
  out(buildSummary(dir, cfg, team));
  return 0;
}
