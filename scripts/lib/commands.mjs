// The command table. Each entry loads its handler only when used, so start-up stays fast.
const load = (file) => () => import(new URL(`../commands/${file}.mjs`, import.meta.url));

export const COMMANDS = {
  'config check': { help: 'Check .sleekadd/config.json', load: load('config-check') },
  'contract check': { help: 'Check a contract file: contract check <file>', load: load('contract-check') },
  'contract propose': { help: 'Write a new or changed contract (state proposed)', load: load('contract-propose') },
  'contract accept': { help: 'A consumer team accepts a contract: --team --by', load: load('contract-accept') },
  'contract test': { help: 'Check a real API against a contract: --base-url', load: load('contract-test') },
  'stub serve': { help: 'Serve a contract\'s example responses on 127.0.0.1', load: load('stub-serve') },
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
  'context init': { help: 'Make the context branch, or get a clone of it', load: load('context-init') },
  'context save': { help: 'Save files to the context branch: --team --message --from <dir> <paths>', load: load('context-save') },
  'context path': { help: 'Print the folder of the local context clone', load: load('context-path') },
  'gate run': { help: 'Run typecheck, lint, test, build and save evidence', load: load('gate-run') },
  'proof mask': { help: 'Mask secrets and personal data in a log (--file or stdin)', load: load('proof-mask') },
  'handoff save': { help: 'Check and save a handoff (--file <json>), then make status.md again', load: load('handoff-save') },
  'context summary': { help: 'Print the short context summary for a team (--team)', load: load('context-summary') },
  'status build': { help: "Make index.md, BOARD.md and each team's status.md again", load: load('status-build') },
};
