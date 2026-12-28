// Helpers shared by the hook scripts. Not a hook itself.
// A hook never fails a session: every helper returns null or false instead of throwing.
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { CONFIG_PATH } from '../lib/config.mjs';

/** The hook event from stdin, or null when it is missing or not a JSON object. */
export function readEvent() {
  try {
    const event = JSON.parse(readFileSync(0, 'utf8'));
    return event && typeof event === 'object' && !Array.isArray(event) ? event : null;
  } catch {
    return null;
  }
}

/** Run git with an argument list and a time limit. Returns { code, stdout } and never throws. */
export function runGit(args, { cwd, timeout = 5000, env } = {}) {
  try {
    const r = spawnSync('git', args, {
      cwd,
      encoding: 'utf8',
      timeout,
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 32 * 1024 * 1024,
      env: {
        ...process.env,
        GIT_TERMINAL_PROMPT: '0',
        ...(process.env.GIT_SSH_COMMAND ? {} : { GIT_SSH_COMMAND: 'ssh -o BatchMode=yes -o ConnectTimeout=3' }),
        ...(env || {}),
      },
    });
    return { code: typeof r.status === 'number' ? r.status : 1, stdout: String(r.stdout || '') };
  } catch {
    return { code: 1, stdout: '' };
  }
}

/** The top folder of the git repository that holds cwd, or null. */
export function repoRootOf(cwd) {
  if (!cwd || !existsSync(cwd)) return null;
  const r = runGit(['rev-parse', '--show-toplevel'], { cwd });
  return r.code === 0 && r.stdout.trim() ? r.stdout.trim() : null;
}

/** True when the repository has a sleekADD config. */
export function hasConfig(root) {
  return Boolean(root) && existsSync(join(root, CONFIG_PATH));
}

/** The folder the event happened in. */
export function eventCwd(event) {
  return event && typeof event.cwd === 'string' && event.cwd ? event.cwd : process.cwd();
}
