#!/usr/bin/env node
// Stop hook: a one-line reminder that names the commits of the current branch that no handoff covers (spec section 9).
// It never blocks. Any problem: exit 0, quietly.
import { readEvent, runGit, repoRootOf, hasConfig, eventCwd } from './_hook.mjs';

const MAIN = new Set(['main', 'master', 'HEAD']);
const SHOW = 5;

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

  // The newest handoff of this branch covers its commit and every commit before it. Without a handoff for this
  // branch, any handoff commit counts. One handoff covers one task, so later commits need a new handoff.
  let covered = [];
  try {
    const { contextDirFor } = await import('../lib/context.mjs');
    const { listAllHandoffs } = await import('../lib/handoff.mjs');
    const all = listAllHandoffs(contextDirFor(config, root)).filter((h) => /^[0-9a-f]{7,64}$/i.test(String(h.commit)));
    const mine = all.filter((h) => h.branch === branch);
    covered = (mine.length ? [mine[0]] : all).map((h) => verify(root, h.commit)).filter(Boolean);
  } catch {
    covered = [];
  }
  const not = [...new Set([...(base ? [base] : []), ...covered])];
  const r = runGit(['rev-list', `--max-count=${SHOW + 1}`, 'HEAD', ...(not.length ? ['--not', ...not] : [])], { cwd: root });
  const commits = r.code === 0 ? r.stdout.split('\n').map((l) => l.trim()).filter(Boolean) : [];
  if (!commits.length) return;
  const shown = commits.slice(0, SHOW).map((c) => c.slice(0, 7));
  const more = commits.length > SHOW ? ' and more' : '';
  const message = `sleekADD: ${branch} has work with no handoff: commit${shown.length > 1 ? 's' : ''} ${shown.join(', ')}${more}. `
    + 'Run /sleekadd:handoff when you stop.';
  process.stdout.write(`${JSON.stringify({ systemMessage: message })}\n`);
}

main().then(() => { process.exitCode = 0; }, () => { process.exitCode = 0; });
