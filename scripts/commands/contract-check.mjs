import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { checkContract } from '../lib/contract.mjs';
import { SleekError } from '../lib/errors.mjs';

/** Read a contract file from disk. Shared by check and propose. */
export function readContractFile(file) {
  if (typeof file !== 'string' || !file) throw new SleekError('Give the contract file: contract check <file>');
  const path = resolve(file);
  if (!existsSync(path)) throw new SleekError(`No file ${path}`);
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    throw new SleekError(`${path} is not valid JSON: ${e.message}`);
  }
}

export function run({ args, flags, out }) {
  const contract = readContractFile(args[0]);
  const problems = checkContract(contract);
  if (flags.json) out(JSON.stringify({ ok: problems.length === 0, problems }, null, 2));
  if (problems.length) throw new SleekError(`Contract problems:\n- ${problems.join('\n- ')}`);
  if (!flags.json) out(`Contract is valid: ${contract.name}, ${contract.endpoints.length} endpoint(s).`);
  return 0;
}
