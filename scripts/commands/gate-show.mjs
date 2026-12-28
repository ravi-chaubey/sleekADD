import { resolve } from 'node:path';
import { SleekError } from '../lib/errors.mjs';
import { findEvidence, evidenceLines } from '../lib/gate.mjs';
import { loadConfig } from '../lib/config.mjs';
import { refreshContext } from '../lib/context.mjs';
import { git } from '../lib/git.mjs';
import { COMMIT } from '../lib/qa.mjs';
import { maybe, existingContextDir } from './_common.mjs';

/**
 * Print the stored gate evidence for a commit (default HEAD). Exit 1 when there is none. It runs nothing.
 * The local file comes first; else the shared copy on the context branch, which another clone's `gate run` saved.
 */
export function run({ repo, flags, out }) {
  const root = resolve(repo);
  const given = maybe(flags, 'commit') ?? 'HEAD';
  if (given !== 'HEAD' && !COMMIT.test(given)) throw new SleekError(`--commit ${JSON.stringify(given)} must be a git commit hash`);
  const r = git(['rev-parse', '--verify', '--quiet', `${given}^{commit}`], { cwd: root, allowFail: true });
  const commit = r.code === 0 ? r.stdout.trim() : '';
  if (!commit) throw new SleekError(`Commit ${given} is not in this repository.`);
  let found = findEvidence(root, commit);
  if (!found) {
    const dir = existingContextDir(flags, root);
    if (dir && flags.context === undefined) {
      const note = refreshContext(loadConfig(root), dir).note;
      if (note) process.stderr.write(`${note}\n`);
    }
    if (dir) found = findEvidence(root, commit, { contextDir: dir });
  }
  if (!found) throw new SleekError(`No gate evidence for commit ${commit.slice(0, 12)}. Run the gate on that commit: sleekadd gate run`);
  const { evidence, file } = found;
  if (flags.json) out(JSON.stringify({ evidence, file }, null, 2));
  else for (const l of evidenceLines(evidence, file)) out(l);
  return evidence.passed ? 0 : 1;
}
