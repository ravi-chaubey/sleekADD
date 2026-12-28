#!/usr/bin/env node
// SessionStart hook: print the short context summary for the person's team (spec section 9).
// It never blocks. With no config, no git or no network it exits 0, quietly.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { readEvent, runGit, repoRootOf, hasConfig, eventCwd } from './_hook.mjs';

async function main() {
  const event = readEvent();
  const root = repoRootOf(eventCwd(event));
  if (!hasConfig(root)) return;
  const { loadConfig } = await import('../lib/config.mjs');
  const { contextDirFor } = await import('../lib/context.mjs');
  const { buildSummary } = await import('../lib/summary.mjs');
  const config = loadConfig(root);
  const dir = contextDirFor(config, root);
  if (!existsSync(join(dir, '.git'))) {
    process.stdout.write('sleekADD: there is no local copy of the context branch yet. Run `sleekadd context init` to get it.\n');
    return;
  }
  // A quick update. When the remote cannot be reached, the summary uses the local copy.
  const branch = config.context.branch;
  const fetched = runGit(['fetch', '-q', 'origin', `+refs/heads/${branch}:refs/remotes/origin/${branch}`], { cwd: dir, timeout: 4000 });
  if (fetched.code === 0) runGit(['merge', '-q', '--ff-only', `origin/${branch}`], { cwd: dir, timeout: 3000 });
  const wanted = process.env.SLEEKADD_TEAM;
  const team = config.teams.some((t) => t.id === wanted) ? wanted : config.teams[0].id;
  const text = buildSummary(dir, config, team);
  if (text) process.stdout.write(`${text}\n`.slice(0, config.budget.summaryChars));
}

main().then(() => { process.exitCode = 0; }, () => { process.exitCode = 0; });
