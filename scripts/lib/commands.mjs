// The command table. Each entry loads its handler only when used, so start-up stays fast.
const load = (file) => () => import(new URL(`../commands/${file}.mjs`, import.meta.url));

export const COMMANDS = {
  'config check': { help: 'Check .sleekadd/config.json', load: load('config-check') },
  'context init': { help: 'Make the context branch, or get a clone of it', load: load('context-init') },
  'context save': { help: 'Save files to the context branch: --team --message --from <dir> <paths>', load: load('context-save') },
  'context path': { help: 'Print the folder of the local context clone', load: load('context-path') },
  'gate run': { help: 'Run typecheck, lint, test, build and save evidence', load: load('gate-run') },
  'proof mask': { help: 'Mask secrets and personal data in a log (--file or stdin)', load: load('proof-mask') },
};
