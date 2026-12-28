import { resolve } from 'node:path';
import { loadConfig } from '../lib/config.mjs';
import { runGate, evidenceLines } from '../lib/gate.mjs';

export async function run({ repo, flags, out }) {
  const root = resolve(repo);
  const cfg = loadConfig(root);
  const { evidence, file } = await runGate(cfg, root);
  if (flags.json) out(JSON.stringify({ evidence, file }, null, 2));
  else for (const l of evidenceLines(evidence, file)) out(l);
  return evidence.passed ? 0 : 1;
}
