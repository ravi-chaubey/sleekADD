import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { join, relative, resolve, isAbsolute } from 'node:path';
import { loadConfig } from '../lib/config.mjs';
import { saveContext } from '../lib/context.mjs';
import { SleekError } from '../lib/errors.mjs';
import { checkPath } from '../lib/safety.mjs';

/** Read each path from the --from folder. Paths are also the paths on the context branch. */
function readFiles(from, paths) {
  const root = realpathSync(from);
  const problems = paths.flatMap(checkPath);
  if (problems.length) throw new SleekError(`Refused to save:\n- ${problems.join('\n- ')}`);
  return paths.map((p) => {
    const file = join(root, p);
    let real;
    try {
      if (!lstatSync(file).isFile()) throw new Error('not a plain file');
      real = realpathSync(file);
    } catch (e) {
      throw new SleekError(`${p}: cannot read it from ${root} (${e.code || e.message})`);
    }
    const rel = relative(root, real);
    if (rel.startsWith('..') || isAbsolute(rel)) throw new SleekError(`${p}: is outside ${root}`);
    return { path: p, content: readFileSync(real, 'utf8') };
  });
}

export function run({ args, repo, flags, out }) {
  if (typeof flags.team !== 'string') throw new SleekError('context save needs --team <id>');
  if (typeof flags.message !== 'string') throw new SleekError('context save needs --message <text>');
  if (args.length === 0) throw new SleekError('context save needs at least one file path');
  const cfg = loadConfig(repo);
  if (!cfg.teams.some((t) => t.id === flags.team)) throw new SleekError(`Unknown team "${flags.team}"`);
  const files = readFiles(resolve(typeof flags.from === 'string' ? flags.from : process.cwd()), args);
  const r = saveContext(cfg, repo, files, flags.message, { team: flags.team });
  if (flags.json) out(JSON.stringify({ ok: true, ...r }, null, 2));
  else out(`Saved ${files.length} file(s) to ${cfg.context.branch} at ${r.commit.slice(0, 12)}${r.changed ? '' : ' (no change)'}.`);
  return 0;
}
