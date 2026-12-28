// Helpers shared by `scaffold plan` and `scaffold write`. Not a command itself.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { SleekError } from '../lib/errors.mjs';
import { planScaffold, scaffoldInputs } from '../lib/scaffold.mjs';

/** The plan from the --answers file. */
export function planFromFlags(repo, flags) {
  if (typeof flags.answers !== 'string' || !flags.answers) {
    throw new SleekError('--answers <file> is needed: a JSON file with the setup answers');
  }
  let answers;
  try {
    answers = JSON.parse(readFileSync(resolve(flags.answers), 'utf8'));
  } catch (e) {
    throw new SleekError(`Could not read --answers ${flags.answers}: ${e.message}`);
  }
  const { config, options } = scaffoldInputs(answers, repo);
  return planScaffold(config, repo, options);
}

/** A comma list flag as an array, or undefined. */
export function listFlag(flags, name) {
  if (flags[name] === undefined) return undefined;
  return String(flags[name]).split(',').map((s) => s.trim()).filter(Boolean);
}
