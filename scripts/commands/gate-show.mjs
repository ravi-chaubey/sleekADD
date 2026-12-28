import { resolve } from 'node:path';
import { SleekError } from '../lib/errors.mjs';
import { readEvidence, evidenceLines, evidencePath } from '../lib/gate.mjs';
import { git } from '../lib/git.mjs';
import { COMMIT } from '../lib/qa.mjs';
import { maybe } from './_common.mjs';

/** Print the stored gate evidence for a commit (default HEAD). Exit 1 when there is none. It runs nothing. */
export function run({ repo, flags, out }) {
  const root = resolve(repo);
  const given = maybe(flags, 'commit') ?? 'HEAD';
  if (given !== 'HEAD' && !COMMIT.test(given)) throw new SleekError(`--commit ${JSON.stringify(given)} must be a git commit hash`);
  const r = git(['rev-parse', '--verify', '--quiet', `${given}^{commit}`], { cwd: root, allowFail: true });
  const commit = r.code === 0 ? r.stdout.trim() : '';
  if (!commit) throw new SleekError(`Commit ${given} is not in this repository.`);
  const evidence = readEvidence(root, commit);
  if (!evidence) throw new SleekError(`No gate evidence for commit ${commit.slice(0, 12)}. Run the gate on that commit: sleekadd gate run`);
  if (flags.json) out(JSON.stringify({ evidence, file: evidencePath(root, commit) }, null, 2));
  else for (const l of evidenceLines(evidence, evidencePath(root, commit))) out(l);
  return evidence.passed ? 0 : 1;
}
