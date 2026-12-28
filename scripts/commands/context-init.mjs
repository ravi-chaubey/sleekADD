import { loadConfig } from '../lib/config.mjs';
import { initContext } from '../lib/context.mjs';

export function run({ repo, flags, out }) {
  const cfg = loadConfig(repo);
  const r = initContext(cfg, repo);
  if (flags.json) out(JSON.stringify({ ok: true, ...r, branch: cfg.context.branch }, null, 2));
  else out(`Context branch ${cfg.context.branch} ${r.created ? 'created' : 'is ready'}: ${r.dir}`);
  return 0;
}
