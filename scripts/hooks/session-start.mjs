#!/usr/bin/env node
// SessionStart hook: print the short context summary for the person's team (spec section 9).
// It also tells later Bash commands where the CLI is: project agents cannot see CLAUDE_PLUGIN_ROOT.
// It never blocks. With no config, no git or no network it exits 0, quietly.
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readEvent, runGit, repoRootOf, hasConfig, eventCwd } from './_hook.mjs';

const CLI = fileURLToPath(new URL('../cli.mjs', import.meta.url));

/** Quote a value for a POSIX shell: inside single quotes, a quote becomes '\''. */
function shellQuote(value) {
  return `'${String(value).replace(/'/g, "'\\''")}'`;
}

/** Add `export SLEEKADD_CLI=...` to the file Claude Code gives SessionStart hooks, once. Never throws. */
function exportCliPath(envFile = process.env.CLAUDE_ENV_FILE, cli = CLI) {
  if (!envFile) return;
  try {
    const line = `export SLEEKADD_CLI=${shellQuote(cli)}`;
    let current = '';
    try {
      current = readFileSync(envFile, 'utf8');
    } catch {
      current = '';
    }
    if (current.split(/\r?\n/).includes(line)) return;
    const sep = current && !current.endsWith('\n') ? '\n' : '';
    appendFileSync(envFile, `${sep}${line}\n`);
  } catch {
    // A file that cannot be written must not fail the session.
  }
}

async function main() {
  exportCliPath();
  const event = readEvent();
  const root = repoRootOf(eventCwd(event));
  if (!hasConfig(root)) return;
  const { loadConfig } = await import('../lib/config.mjs');
  const { contextDirFor } = await import('../lib/context.mjs');
  const { buildSummary } = await import('../lib/summary.mjs');
  const config = loadConfig(root);
  const dir = contextDirFor(config, root);
  if (!existsSync(join(dir, '.git'))) {
    process.stdout.write('sleekADD: there is no local copy of the context branch yet. Run `node "$SLEEKADD_CLI" context summary` to get it and read the summary.\n');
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
