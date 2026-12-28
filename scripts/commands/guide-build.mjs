import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { loadConfig } from '../lib/config.mjs';
import { buildGuide, GUIDE_PATH } from '../lib/guide.mjs';

export function run({ repo, flags, out }) {
  const text = buildGuide(repo, loadConfig(repo));
  if (!flags.write) {
    out(text);
    return 0;
  }
  const file = join(repo, GUIDE_PATH);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  out(`Wrote ${file}`);
  return 0;
}
