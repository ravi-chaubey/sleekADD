import { proposeContract, waitingFor } from '../lib/contract.mjs';
import { readContractFile } from './contract-check.mjs';
import { contextDir } from './contract-accept.mjs';

export function run({ args, flags, repo, out }) {
  const dir = contextDir(flags, repo);
  const c = proposeContract(dir, readContractFile(args[0]));
  const waiting = waitingFor(c);
  if (flags.json) out(JSON.stringify({ ok: true, contract: c, waitingFor: waiting }, null, 2));
  else if (waiting.length) out(`Contract ${c.name} v${c.version} ${c.state}. Waiting for: ${waiting.join(', ')}.`);
  else out(`Contract ${c.name} v${c.version} ${c.state}. Every consumer accepted.`);
  return 0;
}
