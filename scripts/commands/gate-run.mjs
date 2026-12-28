import { resolve } from 'node:path';
import { loadConfig } from '../lib/config.mjs';
import { SleekError } from '../lib/errors.mjs';
import { runGate, evidenceLines, evidenceCopy } from '../lib/gate.mjs';
import { existingContextDir, writePlain, shareChange } from './_common.mjs';

/**
 * Put a copy of the evidence in the context folder (evidence/<commit>.json), so another clone can read it.
 * In the default clone it is pushed at once. A refused copy never fails the gate: it prints one warning line.
 */
function shareEvidence(flags, root, evidence) {
  let dir;
  try {
    dir = existingContextDir(flags, root);
  } catch {
    dir = null;
  }
  if (!dir) return null;
  try {
    const copy = evidenceCopy(evidence, { repoRoot: root });
    writePlain(dir, [copy]);
    shareChange(flags, root, `sleekadd: gate run ${evidence.commit.slice(0, 12)}`);
    return copy.path;
  } catch (e) {
    if (!(e instanceof SleekError)) throw e;
    process.stderr.write(`Warning: the gate evidence was not copied to the context branch (${e.message.split('\n').join('; ')}).\n`);
    return null;
  }
}

export async function run({ repo, flags, out }) {
  const root = resolve(repo);
  const cfg = loadConfig(root);
  const { evidence, file } = await runGate(cfg, root);
  const shared = shareEvidence(flags, root, evidence);
  if (flags.json) out(JSON.stringify({ evidence, file, shared }, null, 2));
  else {
    for (const l of evidenceLines(evidence, file)) out(l);
    if (shared) out(`Shared copy: ${shared} on the context branch.`);
  }
  return evidence.passed ? 0 : 1;
}
