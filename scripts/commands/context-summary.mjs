import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig } from '../lib/config.mjs';
import { contextDirFor } from '../lib/context.mjs';
import { SleekError } from '../lib/errors.mjs';
import { buildSummary } from '../lib/summary.mjs';
import { contextFrom } from './_common.mjs';

export function run({ flags, repo, out }) {
  const cfg = loadConfig(repo);
  const team = typeof flags.team === 'string' ? flags.team : cfg.teams[0].id;
  if (!cfg.teams.some((t) => t.id === team)) throw new SleekError(`Unknown team "${team}"`);
  let dir;
  if (flags.context !== undefined) dir = contextFrom(flags);
  else {
    dir = contextDirFor(cfg, repo);
    if (!existsSync(join(dir, '.git'))) throw new SleekError('There is no local context clone yet. Run `sleekadd context init` first.');
  }
  out(buildSummary(dir, cfg, team));
  return 0;
}
