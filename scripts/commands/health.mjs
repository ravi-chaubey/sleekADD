import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { health, formatHealth } from '../lib/health.mjs';

/** The plugin that runs this CLI: CLAUDE_PLUGIN_ROOT, or the folder above scripts/. */
function pluginRoot(flags) {
  if (typeof flags['plugin-root'] === 'string') return resolve(flags['plugin-root']);
  return process.env.CLAUDE_PLUGIN_ROOT || fileURLToPath(new URL('../..', import.meta.url));
}

export function run({ repo, flags, out }) {
  const contextDir = typeof flags.context === 'string' && existsSync(flags.context) ? resolve(flags.context) : undefined;
  const list = health(repo, { pluginRoot: pluginRoot(flags), contextDir });
  out(flags.json ? JSON.stringify(list, null, 2) : formatHealth(list));
  return list.some((c) => c.status === 'fail') ? 1 : 0;
}
