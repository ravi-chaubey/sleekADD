import { loadConfig } from '../lib/config.mjs';
import { contextDirFor } from '../lib/context.mjs';

export function run({ repo, out }) {
  out(contextDirFor(loadConfig(repo), repo));
  return 0;
}
