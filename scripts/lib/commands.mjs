// The command table. Each entry loads its handler only when used, so start-up stays fast.
const load = (file) => () => import(new URL(`../commands/${file}.mjs`, import.meta.url));

export const COMMANDS = {
  'config check': { help: 'Check .sleekadd/config.json', load: load('config-check') },
};
