// The gate: run the project's own checks and record evidence for one commit.
import { spawn, execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { SleekError } from './errors.mjs';
import { maskText } from './mask.mjs';

const execFileP = promisify(execFile);

export const GATE_STEPS = Object.freeze(['typecheck', 'lint', 'test', 'build']);
const TAIL_CHARS = 2000;
const RAW_KEEP = 16000;
const COMMIT = /^[0-9a-f]{7,64}$/;

async function git(repoRoot, args) {
  try {
    const { stdout } = await execFileP('git', args, { cwd: repoRoot, encoding: 'utf8' });
    return stdout;
  } catch (e) {
    throw new SleekError(`git ${args.join(' ')} failed in ${repoRoot}: ${(e.stderr || e.message).trim()}`);
  }
}

function evidenceDir(repoRoot, commonDir) {
  return join(resolve(repoRoot, commonDir.trim()), 'sleekadd', 'evidence');
}

function killTree(child) {
  try {
    if (process.platform !== 'win32') process.kill(-child.pid, 'SIGKILL');
    else child.kill('SIGKILL');
  } catch {
    try { child.kill('SIGKILL'); } catch { /* already gone */ }
  }
}

/** Run one shell command. The command string comes from the project's own config. */
function runStep(name, command, repoRoot, timeoutMs) {
  return new Promise((done) => {
    const start = Date.now();
    let raw = '';
    let timedOut = false;
    const keep = (chunk) => {
      raw += chunk.toString('utf8');
      if (raw.length > RAW_KEEP) raw = raw.slice(-RAW_KEEP);
    };
    let child;
    try {
      child = spawn(command, { shell: true, cwd: repoRoot, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) {
      done({ name, command, status: 'failed', exitCode: null, durationMs: Date.now() - start, outputTail: maskText(String(e.message)).slice(-TAIL_CHARS) });
      return;
    }
    child.stdout.on('data', keep);
    child.stderr.on('data', keep);
    const timer = setTimeout(() => { timedOut = true; killTree(child); }, timeoutMs);
    let finished = false;
    const finish = (code, extra) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      if (extra) keep(extra);
      const result = {
        name,
        command,
        status: !timedOut && code === 0 ? 'passed' : 'failed',
        exitCode: typeof code === 'number' ? code : null,
        durationMs: Date.now() - start,
        outputTail: maskText(raw).slice(-TAIL_CHARS),
      };
      if (timedOut) result.timedOut = true;
      done(result);
    };
    child.on('error', (e) => finish(null, `\n${e.message}\n`));
    child.on('close', (code) => finish(code));
  });
}

/**
 * Run typecheck, lint, test and build in order. Stop at the first failure.
 * Write the evidence to <git common dir>/sleekadd/evidence/<commit>.json.
 */
export async function runGate(config, repoRoot, { timeoutMs = 600000 } = {}) {
  const commit = (await git(repoRoot, ['rev-parse', 'HEAD'])).trim();
  const clean = (await git(repoRoot, ['status', '--porcelain'])).trim() === '';
  const commands = (config && config.commands) || {};
  const startedAt = new Date().toISOString();
  const steps = [];
  let stopped = false;
  for (const name of GATE_STEPS) {
    const command = typeof commands[name] === 'string' ? commands[name].trim() : '';
    if (!command) {
      steps.push({ name, command: '', status: 'not-configured', exitCode: null, durationMs: 0, outputTail: '' });
    } else if (stopped) {
      steps.push({ name, command, status: 'not-run', exitCode: null, durationMs: 0, outputTail: '' });
    } else {
      const result = await runStep(name, command, repoRoot, timeoutMs);
      steps.push(result);
      if (result.status !== 'passed') stopped = true;
    }
  }
  const configured = steps.filter((s) => s.status !== 'not-configured');
  const testStep = steps.find((s) => s.name === 'test');
  const passed = testStep.status === 'passed' && configured.every((s) => s.status === 'passed');
  const evidence = { version: 1, commit, clean, startedAt, finishedAt: new Date().toISOString(), passed, steps };

  const dir = evidenceDir(repoRoot, await git(repoRoot, ['rev-parse', '--git-common-dir']));
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${commit}.json`);
  writeFileSync(file, JSON.stringify(evidence, null, 2) + '\n');
  return { evidence, file };
}

/** Read the evidence for one commit. Returns null when there is none. */
export function readEvidence(repoRoot, commit) {
  if (typeof commit !== 'string' || !COMMIT.test(commit)) return null;
  let commonDir;
  try {
    commonDir = execFileSync('git', ['rev-parse', '--git-common-dir'], { cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    return null;
  }
  const file = join(evidenceDir(repoRoot, commonDir), `${commit}.json`);
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}
