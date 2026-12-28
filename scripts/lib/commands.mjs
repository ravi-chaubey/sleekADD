// The command table. Each entry loads its handler only when used, so start-up stays fast.
const load = (file) => () => import(new URL(`../commands/${file}.mjs`, import.meta.url));

export const COMMANDS = {
  'config check': { help: 'Check .sleekadd/config.json', load: load('config-check') },
  'contract check': { help: 'Check a contract file: contract check <file>', load: load('contract-check') },
  'contract propose': { help: 'Write a new or changed contract (state proposed)', load: load('contract-propose') },
  'contract accept': { help: 'A consumer team accepts a contract: --team --by', load: load('contract-accept') },
  'contract test': { help: 'Check a real API against a contract: --base-url', load: load('contract-test') },
  'stub serve': { help: 'Serve a contract\'s example responses on 127.0.0.1', load: load('stub-serve') },
};
