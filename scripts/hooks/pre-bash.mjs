#!/usr/bin/env node
// PreToolUse hook on Bash (spec section 9). It blocks only three cases:
// a git push to main or master, any force-push, and a git commit whose staged changes hold a likely secret.
// Everything else, and any internal error, exits 0.
import { realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, resolve, basename } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readEvent, runGit, repoRootOf, hasConfig, eventCwd } from './_hook.mjs';
import { scanText } from '../lib/safety.mjs';

const PROTECTED = new Set(['main', 'master']);
const SEPARATORS = ['&&', '||', ';;', ';', '|&', '|', '&', '\n', '(', ')'];

/**
 * Split a shell command line into simple commands, each a list of words with quotes removed.
 * It is not a full shell parser. It handles quotes, backslashes, comments and the usual operators.
 */
export function splitCommands(line) {
  const s = String(line ?? '');
  const commands = [];
  let words = [];
  let word = '';
  let inWord = false;
  const endWord = () => {
    if (inWord) words.push(word);
    word = '';
    inWord = false;
  };
  const endCommand = () => {
    endWord();
    if (words.length) commands.push(words);
    words = [];
  };
  for (let i = 0; i < s.length;) {
    const c = s[i];
    if (c === "'") {
      const end = s.indexOf("'", i + 1);
      const stop = end === -1 ? s.length : end;
      word += s.slice(i + 1, stop);
      inWord = true;
      i = stop + 1;
      continue;
    }
    if (c === '"') {
      inWord = true;
      i++;
      while (i < s.length && s[i] !== '"') {
        if (s[i] === '\\' && i + 1 < s.length && '"\\$`\n'.includes(s[i + 1])) { word += s[i + 1]; i += 2; continue; }
        word += s[i++];
      }
      i++;
      continue;
    }
    if (c === '\\') {
      if (s[i + 1] === '\n') { i += 2; continue; }
      if (i + 1 < s.length) { word += s[i + 1]; inWord = true; }
      i += 2;
      continue;
    }
    if (c === '#' && !inWord) {
      const nl = s.indexOf('\n', i);
      i = nl === -1 ? s.length : nl;
      continue;
    }
    const op = SEPARATORS.find((x) => s.startsWith(x, i));
    if (op) { endCommand(); i += op.length; continue; }
    if (c === ' ' || c === '\t' || c === '\r') { endWord(); i++; continue; }
    word += c;
    inWord = true;
    i++;
  }
  endCommand();
  return commands;
}

const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/;
const WRAPPERS = new Set(['sudo', 'command', 'exec', 'time', 'nohup', 'nice']);
const GIT_VALUE_OPTIONS = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--super-prefix', '--config-env', '--exec-path']);

/** For a git command: { sub, args, dirs } where dirs are the -C folders in order; otherwise null. */
export function parseGit(words) {
  let i = 0;
  while (i < words.length && (ASSIGNMENT.test(words[i]) || WRAPPERS.has(words[i]) || words[i] === 'env')) i++;
  if (i >= words.length) return null;
  const name = basename(words[i]);
  if (name !== 'git' && name !== 'git.exe') return null;
  i++;
  const dirs = [];
  while (i < words.length && words[i].startsWith('-')) {
    const w = words[i];
    if (w === '-C') { if (words[i + 1] !== undefined) dirs.push(words[i + 1]); i += 2; continue; }
    if (GIT_VALUE_OPTIONS.has(w)) { i += 2; continue; }
    i++;
  }
  if (i >= words.length) return null;
  return { sub: words[i], args: words.slice(i + 1), dirs };
}

function stripHeads(ref) {
  return ref.startsWith('refs/heads/') ? ref.slice('refs/heads/'.length) : ref;
}

const PUSH_VALUE_OPTIONS = new Set(['-o', '--push-option', '--repo', '--receive-pack', '--exec']);

/** Why a push must be blocked, or null. currentBranch() is called only when needed. */
export function pushProblem(args, currentBranch) {
  const positional = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--') { positional.push(...args.slice(i + 1)); break; }
    if (a === '--force' || a.startsWith('--force-with-lease') || a === '--force-if-includes') {
      if (a !== '--force-if-includes') return 'a force-push can delete other people\'s work';
      continue;
    }
    if (a === '--mirror') return 'a mirror push forces every branch, main included';
    if (a === '--all' || a === '--branches') return 'it pushes every branch, main included';
    if (/^-[A-Za-z]+$/.test(a)) {
      if (a.includes('f')) return 'a force-push can delete other people\'s work';
      if (a.endsWith('o')) i++;
      continue;
    }
    if (a.startsWith('-')) {
      if (PUSH_VALUE_OPTIONS.has(a)) i++;
      continue;
    }
    positional.push(a);
  }
  const refspecs = positional.slice(1);
  if (refspecs.some((r) => r.startsWith('+'))) return 'a "+" refspec is a force-push and can delete other people\'s work';
  const targets = refspecs.length === 0 ? ['HEAD'] : refspecs.map((r) => {
    const colon = r.indexOf(':');
    return colon === -1 ? r : r.slice(colon + 1) || r.slice(0, colon);
  });
  for (const raw of targets) {
    let t = stripHeads(raw);
    if (t === 'HEAD' || t === '@') t = currentBranch() || '';
    if (PROTECTED.has(stripHeads(t))) return `it pushes to ${stripHeads(t)}; changes reach ${stripHeads(t)} only through a reviewed pull request`;
  }
  return null;
}

const COMMIT_VALUE_SHORT = new Set(['m', 'F', 'C', 'c', 't']);
const COMMIT_VALUE_LONG = new Set(['--message', '--file', '--reuse-message', '--reedit-message', '--template', '--author',
  '--date', '--fixup', '--squash', '--cleanup', '--trailer', '--pathspec-from-file']);

/** { all, paths } for a git commit's arguments. */
export function commitOptions(args) {
  let all = false;
  const paths = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--') { paths.push(...args.slice(i + 1)); break; }
    if (a === '--all') { all = true; continue; }
    if (a.startsWith('--')) { if (!a.includes('=') && COMMIT_VALUE_LONG.has(a)) i++; continue; }
    if (a.startsWith('-') && a.length > 1) {
      for (let k = 1; k < a.length; k++) {
        if (a[k] === 'a') all = true;
        if (COMMIT_VALUE_SHORT.has(a[k])) { if (k === a.length - 1) i++; break; }
      }
      continue;
    }
    paths.push(a);
  }
  return { all, paths };
}

function addedLines(diff) {
  return diff.split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++')).map((l) => l.slice(1)).join('\n');
}

/** Why a commit must be blocked, or null. */
export function commitProblem(root, args) {
  const { all, paths } = commitOptions(args);
  const diffs = [runGit(['diff', '--cached', '--no-color', '--no-ext-diff', '-U0'], { cwd: root }).stdout];
  if (all || paths.length) {
    diffs.push(runGit(['diff', '--no-color', '--no-ext-diff', '-U0', ...(paths.length ? ['--', ...paths] : [])], { cwd: root }).stdout);
  }
  const found = scanText(diffs.map(addedLines).join('\n'));
  if (!found.length) return null;
  const kinds = [...new Set(found.map((f) => f.kind))].join(', ');
  return `the changes to commit hold a likely secret (${kinds}). Remove it, keep secrets in the secret store, then commit again`;
}

function cd(cwd, words) {
  const target = words[1];
  if (!target || target === '~') return homedir();
  if (target === '-' || target.startsWith('-')) return cwd;
  const t = target.startsWith('~/') ? resolve(homedir(), target.slice(2)) : target;
  return isAbsolute(t) ? t : resolve(cwd, t);
}

/** The reason to block a Bash command line, or null to allow it. */
export function checkCommandLine(line, startCwd) {
  let cwd = startCwd;
  for (const words of splitCommands(line)) {
    if (words[0] === 'cd' || words[0] === 'pushd') { cwd = cd(cwd, words); continue; }
    const gitCmd = parseGit(words);
    if (!gitCmd || (gitCmd.sub !== 'push' && gitCmd.sub !== 'commit')) continue;
    const dir = gitCmd.dirs.reduce((d, x) => (isAbsolute(x) ? x : resolve(d, x)), cwd);
    const root = repoRootOf(dir);
    if (!hasConfig(root)) continue;
    const problem = gitCmd.sub === 'push'
      ? pushProblem(gitCmd.args, () => runGit(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: root }).stdout.trim())
      : commitProblem(root, gitCmd.args);
    if (problem) return `git ${gitCmd.sub} refused: ${problem}.`;
  }
  return null;
}

function main() {
  const event = readEvent();
  if (!event || (event.tool_name !== undefined && event.tool_name !== 'Bash') || !event.tool_input || typeof event.tool_input.command !== 'string') return 0;
  const reason = checkCommandLine(event.tool_input.command, eventCwd(event));
  if (!reason) return 0;
  process.stderr.write(`sleekADD blocked this command: ${reason}\n`);
  return 2;
}

function isMainModule() {
  try {
    return Boolean(process.argv[1]) && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
  } catch {
    return false;
  }
}

if (isMainModule()) {
  let code = 0;
  try {
    code = main();
  } catch {
    code = 0;
  }
  process.exitCode = code;
}
