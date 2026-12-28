#!/usr/bin/env node
// Stop hook: a one-line reminder when the current branch has commits that no handoff names (spec section 9).
// It never blocks. Any problem: exit 0, quietly.
import { readEvent, runGit, repoRootOf, hasConfig, eventCwd } from './_hook.mjs';

const MAIN = new Set(['main', 'master', 'HEAD']);

function verify(root, ref) {
  const r = runGit(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { cwd: root });
  return r.code === 0 ? r.stdout.trim() : null;
}

async function main() {
  const event = readEvent();
  const root = repoRootOf(eventCwd(event));
  if (!hasConfig(root)) return;
  const { loadConfig } = await import('../lib/config.mjs');
  const config = loadConfig(root);
  const branch = runGit(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: root }).stdout.trim();
  if (!branch || MAIN.has(branch)) return;

  const remote = config.context.remote;
  const base = [`refs/remotes/${remote}/HEAD`, `refs/remotes/${remote}/main`, `refs/remotes/${remote}/master`,
    'refs/heads/main', 'refs/heads/master'].map((r) => verify(root, r)).find(Boolean);

  let covered = [];
  try {
    const { contextDirFor } = await import('../lib/context.mjs');
    const { listAllHandoffs } = await import('../lib/handoff.mjs');
    covered = listAllHandoffs(contextDirFor(config, root))
      .map((h) => h.commit).filter((c) => /^[0-9a-f]{7,64}$/i.test(String(c)))
      .map((c) => verify(root, c)).filter(Boolean);
  } catch {
    covered = [];
  }
  const not = [...new Set([...(base ? [base] : []), ...covered])];
  const r = runGit(['rev-list', '--max-count=1', 'HEAD', ...(not.length ? ['--not', ...not] : [])], { cwd: root });
  if (r.code !== 0 || !r.stdout.trim()) return;
  const message = `sleekADD: ${branch} has work with no handoff. Run /sleekadd:handoff when you stop.`;
  process.stdout.write(`${JSON.stringify({ systemMessage: message })}\n`);
}

main().then(() => { process.exitCode = 0; }, () => { process.exitCode = 0; });
