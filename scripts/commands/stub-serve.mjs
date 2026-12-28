import { loadContract } from '../lib/contract.mjs';
import { startStub } from '../lib/stub.mjs';
import { SleekError } from '../lib/errors.mjs';
import { contextDir } from './contract-accept.mjs';

export async function run({ args, flags, repo, out }) {
  const dir = contextDir(flags, repo);
  if (!args[0]) throw new SleekError('Give the contract name: stub serve <name>');
  const port = flags.port === undefined ? 0 : Number(flags.port);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new SleekError(`--port ${JSON.stringify(flags.port)} is not a valid port`);
  const c = loadContract(dir, args[0]);
  const stub = await startStub(c, { port });
  out(`Stub for ${c.name} v${c.version} (${c.state}) runs at ${stub.url}`);
  out('It returns the example responses. Press Ctrl+C to stop.');
  const stop = () => stub.close().then(() => process.exit(0));
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  return 0;
}
