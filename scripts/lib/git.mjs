// Run git with an argument list. Never through a shell.
import { execFileSync } from 'node:child_process';
import { SleekError } from './errors.mjs';

const MAX_BUFFER = 64 * 1024 * 1024;

/**
 * Run `git <args>` in cwd. Returns { code, stdout, stderr }.
 * Throws SleekError when git fails, unless allowFail is set. timeout (ms) stops a slow git; it counts as a failure.
 */
export function git(args, { cwd, env, allowFail = false, timeout } = {}) {
  let result;
  try {
    const stdout = execFileSync('git', args, {
      cwd,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', ...(env || {}) },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: MAX_BUFFER,
      ...(timeout ? { timeout, killSignal: 'SIGKILL' } : {}),
    });
    result = { code: 0, stdout, stderr: '' };
  } catch (e) {
    if (e && e.code === 'ENOENT') throw new SleekError('git is not installed or not on PATH', { code: 'GIT_MISSING' });
    result = { code: typeof e.status === 'number' ? e.status : 1, stdout: String(e.stdout || ''), stderr: String(e.stderr || '') };
  }
  if (result.code !== 0 && !allowFail) {
    const why = result.stderr.trim().split('\n').slice(-3).join(' ') || `exit code ${result.code}`;
    throw new SleekError(`git ${args[0]} failed in ${cwd || process.cwd()}: ${why}`, { code: 'GIT_FAILED', details: result });
  }
  return result;
}

/** The git output as one trimmed string. */
export function gitOut(args, opts) {
  return git(args, opts).stdout.trim();
}

export function currentBranch(repoRoot) {
  return gitOut(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: repoRoot });
}

export function headCommit(repoRoot) {
  return gitOut(['rev-parse', 'HEAD'], { cwd: repoRoot });
}

/** The URL of a remote, or null when there is no such remote. */
export function remoteUrl(repoRoot, remote = 'origin') {
  const r = git(['remote', 'get-url', '--', remote], { cwd: repoRoot, allowFail: true });
  return r.code === 0 ? r.stdout.trim() || null : null;
}

/** True when commit is reachable from a remote-tracking branch of remote, after a fetch. */
export function isPushed(repoRoot, commit, remote = 'origin') {
  if (!/^[0-9a-f]{7,64}$/i.test(String(commit))) return false;
  git(['fetch', '-q', '--', remote], { cwd: repoRoot, allowFail: true });
  const r = git(['branch', '-r', '--contains', commit, '--list', `${remote}/*`], { cwd: repoRoot, allowFail: true });
  return r.code === 0 && r.stdout.trim().length > 0;
}
