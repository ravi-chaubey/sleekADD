import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { SleekError } from '../lib/errors.mjs';
import { checkReport } from '../lib/report.mjs';
import { DEFAULT_BUDGET } from '../lib/config.mjs';
import { need, configOrNull } from './_common.mjs';

export function run({ flags, repo, out }) {
  const file = resolve(need(flags, 'file'));
  if (!existsSync(file)) throw new SleekError(`No report at ${flags.file}`);
  const config = configOrNull(repo);
  const r = checkReport(readFileSync(file, 'utf8'), config ? config.budget : DEFAULT_BUDGET);
  if (flags.json) { out(JSON.stringify(r, null, 2)); return 0; }
  out(`Report is valid: result ${r.result}, branch ${r.branch}, commit ${r.commit}.`);
  out('A report alone does not complete a task: run the gate, the tests and the reviews.');
  return 0;
}
