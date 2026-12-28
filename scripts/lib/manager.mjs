// Manager mode (spec section 18). One manager session per team, held by a heartbeat in manager/<team>.json.
// A report or a file never completes a task: reconcile only compares the saved state with real branches.
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { SleekError } from './errors.mjs';
import { isSafeBranch } from './config.mjs';
import { git, remoteUrl } from './git.mjs';
import { COMMIT } from './qa.mjs';
import { isSafeId, isReady, normPath, filled, toIso, listFiles, RISKS } from './plan.mjs';

export const DEFAULT_HEARTBEAT_MINUTES = 30;
export const DEFAULT_LIMIT = 3;
const ENTRY_KEYS = ['task', 'branch', 'base', 'baseCommit', 'startedAt'];
// A running task in these states does not take a developer slot (it waits for checks or a person).
const FREE_STATES = new Set(['verifying', 'blocked', 'done']);
// Tasks in these states hold their files, whoever runs them.
const BUSY_STATES = new Set(['building', 'verifying']);

function refuse(msg, code = 'MANAGER_REFUSED') {
  throw new SleekError(msg, { code });
}

function checkTeam(team) {
  if (!isSafeId(team)) refuse(`team ${JSON.stringify(team)} must be lower case letters, digits and dashes`);
}

function fileOf(contextDir, team) {
  checkTeam(team);
  return join(contextDir, 'manager', `${team}.json`);
}

/** A base branch name: like a task branch, but main and master are allowed. */
function isSafeBase(name) {
  return isSafeBranch(name) || name === 'main' || name === 'master';
}

/** The saved manager state of a team, or null when there is none. */
export function loadManager(contextDir, team) {
  const file = fileOf(contextDir, team);
  if (!existsSync(file)) return null;
  let s;
  try {
    s = JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) {
    refuse(`manager/${team}.json is not valid JSON: ${e.message}`);
  }
  if (typeof s !== 'object' || s === null || Array.isArray(s)) refuse(`manager/${team}.json must hold one JSON object`);
  return { ...s, running: Array.isArray(s.running) ? s.running : [] };
}

function save(contextDir, state) {
  const file = fileOf(contextDir, state.team);
  mkdirSync(join(contextDir, 'manager'), { recursive: true });
  const out = {
    team: state.team, session: state.session ?? null, person: state.person ?? null,
    startedAt: state.startedAt ?? null, heartbeatAt: state.heartbeatAt ?? null,
    running: state.running.map((r) => Object.fromEntries(ENTRY_KEYS.map((k) => [k, r[k] ?? null]))),
  };
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify(out, null, 2) + '\n');
  renameSync(tmp, file);
  return out;
}

/** Minutes since the heartbeat. NaN when it cannot be read. */
function ageMinutes(heartbeatAt, now) {
  const t = Date.parse(heartbeatAt);
  return Number.isNaN(t) ? NaN : (new Date(toIso(now)).getTime() - t) / 60000;
}

/**
 * Become the manager of a team. Refused while another session has a heartbeat younger than heartbeatMinutes,
 * unless takeover is true because a person confirmed it. A heartbeat that cannot be read counts as fresh.
 * Running tasks stay in the file: the new manager checks them with reconcile before it restarts any.
 * Returns { state, previous, takeover }.
 */
export function claimManager(contextDir, team, { session, person, now, takeover = false, heartbeatMinutes = DEFAULT_HEARTBEAT_MINUTES } = {}) {
  checkTeam(team);
  if (!filled(session)) refuse('a claim needs the session name (--session)');
  if (!filled(person)) refuse('a claim needs the name of the person who talks to this manager (--person)');
  const at = toIso(now);
  const previous = loadManager(contextDir, team);
  const holder = previous && filled(previous.session) ? previous.session : null;
  const other = holder !== null && holder !== session.trim();
  let tookOver = false;
  if (other) {
    const age = ageMinutes(previous.heartbeatAt, at);
    const fresh = !(age >= heartbeatMinutes);
    if (fresh && !takeover) {
      const ago = Number.isNaN(age) ? 'at an unknown time' : `${Math.max(0, Math.floor(age))} minutes ago`;
      refuse(`Session ${holder} (${previous.person || 'unknown person'}) holds the ${team} manager; `
        + `its last heartbeat was ${ago}. A second manager is refused for ${heartbeatMinutes} minutes. `
        + 'If a person confirms that the other session has stopped, claim again with --takeover.', 'MANAGER_ACTIVE');
    }
    tookOver = fresh;
  }
  const same = holder === session.trim();
  const state = save(contextDir, {
    team, session: session.trim(), person: person.trim(),
    startedAt: same ? previous.startedAt : at, heartbeatAt: at,
    running: previous ? previous.running : [],
  });
  return { state, previous, takeover: tookOver };
}

function holderState(contextDir, team, session) {
  const s = loadManager(contextDir, team);
  if (!s || !filled(s.session)) refuse(`No manager holds team ${team}. Claim it first (sleekadd manager claim).`);
  if (s.session !== String(session ?? '').trim()) refuse(`Session ${s.session} holds the ${team} manager, not ${session}`);
  return s;
}

/** Move the heartbeat. Only the session that holds the team may do it. */
export function heartbeat(contextDir, team, session, now) {
  const s = holderState(contextDir, team, session);
  return save(contextDir, { ...s, heartbeatAt: toIso(now) });
}

/** Free the team. Running tasks stay, so the next manager can check them. */
export function releaseManager(contextDir, team, session) {
  const s = holderState(contextDir, team, session);
  return save(contextDir, { ...s, session: null, person: null, heartbeatAt: null });
}

function checkEntry({ task, branch, base, baseCommit }) {
  const p = [];
  if (!isSafeId(task)) p.push(`task id ${JSON.stringify(task)} must be lower case letters, digits and dashes`);
  if (!isSafeBranch(branch)) p.push(`branch ${JSON.stringify(branch)} must be a plain task branch name (not main or master)`);
  if (typeof base !== 'string' || !isSafeBase(base)) p.push(`base ${JSON.stringify(base)} must be a plain branch name`);
  if (typeof baseCommit !== 'string' || !COMMIT.test(baseCommit)) p.push(`baseCommit ${JSON.stringify(baseCommit)} must be a git commit hash`);
  if (p.length) refuse(`Cannot record the running task:\n- ${p.join('\n- ')}`);
}

/** Record a task that a developer sub-session now builds. */
export function recordRunning(contextDir, team, session, entry = {}, now) {
  const s = holderState(contextDir, team, session);
  checkEntry(entry);
  const { task, branch, base, baseCommit } = entry;
  if (s.running.some((r) => r.task === task)) refuse(`task ${task} is already running`);
  return save(contextDir, { ...s, running: [...s.running, { task, branch, base, baseCommit: baseCommit.toLowerCase(), startedAt: toIso(now) }] });
}

/** Remove a task from the running list. This does not change the task state. */
export function finishRunning(contextDir, team, session, task) {
  const s = holderState(contextDir, team, session);
  if (!s.running.some((r) => r.task === task)) refuse(`task ${task} is not running`);
  return save(contextDir, { ...s, running: s.running.filter((r) => r.task !== task) });
}

/**
 * Keep the running list in step with a task state change (task set-state building). No holder check: the person
 * or agent that moves the task may not be the manager session. Returns null when the team has no manager file.
 * A task that runs already keeps its start time; its branch and base are updated.
 */
export function trackRunning(contextDir, team, entry = {}, now) {
  checkEntry(entry);
  const s = loadManager(contextDir, team);
  if (!s) return null;
  const { task, branch, base, baseCommit } = entry;
  const old = s.running.find((r) => r.task === task);
  const row = { task, branch, base, baseCommit: baseCommit.toLowerCase(), startedAt: old ? old.startedAt : toIso(now) };
  const running = old ? s.running.map((r) => (r.task === task ? row : r)) : [...s.running, row];
  return save(contextDir, { ...s, running });
}

/** Remove a task from the running list after done or blocked. Null when the team has no manager file. */
export function untrackRunning(contextDir, team, task) {
  const s = loadManager(contextDir, team);
  if (!s) return null;
  if (!s.running.some((r) => r.task === task)) return s;
  return save(contextDir, { ...s, running: s.running.filter((r) => r.task !== task) });
}

/** The running entries of every team that has a manager file. */
export function allRunning(contextDir) {
  return listFiles(join(contextDir, 'manager'), '.json')
    .map((f) => f.slice(0, -5)).filter(isSafeId)
    .flatMap((team) => loadManager(contextDir, team).running);
}

/**
 * Planned tasks that can move to ready now (dependencies done, contracts agreed, nothing missing),
 * and the planned tasks that cannot, with what they miss. Returns { promote: [ids], notReady: [{ id, reason }] }.
 */
export function promotable(plan, config, { team } = {}) {
  const tasks = (Array.isArray(plan.tasks) ? plan.tasks : []).filter((t) => t && typeof t === 'object')
    .filter((t) => t.state === 'planned' && (!team || t.team === team))
    .sort((a, b) => String(a.id).localeCompare(String(b.id)));
  const promote = [];
  const notReady = [];
  for (const t of tasks) {
    const r = isReady(t, plan, config);
    if (r.ready) promote.push(t.id);
    else notReady.push({ id: t.id, reason: `planned, not ready: ${r.missing.join('; ')}` });
  }
  return { promote, notReady };
}

/** True when two path lists share a path or a folder, compared by whole path segments. */
export function pathsOverlap(a, b) {
  const x = a.map(normPath);
  const y = b.map(normPath);
  return x.some((p) => y.some((q) => p.startsWith(q) || q.startsWith(p)));
}

/** The task's files. No files means the whole repository, because overlap cannot be ruled out. */
function filesOf(task) {
  const f = Array.isArray(task.files) ? task.files.filter((x) => typeof x === 'string') : [];
  return f.length ? f : ['.'];
}

const runningId = (r) => (typeof r === 'string' ? r : r && r.task);

/**
 * Choose the next tasks to start. Returns { tasks: [ids], skipped: [{ id, reason }] }.
 * Only tasks in state ready are considered. A chosen task passes isReady (dependencies done, contracts agreed),
 * does not overlap the files of busy or already chosen tasks, and fits within the limit.
 * Order: milestone order, then risk high first, then id.
 */
export function nextTasks(plan, running = [], limit, config, { team } = {}) {
  const max = limit ?? config?.manager?.maxParallel ?? DEFAULT_LIMIT;
  const tasks = (Array.isArray(plan.tasks) ? plan.tasks : []).filter((t) => t && typeof t === 'object');
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const runIds = new Set((Array.isArray(running) ? running : []).map(runningId).filter(Boolean));

  // Busy: the running tasks of this manager that are not done, and every task in the plan that is being built.
  const busy = [];
  let used = 0;
  for (const id of runIds) {
    const t = byId.get(id);
    if (!t || !FREE_STATES.has(t.state)) used++;
    if (t && t.state !== 'done') busy.push({ id, files: filesOf(t), kind: 'running' });
  }
  for (const t of tasks) {
    if (runIds.has(t.id)) continue;
    const held = BUSY_STATES.has(t.state) || (t.state === 'blocked' && t.blocked && BUSY_STATES.has(t.blocked.from));
    if (held) busy.push({ id: t.id, files: filesOf(t), kind: 'running' });
  }

  const ms = (Array.isArray(plan.milestones) ? plan.milestones : []).filter((m) => m && typeof m === 'object')
    .map((m, i) => ({ id: m.id, key: Number.isFinite(m.order) ? m.order : Infinity, i }))
    .sort((a, b) => a.key - b.key || a.i - b.i);
  const order = new Map(ms.map((m, i) => [m.id, i]));
  const rank = (t) => (order.has(t.milestone) ? order.get(t.milestone) : Infinity);
  const risk = (t) => { const i = RISKS.indexOf(t.risk); return i === -1 ? -1 : i; };
  const candidates = tasks
    .filter((t) => t.state === 'ready' && (!team || t.team === team))
    .sort((a, b) => rank(a) - rank(b) || risk(b) - risk(a) || String(a.id).localeCompare(String(b.id)));

  const chosen = [];
  const skipped = [];
  for (const t of candidates) {
    if (runIds.has(t.id)) { skipped.push({ id: t.id, reason: 'already running' }); continue; }
    const r = isReady(t, plan, config);
    if (!r.ready) { skipped.push({ id: t.id, reason: r.missing.join('; ') }); continue; }
    const files = filesOf(t);
    const clash = busy.find((b) => pathsOverlap(files, b.files));
    if (clash) {
      skipped.push({ id: t.id, reason: `files overlap with ${clash.kind} task ${clash.id}` });
      continue;
    }
    if (used + chosen.length >= max) {
      skipped.push({ id: t.id, reason: `limit reached: ${used} running, limit ${max}` });
      continue;
    }
    chosen.push(t.id);
    busy.push({ id: t.id, files, kind: 'chosen' });
  }
  return { tasks: chosen, skipped };
}

function refCommit(cwd, args) {
  const r = git(args, { cwd, allowFail: true });
  return r.code === 0 ? r.stdout.trim() : '';
}

/**
 * Compare the running tasks with real branches. The remote (origin) is checked first, then local branches.
 * Returns { missingBranch: [task ids], advanced: [{ task, commit, where }], unchanged: [task ids] }.
 * It changes nothing: a branch with new commits still needs the report check, the gate and the reviews.
 */
export function reconcile(state, repoRoot, { remote = 'origin' } = {}) {
  const out = { missingBranch: [], advanced: [], unchanged: [] };
  const hasRemote = Boolean(remoteUrl(repoRoot, remote));
  for (const r of Array.isArray(state?.running) ? state.running : []) {
    if (!isSafeBranch(r.branch)) { out.missingBranch.push(r.task); continue; }
    let commit = '';
    let where = '';
    if (hasRemote) {
      const line = refCommit(repoRoot, ['ls-remote', '--heads', '--', remote, `refs/heads/${r.branch}`]);
      commit = line.split(/\s+/)[0] || '';
      if (commit) where = 'remote';
    }
    if (!commit) {
      commit = refCommit(repoRoot, ['rev-parse', '--verify', '--quiet', `refs/heads/${r.branch}^{commit}`]);
      if (commit) where = 'local';
    }
    if (!commit) out.missingBranch.push(r.task);
    else if (typeof r.baseCommit === 'string' && commit.toLowerCase().startsWith(r.baseCommit.toLowerCase())) out.unchanged.push(r.task);
    else out.advanced.push({ task: r.task, commit, where });
  }
  return out;
}
