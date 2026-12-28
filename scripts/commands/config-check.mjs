import { loadConfig } from '../lib/config.mjs';

export function run({ repo, flags, out }) {
  const cfg = loadConfig(repo);
  if (flags.json) out(JSON.stringify({ ok: true, config: cfg }, null, 2));
  else out(`Config is valid: ${cfg.project.name}, ${cfg.teams.length} team(s), context branch ${cfg.context.branch}.`);
  return 0;
}
