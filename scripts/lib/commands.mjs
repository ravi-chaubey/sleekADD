// The command table. Each entry loads its handler only when used, so start-up stays fast.
const load = (file) => () => import(new URL(`../commands/${file}.mjs`, import.meta.url));

export const COMMANDS = {
  'config check': { help: 'Check .sleekadd/config.json', load: load('config-check') },
  'plan check': { help: 'Check the plan for loops, unknown and duplicate ids', load: load('plan-check') },
  'task set-state': { help: 'Move a task to a new state (checks the rules)', load: load('task-set-state') },
  'task approve': { help: 'Record a named approval for a task', load: load('task-approve') },
  'qa record': { help: 'Record a QA result for one commit', load: load('qa-record') },
  'board build': { help: 'Make BOARD.md again from the context files', load: load('board-build') },
  'board html': { help: 'Write the board as one HTML page (--out)', load: load('board-html') },
  'lesson add': { help: 'Propose a lesson for the team (3W1H1I)', load: load('lesson-add') },
  'lesson approve': { help: 'Approve a lesson with a name', load: load('lesson-approve') },
  'release record': { help: 'Record a release result for the DORA metrics', load: load('release-record') },
  metrics: { help: 'Show the four DORA metrics', load: load('metrics') },
};
