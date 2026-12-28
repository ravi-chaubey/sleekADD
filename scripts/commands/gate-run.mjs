import { resolve } from 'node:path';
import { loadConfig } from '../lib/config.mjs';
import { runGate } from '../lib/gate.mjs';

export async function run({ repo, flags, out }) {
  const root = resolve(repo);
  const cfg = loadConfig(root);
  const { evidence, file } = await runGate(cfg, root);
  if (flags.json) {
    out(JSON.stringify({ evidence, file }, null, 2));
  } else {
    for (const s of evidence.steps) {
      const extra = s.status === 'passed' || s.status === 'failed'
        ? ` (exit ${s.exitCode ?? 'none'}, ${s.durationMs} ms${s.timedOut ? ', timed out' : ''})` : '';
      out(`${s.name}: ${s.status}${extra}`);
    }
    if (!evidence.clean) out('Note: the working tree is not clean. This evidence cannot complete a handoff.');
    out(`Gate ${evidence.passed ? 'passed' : 'failed'} for ${evidence.commit.slice(0, 12)}. Evidence: ${file}`);
  }
  return evidence.passed ? 0 : 1;
}
