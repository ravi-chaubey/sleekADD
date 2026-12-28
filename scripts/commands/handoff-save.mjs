import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadConfig } from '../lib/config.mjs';
import { initContext, saveContext } from '../lib/context.mjs';
import { SleekError } from '../lib/errors.mjs';
import { saveHandoff, regenerateAll } from '../lib/handoff.mjs';
import { contextFrom, need, writePlain } from './_common.mjs';

function readInput(file) {
  let text;
  try {
    text = readFileSync(resolve(file), 'utf8');
  } catch (e) {
    throw new SleekError(`Cannot read --file ${file} (${e.code || e.message})`);
  }
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new SleekError(`--file ${file} is not valid JSON: ${e.message}`);
  }
}

export function run({ flags, repo, out }) {
  const input = readInput(need(flags, 'file'));
  const cfg = loadConfig(repo);
  const now = new Date();
  let files;
  let where;
  if (flags.context !== undefined) {
    const dir = contextFrom(flags, repo);
    files = saveHandoff(input, cfg, repo, { contextDir: dir, now });
    writePlain(dir, files, input.team);
    writePlain(dir, regenerateAll(dir, cfg, { now }));
    where = dir;
  } else {
    const { dir } = initContext(cfg, repo);
    files = saveHandoff(input, cfg, repo, { contextDir: dir, now });
    const r = saveContext(cfg, repo, files, `handoff: ${input.task} (${input.status})`, {
      team: input.team, regenerate: (d) => regenerateAll(d, cfg, { now }),
    });
    where = `${cfg.context.branch} at ${r.commit.slice(0, 12)}`;
  }
  const path = files[0].path;
  if (flags.json) out(JSON.stringify({ ok: true, path, status: input.status }, null, 2));
  else out(`Saved ${input.status} handoff ${path} (${where}).`);
  return 0;
}
