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
const GRACE_MS = 1000;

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
    let exited = false;
    let exitCode = null;
    let grace = null;
    const timer = setTimeout(() => {
      if (!exited) timedOut = true;
      killTree(child);
    }, timeoutMs);
    let finished = false;
    const finish = (code, extra) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      clearTimeout(grace);
      if (extra) keep(extra);
      const finalCode = exited ? exitCode : code;
      const result = {
        name,
        command,
        status: !timedOut && finalCode === 0 ? 'passed' : 'failed',
        exitCode: typeof finalCode === 'number' ? finalCode : null,
        durationMs: Date.now() - start,
        outputTail: maskText(raw).slice(-TAIL_CHARS),
      };
      if (timedOut) result.timedOut = true;
      done(result);
    };
    child.on('error', (e) => finish(null, `\n${e.message}\n`));
    // The shell exited. Stop what it left behind, then wait a short time for the pipes to close.
    child.on('exit', (code) => {
      exited = true;
      exitCode = typeof code === 'number' ? code : null;
      clearTimeout(timer);
      killTree(child);
      grace = setTimeout(() => finish(exitCode), GRACE_MS);
    });
    child.on('close', (code) => finish(code));
  });
}

async function isClean(repoRoot) {
  return (await git(repoRoot, ['status', '--porcelain', '--untracked-files=all'])).trim() === '';
}

/**
 * Run typecheck, lint, test and build in order. Stop at the first failure.
 * Write the evidence to <git common dir>/sleekadd/evidence/<commit>.json.
 */
export async function runGate(config, repoRoot, { timeoutMs = 600000 } = {}) {
  const commit = (await git(repoRoot, ['rev-parse', 'HEAD'])).trim();
  const cleanBefore = await isClean(repoRoot);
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
  // A step (for example lint --fix) can change files, so check the tree again.
  const cleanAfter = await isClean(repoRoot);
  const clean = cleanBefore && cleanAfter;
  const configured = steps.filter((s) => s.status !== 'not-configured');
  const testStep = steps.find((s) => s.name === 'test');
  const passed = testStep.status === 'passed' && configured.every((s) => s.status === 'passed');
  const evidence = { version: 1, commit, clean, cleanBefore, cleanAfter, startedAt, finishedAt: new Date().toISOString(), passed, steps };

  const dir = evidenceDir(repoRoot, await git(repoRoot, ['rev-parse', '--git-common-dir']));
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${commit}.json`);
  writeFileSync(file, JSON.stringify(evidence, null, 2) + '\n');
  return { evidence, file };
}

function readJsonOrNull(file) {
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/** The shared copy's path inside the context folder, relative to it. */
export function contextEvidencePath(commit) {
  return `evidence/${commit}.json`;
}

/** The file for the context branch: the same JSON (output tails are already masked), at evidence/<commit>.json. */
export function evidenceCopy(evidence, { repoRoot, home = process.env.HOME } = {}) {
  if (!evidence || typeof evidence.commit !== 'string' || !COMMIT.test(evidence.commit)) {
    throw new SleekError('gate evidence without a commit hash cannot be shared');
  }
  // The copy goes to a branch that may be public: drop local folder names from the output tails.
  const roots = [repoRoot && resolve(repoRoot), home && resolve(home)].filter((r) => r && r !== '/')
    .sort((a, b) => b.length - a.length);
  const clean = (text) => {
    let t = String(text ?? '');
    for (const r of roots) t = t.split(r).join(r === resolve(repoRoot || '/') ? '<repo>' : '<home>');
    return t.replace(/(?:\/home|\/Users)\/[^/\s"']+/g, '<home>');
  };
  const steps = (evidence.steps || []).map((s) => ({ ...s, outputTail: clean(s.outputTail) }));
  const shared = { ...evidence, steps, shared: true };
  return { path: contextEvidencePath(evidence.commit), content: JSON.stringify(shared, null, 2) + '\n' };
}

/**
 * Find the evidence for one commit: the local file first, then the shared copy in the context folder.
 * Returns { evidence, file } or null. A copy is used only when it names the same commit.
 */
export function findEvidence(repoRoot, commit, { contextDir } = {}) {
  if (typeof commit !== 'string' || !COMMIT.test(commit)) return null;
  const local = evidencePath(repoRoot, commit);
  const ev = local ? readJsonOrNull(local) : null;
  if (ev) return { evidence: ev, file: local };
  if (!contextDir) return null;
  const file = join(contextDir, contextEvidencePath(commit));
  const shared = readJsonOrNull(file);
  return shared && shared.commit === commit ? { evidence: shared, file } : null;
}

/** Read the evidence for one commit (local, else the shared copy in contextDir). Returns null when there is none. */
export function readEvidence(repoRoot, commit, { contextDir } = {}) {
  const found = findEvidence(repoRoot, commit, { contextDir });
  return found ? found.evidence : null;
}

/** The evidence as short lines for a person: one per step, then the result. */
export function evidenceLines(evidence, file) {
  const lines = (Array.isArray(evidence.steps) ? evidence.steps : []).map((s) => {
    const extra = s.status === 'passed' || s.status === 'failed'
      ? ` (exit ${s.exitCode ?? 'none'}, ${s.durationMs} ms${s.timedOut ? ', timed out' : ''})` : '';
    return `${s.name}: ${s.status}${extra}`;
  });
  if (!evidence.clean) lines.push('Note: the working tree is not clean. This evidence cannot complete a handoff.');
  lines.push(`Gate ${evidence.passed ? 'passed' : 'failed'} for ${String(evidence.commit).slice(0, 12)}. Evidence: ${file}`);
  return lines;
}

/** The evidence file path for one commit (it may not exist). Null outside a git repository. */
export function evidencePath(repoRoot, commit) {
  try {
    const commonDir = execFileSync('git', ['rev-parse', '--git-common-dir'], { cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return join(evidenceDir(repoRoot, commonDir), `${commit}.json`);
  } catch {
    return null;
  }
}
