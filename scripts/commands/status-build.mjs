import { loadConfig } from '../lib/config.mjs';
import { saveContext } from '../lib/context.mjs';
import { regenerateAll } from '../lib/handoff.mjs';
import { contextFrom, writePlain } from './_common.mjs';

export function run({ flags, repo, out }) {
  const cfg = loadConfig(repo);
  const now = new Date();
  if (flags.context !== undefined) {
    const dir = contextFrom(flags, repo);
    const files = regenerateAll(dir, cfg, { now });
    writePlain(dir, files);
    out(`Wrote ${files.map((f) => f.path).join(', ')}`);
    return 0;
  }
  const r = saveContext(cfg, repo, [], 'sleekadd: make status files again', { regenerate: (d) => regenerateAll(d, cfg, { now }) });
  out(`Status files made again on ${cfg.context.branch} at ${r.commit.slice(0, 12)}${r.changed ? '' : ' (no change)'}.`);
  return 0;
}
