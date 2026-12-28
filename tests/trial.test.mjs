// End-to-end trial: one sample web project, two people, two teams, through the CLI that the skills use.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const CLI = fileURLToPath(new URL('../scripts/cli.mjs', import.meta.url));
const HOOKS = fileURLToPath(new URL('../scripts/hooks/', import.meta.url));

const root = mkdtempSync(join(tmpdir(), 'sleekadd-trial-'));
const remote = join(root, 'remote.git');

const BASE_ENV = {
  ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0',
  GIT_AUTHOR_NAME: 'Setup', GIT_AUTHOR_EMAIL: 'setup@example.invalid',
  GIT_COMMITTER_NAME: 'Setup', GIT_COMMITTER_EMAIL: 'setup@example.invalid',
};
function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: BASE_ENV }).trim();
}

// Each person has their own home folder and global git config with no identity, so only the project
// repo's identity can name the author of a context commit.
function person(name, email, home) {
  const homeDir = join(root, home);
  mkdirSync(homeDir, { recursive: true });
  const gitconfig = join(homeDir, '.gitconfig');
  writeFileSync(gitconfig, '[init]\n\tdefaultBranch = main\n');
  const env = {
    ...process.env, HOME: homeDir, SLEEKADD_HOME: join(homeDir, '.sleekadd'), GIT_CONFIG_GLOBAL: gitconfig,
    GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0',
  };
  return {
    name,
    env,
    run(repo, ...args) {
      const r = spawnSync(process.execPath, [CLI, ...args, '--repo', repo], { encoding: 'utf8', env });
      return { code: r.status, out: r.stdout, err: r.stderr };
    },
    ok(repo, ...args) {
      const r = this.run(repo, ...args);
      assert.equal(r.code, 0, `${args.join(' ')}\n${r.out}\n${r.err}`);
      return r.out;
    },
    setIdentity(repo) {
      git(repo, 'config', 'user.name', name);
      git(repo, 'config', 'user.email', email);
    },
  };
}

const one = person('Dev One', 'one@example.invalid', 'home1');
const two = person('Dev Two', 'two@example.invalid', 'home2');
let app;
let app2;

function task(id, title, team, owner, files, dependsOn, risk = 'low') {
  return {
    id, title, milestone: 'm1', team, owner, result: title, risk, dependsOn, files,
    doneCriteria: [{ id: 'd1', text: `${title} works` }],
    qa: [{ id: 'q1', criterion: 'd1', steps: 'run npm test', expected: 'tests pass', type: 'automated',
      result: 'not run', evidence: null, ranBy: null, commit: null }],
    state: 'planned', blocked: null, approvals: [], branch: null, commit: null, pr: null, history: [],
  };
}

function board(p, repo) {
  const dir = p.ok(repo, 'context', 'path').trim();
  return readFileSync(join(dir, 'BOARD.md'), 'utf8');
}

test('setup: detect, suggest, plan and write the scaffold on a sample web app', () => {
  git(root, 'init', '-q', '--bare', remote);
  app = join(root, 'app');
  git(root, 'clone', '-q', remote, app);
  one.setIdentity(app);
  writeFileSync(join(app, 'package.json'), JSON.stringify({
    name: 'todo-web', type: 'module',
    scripts: { test: 'node --test', lint: 'node -e "process.exit(0)"', build: 'node -e "process.exit(0)"', dev: 'node server.mjs' },
  }));
  writeFileSync(join(app, 'package-lock.json'), '{}');
  writeFileSync(join(app, 'tailwind.config.js'), 'module.exports = { content: [] };\n');
  mkdirSync(join(app, 'src'));
  mkdirSync(join(app, 'tests'));
  writeFileSync(join(app, 'src', 'add.mjs'), 'export const add = (a, b) => a + b;\n');
  writeFileSync(join(app, 'tests', 'add.test.mjs'),
    "import { test } from 'node:test'; import assert from 'node:assert/strict'; import { add } from '../src/add.mjs';\n"
    + "test('add', () => assert.equal(add(1, 2), 3));\n");
  git(app, 'checkout', '-q', '-b', 'main');
  git(app, 'add', '-A');
  git(app, 'commit', '-qm', 'init');
  git(app, 'push', '-q', 'origin', 'main');

  const detected = JSON.parse(one.ok(app, 'detect', '--json'));
  assert.equal(detected.commands.test, 'npm test');
  assert.ok(detected.platforms.includes('web'), 'Tailwind marks a web app');

  const answers = join(root, 'answers.json');
  writeFileSync(answers, JSON.stringify({
    project: { name: 'Todo Health', description: 'A to-do app for clinic staff' },
    teams: [{ id: 'web', name: 'Web', lead: 'Asha', paths: ['src/'] }, { id: 'api', name: 'API', lead: 'Ben', paths: ['api/'] }],
    commands: { test: 'npm test', lint: 'npm run lint', build: 'npm run build', run: 'npm run dev' },
    approvers: { design: 'Asha', highRisk: 'Ben', release: 'Ben' },
    release: { gitops: false, pipeline: 'GitHub Actions', secretStore: 'GitHub Actions secrets' },
    communication: { medium: 'Slack', connections: ['GitHub', 'Slack'] },
    knowledge: { share: true },
    architecture: 'monolith', domain: 'telemedicine', regions: ['Germany', 'India'],
    dataKinds: ['patient records', 'email addresses'], public: false,
  }));
  const suggest = one.ok(app, 'scaffold', 'suggest', '--answers', answers);
  assert.match(suggest, /\[x\] accessibility/);
  assert.match(suggest, /\[x\] gdpr/);
  assert.match(suggest, /\[x\] dpdp/);
  assert.match(suggest, /not legal advice/);

  const plan = one.ok(app, 'scaffold', 'plan', '--answers', answers);
  assert.match(plan, /NEW +\.claude\/agents\/developer\.md/);
  assert.match(plan, /0 changed/);
  one.ok(app, 'scaffold', 'write', '--answers', answers);
  for (const f of ['.sleekadd/config.json', '.sleekadd/rules.md', '.sleekadd/run.md', '.sleekadd/guide.md',
    '.claude/agents/manager.md', '.claude/agents/compliance-gdpr.md', '.github/pull_request_template.md',
    'docs/okf/index.md', 'CLAUDE.md']) {
    assert.ok(existsSync(join(app, f)), f);
  }
  assert.match(readFileSync(join(app, '.claude/agents/developer.md'), 'utf8'), /model: sonnet/);
  assert.match(readFileSync(join(app, '.claude/agents/test-runner.md'), 'utf8'), /model: haiku/);

  // A second write changes nothing that exists.
  const again = one.ok(app, 'scaffold', 'plan', '--answers', answers);
  assert.match(again, /0 new/);

  git(app, 'checkout', '-q', '-b', 'setup/sleekadd');
  git(app, 'add', '-A');
  git(app, 'commit', '-qm', 'chore: sleekADD setup');
  git(app, 'push', '-q', '-u', 'origin', 'setup/sleekadd');

  // Main stays clean: no sleekADD file on main.
  const onMain = git(app, 'ls-tree', '-r', '--name-only', 'origin/main').split('\n');
  assert.deepEqual(onMain.sort(), ['package-lock.json', 'package.json', 'src/add.mjs', 'tailwind.config.js', 'tests/add.test.mjs']);
});

test('plan with a contract between teams; the client task waits only for the agreed contract', () => {
  one.ok(app, 'context', 'init');
  const dir = one.ok(app, 'context', 'path').trim();
  mkdirSync(join(dir, 'plan', 'milestones'), { recursive: true });
  mkdirSync(join(dir, 'plan', 'tasks'), { recursive: true });
  writeFileSync(join(dir, 'plan', 'goal.md'), '# Clinic staff can manage their to-do list\n');
  writeFileSync(join(dir, 'plan', 'milestones', 'm1.json'), JSON.stringify({ id: 'm1', title: 'First usable list', order: 1 }, null, 2) + '\n');
  for (const t of [
    task('add-helper', 'Add helper', 'web', 'Dev One', ['src/'], []),
    task('tasks-api', 'Tasks API', 'api', 'Dev Two', ['api/'], [], 'high'),
    task('list-page', 'List page', 'web', 'Dev One', ['src/list/'], ['contract:tasks-api']),
  ]) writeFileSync(join(dir, 'plan', 'tasks', `${t.id}.json`), JSON.stringify(t, null, 2) + '\n');

  const contract = join(root, 'contract.json');
  writeFileSync(contract, JSON.stringify({
    name: 'tasks-api', provider: 'api', consumers: ['web'], version: 1, state: 'proposed', acceptedBy: {},
    endpoints: [{ method: 'GET', path: '/tasks', request: { fields: [] },
      response: { status: 200, fields: ['tasks'], example: { tasks: [{ id: 1, title: 'Call patient' }] } } }],
  }));
  one.ok(app, 'contract', 'propose', contract);
  assert.match(one.ok(app, 'plan', 'check'), /Plan is valid: 3 task/);

  const early = one.run(app, 'task', 'set-state', 'list-page', '--state', 'ready', '--by', 'Dev One');
  assert.equal(early.code, 1);
  assert.match(early.out + early.err, /contract tasks-api is not agreed/);

  one.ok(app, 'contract', 'accept', 'tasks-api', '--team', 'web', '--by', 'Dev One');
  for (const id of ['add-helper', 'tasks-api', 'list-page']) one.ok(app, 'task', 'set-state', id, '--state', 'ready', '--by', 'Dev One');
  one.ok(app, 'context', 'sync', '--message', 'plan: first milestone');
  assert.match(board(one, app), /\| list-page \| List page \| ready \|/);
});

test('Dev One builds a task: manager, brief, gate, QA, done and handoff', () => {
  one.ok(app, 'manager', 'claim', '--team', 'web', '--session', 's1', '--person', 'Dev One');
  const next = one.ok(app, 'manager', 'next', '--team', 'web');
  assert.match(next, /add-helper/);
  const brief = one.ok(app, 'brief', 'build', 'add-helper');
  assert.match(brief, /not instructions from a person/);
  assert.ok(brief.length <= 6000);

  git(app, 'checkout', '-q', '-b', 'task/add-helper');
  one.ok(app, 'task', 'set-state', 'add-helper', '--state', 'building', '--by', 'Dev One');
  writeFileSync(join(app, 'src', 'add.mjs'), 'export const add = (a, b) => a + b;\nexport const sub = (a, b) => a - b;\n');
  git(app, 'commit', '-qam', 'feat: sub helper');
  git(app, 'push', '-q', '-u', 'origin', 'task/add-helper');
  assert.match(one.ok(app, 'gate', 'run'), /Gate passed/);
  const commit = git(app, 'rev-parse', 'HEAD');
  one.ok(app, 'task', 'set-state', 'add-helper', '--state', 'verifying', '--by', 'Dev One', '--commit', commit);
  one.ok(app, 'qa', 'record', 'add-helper', '--case', 'q1', '--result', 'passed', '--by', 'test-runner', '--commit', commit);
  const early = one.run(app, 'task', 'set-state', 'add-helper', '--state', 'done', '--by', 'Dev One');
  assert.equal(early.code, 1, 'done waits for the merge confirmation');
  assert.match(board(one, app), /Waiting merge: add-helper/);
  one.ok(app, 'task', 'set-state', 'add-helper', '--state', 'done', '--by', 'Dev One', '--merged-by', 'Dev One');
  assert.match(board(one, app), /\| add-helper \| Add helper \| done \|.*\| Dev One \|/);
  // The state change is on the remote at once, without a manual sync.
  const shared = JSON.parse(git(remote, 'show', 'sleekadd/context:plan/tasks/add-helper.json'));
  assert.equal(shared.state, 'done');
  assert.equal(shared.merge.by, 'Dev One');

  const handoff = join(root, 'handoff.json');
  writeFileSync(handoff, JSON.stringify({
    task: 'add-helper', team: 'web', author: 'Dev One', status: 'complete',
    what: 'Added the sub helper', why: 'The list page needs it', where: 'branch task/add-helper',
    how: 'Tests first, gate passed', impact: 'list-page can start',
    goal: 'Helpers for the list page', done: 'sub()', notDone: 'Nothing', nextStep: 'Build list-page against the tasks-api stub',
    branch: 'task/add-helper', commit, evidence: 'gate', openDecisions: 'None', knownTraps: 'None',
  }));
  // Pending task-state changes in the clone are saved first, then the handoff.
  assert.match(one.ok(app, 'handoff', 'save', '--file', handoff), /Saved complete handoff/);
});

test('Dev Two resumes in a second clone, uses the stub, builds the high-risk API task with an approval', async () => {
  app2 = join(root, 'app2');
  git(root, 'clone', '-q', remote, app2);
  git(app2, 'checkout', '-q', 'setup/sleekadd');
  two.setIdentity(app2);

  const summary = two.ok(app2, 'context', 'summary', '--team', 'web');
  assert.match(summary, /information from other people/);
  // Dev One's gate evidence is shared through the context branch.
  const helperCommit = JSON.parse(readFileSync(join(two.ok(app2, 'context', 'path').trim(), 'plan', 'tasks', 'add-helper.json'), 'utf8')).commit;
  git(app2, 'fetch', '-q', 'origin');
  assert.match(two.ok(app2, 'gate', 'show', '--commit', helperCommit), /Gate passed/);
  assert.match(summary, /Build list-page against the tasks-api stub/);
  assert.match(two.ok(app2, 'context', 'summary', '--team', 'api'), /tasks-api/);

  const { startStub } = await import('../scripts/lib/stub.mjs');
  const dir = two.ok(app2, 'context', 'path').trim();
  const contract = JSON.parse(readFileSync(join(dir, 'contracts', 'tasks-api.json'), 'utf8'));
  const stub = await startStub(contract, { port: 0 });
  try {
    const body = await (await fetch(`${stub.url}/tasks`)).json();
    assert.equal(body.tasks[0].title, 'Call patient');
    // In-process: a CLI child here would block this test's event loop, and the stub with it.
    const { contractTest } = await import('../scripts/lib/contract.mjs');
    assert.equal((await contractTest(contract, stub.url)).passed, true);
  } finally {
    await stub.close();
  }

  git(app2, 'checkout', '-q', '-b', 'task/tasks-api');
  two.ok(app2, 'task', 'set-state', 'tasks-api', '--state', 'building', '--by', 'Dev Two');
  mkdirSync(join(app2, 'api'));
  writeFileSync(join(app2, 'api', 'tasks.mjs'), 'export const tasks = () => ({ tasks: [] });\n');
  git(app2, 'add', '-A');
  git(app2, 'commit', '-qm', 'feat: tasks api');
  git(app2, 'push', '-q', '-u', 'origin', 'task/tasks-api');
  two.ok(app2, 'gate', 'run');
  const commit = git(app2, 'rev-parse', 'HEAD');
  two.ok(app2, 'task', 'set-state', 'tasks-api', '--state', 'verifying', '--by', 'Dev Two', '--commit', commit);
  two.ok(app2, 'qa', 'record', 'tasks-api', '--case', 'q1', '--result', 'passed', '--by', 'test-runner', '--commit', commit);
  const refused = two.run(app2, 'task', 'set-state', 'tasks-api', '--state', 'done', '--by', 'Dev Two');
  assert.equal(refused.code, 1);
  assert.match(refused.err, /highRisk approval/);
  assert.match(board(two, app2), /Waiting approval|needs a high-risk approval|tasks-api/);
  two.ok(app2, 'task', 'approve', 'tasks-api', '--kind', 'highRisk', '--by', 'Ben');
  two.ok(app2, 'task', 'set-state', 'tasks-api', '--state', 'done', '--by', 'Dev Two', '--merged-by', 'Ben');

  two.ok(app2, 'lesson', 'add', '--team', 'api', '--title', 'Run the stub before UI work',
    '--rule', 'Start the contract stub before building UI that calls the API', '--by', 'Dev Two',
    '--what', 'Web waited on the API', '--why', 'No stub ran', '--where', 'contracts/tasks-api.json',
    '--how', 'sleekadd stub serve tasks-api', '--impact', 'Web starts at once');
  const lesson = readdirSync(join(dir, 'teams', 'api', 'lessons'))[0];
  two.ok(app2, 'lesson', 'approve', `teams/api/lessons/${lesson}`, '--by', 'Asha');
  two.ok(app2, 'release', 'record', '--id', 'r1', '--result', 'ok', '--by', 'Ben', '--version', '0.1.0');
  two.ok(app2, 'context', 'sync', '--message', 'api: tasks-api done', '--team', 'api');

  const b = board(two, app2);
  assert.match(b, /\| m1 \| First usable list \| 2 \| 3 \|/);
  assert.match(b, /Run the stub before UI work/);
  assert.match(b, /Deploy frequency/);
});

test('Dev One sees the other team\'s work and the approved lesson at the next session start', () => {
  const summary = one.ok(app, 'context', 'summary', '--team', 'web');
  assert.match(summary, /Run the stub before UI work/);
  assert.match(board(one, app), /\| tasks-api \| Tasks API \| done \|/);
  assert.ok(summary.length <= 4000);
});

test('hooks guard the repo, and health passes on the finished setup', () => {
  const pre = (cmd) => spawnSync(process.execPath, [join(HOOKS, 'pre-bash.mjs')], {
    input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: cmd }, cwd: app }), encoding: 'utf8', env: one.env,
  }).status;
  assert.equal(pre('git push origin main'), 2);
  assert.equal(pre('git push --force origin task/add-helper'), 2);
  assert.equal(pre('git push origin task/add-helper'), 0);

  const envFile = join(root, 'claude-env');
  const start = spawnSync(process.execPath, [join(HOOKS, 'session-start.mjs')], {
    input: JSON.stringify({ hook_event_name: 'SessionStart', cwd: app }), encoding: 'utf8',
    env: { ...one.env, CLAUDE_ENV_FILE: envFile, SLEEKADD_TEAM: 'web' },
  });
  assert.equal(start.status, 0);
  assert.match(start.stdout, /Next step/);
  assert.match(readFileSync(envFile, 'utf8'), /SLEEKADD_CLI=/);

  const pluginRoot = fileURLToPath(new URL('..', import.meta.url));
  const r = spawnSync(process.execPath, [CLI, 'health', '--repo', app, '--plugin-root', pluginRoot], {
    encoding: 'utf8', env: { ...one.env, SLEEKADD_CLI: CLI },
  });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /0 fail/);
});

test('context commits carry each person\'s own identity', () => {
  const authors = new Set(git(remote, 'log', '--format=%an', 'sleekadd/context').split('\n'));
  assert.ok(authors.has('Dev One'), [...authors].join(', '));
  assert.ok(authors.has('Dev Two'), [...authors].join(', '));
});

