import { resolve } from 'node:path';
import { loadContract, saveContract, acceptContract, waitingFor } from '../lib/contract.mjs';
import { SleekError } from '../lib/errors.mjs';

/** The context folder from --context. Shared by the contract and stub commands. */
export function contextDir(flags) {
  if (typeof flags.context !== 'string' || !flags.context) throw new SleekError('--context <dir> is required: the context branch folder');
  return resolve(flags.context);
}

export function run({ args, flags, out }) {
  const dir = contextDir(flags);
  if (!args[0]) throw new SleekError('Give the contract name: contract accept <name> --team <id> --by <name>');
  if (typeof flags.team !== 'string') throw new SleekError('--team <id> is required');
  if (typeof flags.by !== 'string') throw new SleekError('--by <name> is required');
  const c = acceptContract(loadContract(dir, args[0]), flags.team, flags.by);
  saveContract(dir, c);
  const waiting = waitingFor(c);
  if (flags.json) out(JSON.stringify({ ok: true, contract: c, waitingFor: waiting }, null, 2));
  else out(`Team ${flags.team} accepted ${c.name} v${c.version}. State: ${c.state}.${waiting.length ? ` Waiting for: ${waiting.join(', ')}.` : ''}`);
  return 0;
}
