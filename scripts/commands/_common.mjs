// Helpers shared by the plan, QA, board, lesson and release commands. Not a command itself.
import { existsSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { execFileSync } from 'node:child_process';
import { SleekError } from '../lib/errors.mjs';
import { loadConfig, CONFIG_PATH } from '../lib/config.mjs';
import { contextDirFor, initContext, refreshContext, syncContext } from '../lib/context.mjs';
import { writeBoard } from '../lib/board.mjs';
import { readEvidence } from '../lib/gate.mjs';
import { regenerateAll } from '../lib/handoff.mjs';
import { checkFiles, checkTeamWrite } from '../lib/safety.mjs';

/**
 * The context folder: --context when given (it must exist), otherwise the project's local context clone.
 * The clone is made with `context init` when it does not exist yet.
 */
export function contextFrom(flags, repo) {
  if (flags.context !== undefined) {
    if (typeof flags.context !== 'string' || !flags.context) throw new SleekError('--context <dir> needs a folder');
    const dir = resolve(flags.context);
    if (!existsSync(dir) || !statSync(dir).isDirectory()) throw new SleekError(`--context ${flags.context} is not a folder`);
    return dir;
  }
  return defaultContextDir(repo);
}

/** The project's local context clone, made when it is missing. Needs the project config. */
export function defaultContextDir(repo) {
  const root = resolve(repo || process.cwd());
  if (!existsSync(join(root, CONFIG_PATH))) {
    throw new SleekError(`No ${CONFIG_PATH} in ${root}. Run /sleekadd:setup first, or give --context <dir>.`);
  }
  const config = loadConfig(root);
  const dir = contextDirFor(config, root);
  if (!existsSync(join(dir, '.git'))) initContext(config, root);
  return dir;
}

/**
 * The context folder when one exists, without making a clone: --context, else the local clone when it is there.
 * Null when there is no config, no clone or no remote.
 */
export function existingContextDir(flags, repo) {
  if (flags.context !== undefined) return contextFrom(flags, repo);
  const root = resolve(repo || process.cwd());
  if (!existsSync(join(root, CONFIG_PATH))) return null;
  try {
    const dir = contextDirFor(loadConfig(root), root);
    return existsSync(join(dir, '.git')) ? dir : null;
  } catch {
    return null;
  }
}

const oneLine = (s) => String(s ?? '').split('\n').map((l) => l.trim()).filter(Boolean).join('; ').slice(0, 300);
const warn = (text) => process.stderr.write(`${text}\n`);

/**
 * Share a change made in the default context clone at once: commit and push every changed file, so other people
 * see a claim or a state change without waiting for a manual sync. With --context (tests, plain folders) nothing
 * is pushed. When the push fails (for example no network), the local change stays and one warning line says to
 * run `context sync`. The command does not fail. Returns { shared, commit?, warning? }.
 */
export function shareChange(flags, repo, message) {
  if (flags.context !== undefined) return { shared: false };
  const root = resolve(repo || process.cwd());
  const config = loadConfig(root);
  const now = new Date();
  try {
    const r = syncContext(config, root, message, { regenerate: (d) => regenerateAll(d, config, { now }) });
    return { shared: true, commit: r.commit };
  } catch (e) {
    if (!(e instanceof SleekError)) throw e;
    const conflict = e.code === 'CONTEXT_CONFLICT';
    const warning = conflict
      ? `Warning: the change is saved in the local context clone but not shared, because another session changed the `
        + `same file (${oneLine(e.message)}). Resolve the conflict in the context clone, then run `
        + `\`node "$SLEEKADD_CLI" context sync --message "${message}"\`.`
      : `Warning: the change is saved in the local context clone but not shared (${oneLine(e.message)}). `
        + `Run \`node "$SLEEKADD_CLI" context sync --message "${message}"\` when the remote can be reached.`;
    warn(warning);
    return { shared: false, warning, code: e.code };
  }
}

/**
 * Read the newest context from the remote before a decision that depends on other sessions (a manager claim).
 * Local changes that are not pushed yet are saved first. With --context it does nothing.
 * On a failure it prints one warning line and the caller uses the local copy.
 */
export function pullContext(flags, repo, dir) {
  if (flags.context !== undefined) return { updated: false };
  const root = resolve(repo || process.cwd());
  const config = loadConfig(root);
  let r = refreshContext(config, dir);
  if (!r.updated) {
    try {
      syncContext(config, root, 'sleekadd: save pending changes', {
        regenerate: (d) => regenerateAll(d, config, { now: new Date() }),
      });
      r = refreshContext(config, dir);
    } catch (e) {
      if (!(e instanceof SleekError)) throw e;
      r = { updated: false, note: oneLine(e.message) };
    }
  }
  if (!r.updated) {
    warn(`Warning: could not read the newest context from the remote (${oneLine(r.note)}). `
      + 'This uses the local copy, so a newer change by another session may not show.');
  }
  return r;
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

/**
 * Gate evidence for one commit: the local file in `<git common dir>/sleekadd/evidence/`, else the shared copy in
 * the context folder (`evidence/<commit>.json`), or null.
 */
export function readGateEvidence(repo, commit, contextDir) {
  return readEvidence(repo, commit, { contextDir });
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
