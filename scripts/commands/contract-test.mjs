import { loadContract, contractTest } from '../lib/contract.mjs';
import { SleekError } from '../lib/errors.mjs';
import { contextDir } from './contract-accept.mjs';

export async function run({ args, flags, repo, out }) {
  const dir = contextDir(flags, repo);
  if (!args[0]) throw new SleekError('Give the contract name: contract test <name> --base-url <url>');
  if (typeof flags['base-url'] !== 'string') throw new SleekError('--base-url <url> is required');
  const c = loadContract(dir, args[0]);
  const r = await contractTest(c, flags['base-url']);
  if (flags.json) out(JSON.stringify(r, null, 2));
  else {
    for (const x of r.results) out(`${x.ok ? 'ok  ' : 'FAIL'} ${x.endpoint}${x.ok ? '' : `: ${x.problems.join('; ')}`}`);
    out(r.passed ? `Contract test passed: ${c.name} v${c.version}.` : `Contract test failed: ${c.name} v${c.version}.`);
  }
  return r.passed ? 0 : 1;
}
