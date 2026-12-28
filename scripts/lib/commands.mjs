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
  'context init': { help: 'Make the context branch, or get a clone of it', load: load('context-init') },
  'context save': { help: 'Save files to the context branch: --team --message --from <dir> <paths>', load: load('context-save') },
  'context path': { help: 'Print the folder of the local context clone', load: load('context-path') },
  'gate run': { help: 'Run typecheck, lint, test, build and save evidence', load: load('gate-run') },
  'proof mask': { help: 'Mask secrets and personal data in a log (--file or stdin)', load: load('proof-mask') },
  detect: { help: 'Show what the repository can answer before setup asks (--json)', load: load('detect') },
  health: { help: 'Check setup, hooks, branch, config and tools; exit 1 on a failure (--json)', load: load('health') },
  declutter: { help: 'Show context that is too large; --apply removes old handoffs and merged lessons', load: load('declutter') },
  'scaffold plan': { help: 'Show every file setup will write: NEW, SAME or CHANGED (--answers <file>)', load: load('scaffold-plan') },
  'scaffold write': { help: 'Write new files; replace existing ones only when named (--answers, --only, --overwrite)', load: load('scaffold-write') },
  'guide build': { help: 'Make the team guide from config and agent files (--write saves .sleekadd/guide.md)', load: load('guide-build') },
};
