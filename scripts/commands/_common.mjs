// Helpers shared by the plan, QA, board, lesson and release commands. Not a command itself.
import { existsSync, statSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, resolve, isAbsolute, dirname } from 'node:path';
import { execFileSync } from 'node:child_process';
import { SleekError } from '../lib/errors.mjs';
import { loadConfig, CONFIG_PATH } from '../lib/config.mjs';
import { writeBoard } from '../lib/board.mjs';
import { COMMIT } from '../lib/qa.mjs';
import { checkFiles, checkTeamWrite } from '../lib/safety.mjs';

/** The context folder from --context. A later task makes the context clone the default. */
export function contextFrom(flags) {
  if (typeof flags.context !== 'string' || !flags.context) {
    throw new SleekError('--context <dir> is needed: the folder of the context branch');
  }
  const dir = resolve(flags.context);
  if (!existsSync(dir) || !statSync(dir).isDirectory()) throw new SleekError(`--context ${flags.context} is not a folder`);
  return dir;
}

/** A flag value that must be given. */
export function need(flags, name) {
  const v = flags[name];
  if (typeof v !== 'string' || !v.trim()) throw new SleekError(`--${name} <value> is needed`);
  return v;
}

/** A flag value that may be left out. */
export function maybe(flags, name) {
  return typeof flags[name] === 'string' ? flags[name] : undefined;
}

/** One positional argument that must be given. */
export function arg(args, what) {
  if (!args[0]) throw new SleekError(`${what} is needed`);
  return args[0];
}

/** The project config when the repo has one; null when it has none. A broken config still fails. */
export function configOrNull(repo) {
  return existsSync(join(repo, CONFIG_PATH)) ? loadConfig(repo) : null;
}

function git(cwd, args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
}

/** The commit of the context folder when it is a git clone; otherwise null. */
export function contextCommit(contextDir) {
  if (!existsSync(join(contextDir, '.git'))) return null;
  try {
    return git(contextDir, ['rev-parse', 'HEAD']);
  } catch {
    return null;
  }
}

/** Gate evidence for one commit from `<git common dir>/sleekadd/evidence/<commit>.json`, or null. */
export function readGateEvidence(repo, commit) {
  if (typeof commit !== 'string' || !COMMIT.test(commit)) return null;
  let common;
  try {
    common = git(repo, ['rev-parse', '--git-common-dir']);
  } catch {
    return null;
  }
  const file = join(isAbsolute(common) ? common : join(repo, common), 'sleekadd', 'evidence', `${commit}.json`);
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/** Make BOARD.md again after a change. Returns its path. */
export function rebuildBoard(contextDir, config) {
  return writeBoard(contextDir, { now: new Date(), commit: contextCommit(contextDir), config });
}

/** Write files into a plain context folder (no git), after the same checks as a save. */
export function writePlain(contextDir, files, team) {
  checkFiles(files);
  if (team !== undefined) checkTeamWrite(files, team);
  for (const f of files) {
    const target = join(contextDir, f.path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, f.content);
  }
}
