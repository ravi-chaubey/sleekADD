// The command table. Each entry loads its handler only when used, so start-up stays fast.
const load = (file) => () => import(new URL(`../commands/${file}.mjs`, import.meta.url));

export const COMMANDS = {
  'config check': { help: 'Check .sleekadd/config.json', load: load('config-check') },
  'gate run': { help: 'Run typecheck, lint, test, build and save evidence', load: load('gate-run') },
  'proof mask': { help: 'Mask secrets and personal data in a log (--file or stdin)', load: load('proof-mask') },
};
