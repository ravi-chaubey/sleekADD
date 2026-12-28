// The plan: goal -> milestone -> task -> QA cases (spec section 16).
// Functions here never change their input. They return new objects.
import { readFileSync, readdirSync, existsSync, mkdirSync, writeFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { SleekError } from './errors.mjs';
import { isSafeBranch } from './config.mjs';

export const SAFE_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
export const STATES = Object.freeze(['planned', 'ready', 'building', 'verifying', 'blocked', 'done']);
export const RISKS = Object.freeze(['low', 'medium', 'high']);
export const APPROVAL_KINDS = Object.freeze(['design', 'highRisk', 'release', 'compliance']);

const LIST_KEYS = ['dependsOn', 'files', 'doneCriteria', 'qa', 'approvals', 'history'];
const TASK_KEYS = ['id', 'title', 'milestone', 'team', 'owner', 'result', 'risk', 'dependsOn', 'files',
  'doneCriteria', 'qa', 'state', 'blocked', 'approvals', 'complianceFindings', 'complianceCommit', 'branch', 'commit', 'pr',
  'merge', 'history'];
const QA_KEYS = ['id', 'criterion', 'steps', 'expected', 'type', 'result', 'evidence', 'ranBy', 'commit'];

export function isSafeId(id) {
  return typeof id === 'string' && SAFE_ID.test(id);
}

/** A non-empty string. */
export function filled(s) {
  return typeof s === 'string' && s.trim() !== '';
}

/** `now` (Date, ISO text or undefined for the current time) as ISO text. */
export function toIso(now) {
  const d = now === undefined ? new Date() : new Date(now);
  if (Number.isNaN(d.getTime())) throw new SleekError(`bad time ${JSON.stringify(now)}`);
  return d.toISOString();
}

function readJson(dir, rel) {
  try {
    return JSON.parse(readFileSync(join(dir, rel), 'utf8'));
  } catch (e) {
    throw new SleekError(`${rel} is not valid JSON: ${e.message}`);
  }
}

/** Sorted `.json` (or other) file names in a folder; [] when the folder is missing. */
export function listFiles(dir, ext) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith(ext))
    .map((e) => e.name)
    .sort();
}

const isObject = (x) => typeof x === 'object' && x !== null && !Array.isArray(x);
const list = (x) => (Array.isArray(x) ? x : []);

/**
 * The state of a contract, made from its acceptance data. A stored "agreed" is never trusted.
 * Agreed only when it names at least one consumer team and each one accepted the current version.
 */
export function contractState(contract) {
  if (!isObject(contract)) return 'proposed';
  const { version, consumers, acceptedBy } = contract;
  if (version === undefined || version === null || !Array.isArray(consumers) || consumers.length === 0) return 'proposed';
  // contracts/<name>.json keeps acceptedBy as a map { team: { by, at, version } } (see contract.mjs).
  const accepted = isObject(acceptedBy)
    ? Object.entries(acceptedBy).filter(([, a]) => isObject(a)).map(([team, a]) => ({ ...a, team }))
    : list(acceptedBy).filter(isObject);
  const all = consumers.every((team) => accepted.some((a) => a.team === team && a.version === version));
  return all ? 'agreed' : 'proposed';
}

/** Read the plan from a context folder. */
export function loadPlan(contextDir) {
  const goalFile = join(contextDir, 'plan', 'goal.md');
  let goal = '';
  if (existsSync(goalFile)) {
    const first = readFileSync(goalFile, 'utf8').split(/\r?\n/).find((l) => l.trim()) || '';
    goal = first.replace(/^#+\s*/, '').trim();
  }
  const milestones = listFiles(join(contextDir, 'plan', 'milestones'), '.json')
    .map((f) => readJson(contextDir, `plan/milestones/${f}`))
    .sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity) || String(a.id).localeCompare(String(b.id)));
  const tasks = listFiles(join(contextDir, 'plan', 'tasks'), '.json').map((f) => {
    const t = readJson(contextDir, `plan/tasks/${f}`);
    if (!isObject(t)) throw new SleekError(`plan/tasks/${f} must hold one JSON object`);
    return t;
  });
  const contracts = {};
  for (const f of listFiles(join(contextDir, 'contracts'), '.json')) {
    const c = readJson(contextDir, `contracts/${f}`);
    if (!isObject(c)) throw new SleekError(`contracts/${f} must hold one JSON object`);
    contracts[typeof c.name === 'string' ? c.name : f.slice(0, -5)] = { ...c, state: contractState(c) };
  }
  return { goal, milestones, tasks, contracts };
}

function deps(task) {
  return isObject(task) ? list(task.dependsOn) : [];
}

/** Problems with the shape of one task: list fields that are not lists, an unknown state. */
export function taskShapeProblems(t) {
  if (!isObject(t)) return [`task ${JSON.stringify(t)} must be an object`];
  const p = [];
  for (const k of LIST_KEYS) {
    if (t[k] !== undefined && !Array.isArray(t[k])) p.push(`task ${t.id}: ${k} must be a list`);
  }
  if (!STATES.includes(t.state)) p.push(`task ${t.id}: unknown state ${JSON.stringify(t.state) ?? 'undefined'} (use ${STATES.join(', ')})`);
  for (const k of ['doneCriteria', 'qa']) {
    if (list(t[k]).some((x) => !isObject(x))) p.push(`task ${t.id}: each ${k} entry must be an object`);
  }
  return p;
}

/** Check the whole plan. Returns a list of problems; [] means the plan is valid. */
export function checkPlan(plan) {
  const problems = [];
  const all = list(plan.tasks);
  const contracts = plan.contracts || {};
  for (const t of all) if (!isObject(t)) problems.push(...taskShapeProblems(t));
  const tasks = all.filter(isObject);
  const ids = new Set();
  for (const t of tasks) {
    if (!isSafeId(t.id)) {
      problems.push(`task id ${JSON.stringify(t.id)} must be lower case letters, digits and dashes (max 40)`);
      continue;
    }
    if (ids.has(t.id)) problems.push(`duplicate task id "${t.id}"`);
    ids.add(t.id);
  }
  const mids = new Set();
  for (const m of plan.milestones || []) {
    if (!isSafeId(m.id)) problems.push(`milestone id ${JSON.stringify(m.id)} must be lower case letters, digits and dashes`);
    else if (mids.has(m.id)) problems.push(`duplicate milestone id "${m.id}"`);
    mids.add(m.id);
  }
  for (const t of tasks) {
    problems.push(...taskShapeProblems(t));
    for (const d of deps(t)) {
      if (typeof d === 'string' && d.startsWith('contract:')) {
        const name = d.slice('contract:'.length);
        if (!Object.hasOwn(contracts, name)) problems.push(`task ${t.id}: unknown contract "${name}"`);
      } else if (!ids.has(d)) problems.push(`task ${t.id}: unknown dependency ${JSON.stringify(d)}`);
    }
    if (filled(t.milestone) && mids.size && !mids.has(t.milestone)) {
      problems.push(`task ${t.id}: unknown milestone "${t.milestone}"`);
    }
    const criteria = new Set(list(t.doneCriteria).filter(isObject).map((c) => c.id));
    const caseIds = new Set();
    for (const q of list(t.qa).filter(isObject)) {
      if (caseIds.has(q.id)) problems.push(`task ${t.id}: duplicate QA case id "${q.id}"`);
      caseIds.add(q.id);
      if (!criteria.has(q.criterion)) problems.push(`task ${t.id}: QA case ${q.id} checks unknown done criterion "${q.criterion}"`);
    }
  }
  problems.push(...findLoops(tasks));
  return problems;
}

function findLoops(tasks) {
  const byId = new Map();
  for (const t of tasks) if (isSafeId(t.id) && !byId.has(t.id)) byId.set(t.id, t);
  const color = new Map(); // undefined = new, 1 = on stack, 2 = finished
  const loops = [];
  const stack = [];
  const visit = (id) => {
    color.set(id, 1);
    stack.push(id);
    for (const d of [...deps(byId.get(id))].sort()) {
      if (!byId.has(d)) continue;
      if (color.get(d) === 1) loops.push(`dependency loop: ${[...stack.slice(stack.indexOf(d)), d].join(' -> ')}`);
      else if (!color.get(d)) visit(d);
    }
    stack.pop();
    color.set(id, 2);
  };
  for (const id of [...byId.keys()].sort()) if (!color.get(id)) visit(id);
  return loops;
}

/** Is a task ready to build? Returns { ready, missing } where each entry names one gap. */
export function isReady(task, plan = { tasks: [], contracts: {} }, config) {
  const missing = [];
  if (!filled(task.result)) missing.push('result is missing: one clear result that fits one pull request');
  if (!filled(task.owner)) missing.push('owner is missing');
  if (!filled(task.team)) missing.push('team is missing');
  else if (config && Array.isArray(config.teams) && !config.teams.some((t) => t.id === task.team)) {
    missing.push(`team "${task.team}" is not in config`);
  }
  if (!RISKS.includes(task.risk)) missing.push(`risk must be ${RISKS.join(', ')}`);
  if (!Array.isArray(task.dependsOn)) missing.push('dependsOn is missing: list the tasks it depends on, or [] for none');
  const criteria = Array.isArray(task.doneCriteria) ? task.doneCriteria : [];
  if (criteria.length === 0) missing.push('done criteria are missing: add at least one done criterion');
  const qa = Array.isArray(task.qa) ? task.qa : [];
  for (const c of criteria) {
    if (!qa.some((q) => q.criterion === c.id)) missing.push(`done criterion ${c.id} has no QA case`);
  }
  const tasks = new Map(list(plan.tasks).filter(isObject).map((t) => [t.id, t]));
  for (const d of deps(task)) {
    if (typeof d === 'string' && d.startsWith('contract:')) {
      const name = d.slice('contract:'.length);
      const contracts = plan.contracts || {};
      const c = Object.hasOwn(contracts, name) ? contracts[name] : null;
      const state = c ? contractState(c) : null;
      if (!c) missing.push(`contract ${name} is unknown`);
      else if (state !== 'agreed') missing.push(`contract ${name} is not agreed (state ${state}): each consumer team must accept version ${c.version}`);
    } else {
      const t = tasks.get(d);
      if (!t) missing.push(`dependency ${d} is unknown`);
      else if (t.state !== 'done') missing.push(`dependency ${d} is not done (state ${t.state})`);
    }
  }
  return { ready: missing.length === 0, missing };
}

/**
 * A path in one form: forward slashes, no leading "/" or "./", one trailing "/".
 * The repo root (".", "./", "/" or "") becomes "", which holds every path.
 */
export function normPath(p) {
  let s = String(p ?? '').trim().replace(/\\/g, '/').replace(/\/{2,}/g, '/');
  s = s.replace(/^(\.?\/)+/, '');
  const out = [];
  for (const seg of s.split('/')) {
    if (seg === '.' ) continue;
    if (seg === '..') { if (out.length && out[out.length - 1] !== '') out.pop(); continue; }
    out.push(seg);
  }
  s = out.join('/');
  if (s === '' || s === '/') return '';
  return s.endsWith('/') ? s : `${s}/`;
}

/** High risk: risk "high", or a task file inside (or holding) a config risk area path. */
export function isHighRisk(task, config) {
  if (task.risk === 'high') return true;
  const areas = [];
  for (const a of list(config && config.riskAreas)) {
    if (typeof a === 'string') areas.push(a);
    else if (a && Array.isArray(a.paths)) areas.push(...a.paths);
  }
  const raw = typeof task.files === 'string' ? [task.files] : list(task.files);
  const files = raw.map(normPath);
  return areas.map(normPath).some((a) => files.some((f) => f.startsWith(a) || a.startsWith(f)));
}

export function hasApproval(task, kind) {
  return list(task.approvals).some((a) => isObject(a) && a.kind === kind && filled(a.by));
}

/** The number of open high-severity compliance findings that the last review recorded (0 when none). */
export function openComplianceFindings(task) {
  const n = isObject(task) ? task.complianceFindings : 0;
  return Number.isInteger(n) && n > 0 ? n : 0;
}

/**
 * A compliance approval that covers the current review: made for the task's current commit, for at least the
 * number of open high findings. An approval for an earlier commit or for fewer findings covers nothing now.
 */
export function hasComplianceApproval(task) {
  if (!isObject(task) || !filled(task.commit)) return false;
  const open = openComplianceFindings(task);
  return list(task.approvals).some((a) => isObject(a) && a.kind === 'compliance' && filled(a.by)
    && a.commit === task.commit && Number.isInteger(a.findings) && a.findings >= open);
}

const NEXT = {
  planned: ['ready'],
  ready: ['building'],
  building: ['verifying'],
  verifying: ['building', 'done'],
  done: ['building'], // reopen: needs a reason
};

function refuse(msg) {
  throw new SleekError(msg, { code: 'STATE_REFUSED' });
}

function doneProblems(task, { config, evidenceFor }) {
  const p = [];
  const qa = list(task.qa);
  if (!filled(task.commit)) p.push('the task has no commit');
  if (qa.length === 0) p.push('the task has no QA case');
  for (const q of qa) {
    if (q.result !== 'passed') p.push(`QA case ${q.id} is ${q.result || 'not run'}`);
    else if (q.commit !== task.commit) p.push(`QA case ${q.id} passed for commit ${q.commit}, not the current commit ${task.commit}`);
  }
  if (evidenceFor && filled(task.commit) && qa.some((q) => q.type === 'automated')) {
    const ev = evidenceFor(task.commit);
    if (!ev || ev.passed !== true || ev.commit !== task.commit || ev.clean === false) {
      p.push(`gate evidence for commit ${task.commit} is missing or did not pass`);
    }
  }
  if (isHighRisk(task, config) && !hasApproval(task, 'highRisk')) {
    p.push('a high-risk task needs a highRisk approval (sleekadd task approve --kind highRisk)');
  }
  if (openComplianceFindings(task) > 0 && !hasComplianceApproval(task)) {
    p.push(`${openComplianceFindings(task)} high compliance finding(s) are open at commit ${task.commit || 'none'}: `
      + 'a named person decides and records a compliance approval for this commit (sleekadd task approve --kind compliance)');
  }
  return p;
}

/** A task in verifying that meets every done rule: it waits only for a person to confirm the merge. */
export function isVerified(task, { config } = {}) {
  return isObject(task) && task.state === 'verifying' && taskShapeProblems(task).length === 0
    && doneProblems(task, { config }).length === 0;
}

/**
 * A lower compliance count needs a re-review: a new commit since the count was set, or a compliance approval for
 * the current commit. Otherwise a finding could be cleared by typing a smaller number.
 */
function checkComplianceDrop(task, complianceHigh) {
  const open = openComplianceFindings(task);
  if (complianceHigh === undefined || complianceHigh >= open) return;
  const newCommit = filled(task.commit) && filled(task.complianceCommit) && task.commit !== task.complianceCommit;
  const signed = list(task.approvals).some((a) => isObject(a) && a.kind === 'compliance' && filled(a.by)
    && filled(task.commit) && a.commit === task.commit);
  if (!newCommit && !signed) {
    refuse(`task ${task.id} has ${open} open high compliance finding(s) at commit ${task.commit || 'none'}. `
      + `The count can go down to ${complianceHigh} only after a re-review of a new commit (--commit <hash>), `
      + 'or after a named person records a compliance approval for this commit (sleekadd task approve --kind compliance).');
  }
}

/** Move a task to a new state. Refuses changes that are not allowed. Returns a new task. */
export function setTaskState(task, state, {
  by, reason, unblockBy, now, config, evidenceFor, plan, complianceHigh, mergedBy,
} = {}) {
  if (!STATES.includes(state)) refuse(`unknown state "${state}" (use ${STATES.join(', ')})`);
  if (complianceHigh !== undefined) {
    if (state !== 'verifying') refuse('the number of high compliance findings is recorded only with --state verifying');
    if (!Number.isInteger(complianceHigh) || complianceHigh < 0) refuse('the number of high compliance findings must be a whole number, 0 or more');
  }
  const shape = taskShapeProblems(task);
  if (shape.length) refuse(`task ${task && task.id} is not valid:\n- ${shape.join('\n- ')}`);
  if (!filled(by)) refuse('a state change needs the name of the person or agent who makes it (--by)');
  checkComplianceDrop(task, complianceHigh);
  const from = task.state;
  const at = toIso(now);
  const next = structuredClone(task);
  const entry = { state, at, by: by.trim() };
  if (state === 'blocked') {
    if (from === 'blocked' || from === 'done' || !STATES.includes(from)) refuse(`${from} -> blocked is not allowed: a ${from} task cannot be blocked`);
    if (!filled(reason)) refuse('blocked needs a reason (--reason)');
    if (!filled(unblockBy)) refuse('blocked needs the person who can unblock it (--unblock-by)');
    next.blocked = { reason: reason.trim(), unblockBy: unblockBy.trim(), by: entry.by, at, from };
    entry.reason = reason.trim();
  } else if (from === 'blocked') {
    const prev = task.blocked && task.blocked.from;
    if (state !== prev) refuse(`blocked -> ${state} is not allowed: a blocked task goes back to its previous state ${prev}`);
    next.blocked = null;
  } else if (from === 'verifying' && state === 'verifying') {
    // The review recorded its compliance findings: the state stays, the count changes.
    if (complianceHigh === undefined) refuse('verifying -> verifying is allowed only to record --compliance-high <n>');
    entry.reason = `high compliance findings: ${complianceHigh}`;
  } else {
    if (!Object.hasOwn(NEXT, from) || !NEXT[from].includes(state)) refuse(`${from} -> ${state} is not allowed`);
    if (from === 'done') {
      if (!filled(reason)) refuse('done -> building reopens the task: it needs a reason (--reason)');
      entry.reason = reason.trim();
    }
    if (state === 'ready') {
      const r = isReady(task, plan || { tasks: [task], contracts: {} }, config);
      if (!r.ready) refuse(`task ${task.id} is not ready:\n- ${r.missing.join('\n- ')}`);
    }
    if (state === 'done') {
      const p = doneProblems(task, { config, evidenceFor });
      if (!filled(mergedBy)) {
        p.push('nobody confirmed the merge: give --merged-by <name>, the person who confirmed that the pull request '
          + 'is merged, or that the work is merged into the integration branch');
      }
      if (p.length) refuse(`task ${task.id} cannot be done:\n- ${p.join('\n- ')}`);
      next.merge = { by: mergedBy.trim(), at };
    }
    if (from === 'done') next.merge = null;
  }
  next.state = state;
  if (complianceHigh !== undefined) {
    next.complianceFindings = complianceHigh;
    next.complianceCommit = filled(task.commit) ? task.commit : null;
  }
  next.history = [...list(task.history), entry];
  return next;
}

const COMMIT_HASH = /^[0-9a-f]{7,64}$/i;

/** A pull request link: an https URL with a host and no spaces or quotes. */
export function isPrUrl(url) {
  if (typeof url !== 'string' || /[\s"'<>`]/.test(url)) return false;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && Boolean(u.hostname);
  } catch {
    return false;
  }
}

/** Record the task branch, commit and pull request. Each one is checked; a value left out stays. Returns a new task. */
export function setTaskRefs(task, { branch, commit, pr } = {}) {
  const next = structuredClone(task);
  if (branch !== undefined) {
    if (!isSafeBranch(branch)) refuse(`branch ${JSON.stringify(branch)} must be a plain task branch name (not main or master)`);
    next.branch = branch;
  }
  if (commit !== undefined) {
    if (typeof commit !== 'string' || !COMMIT_HASH.test(commit)) refuse(`commit ${JSON.stringify(commit)} must be a git commit hash`);
    next.commit = commit.toLowerCase();
  }
  if (pr !== undefined) {
    if (!isPrUrl(pr)) refuse(`pull request ${JSON.stringify(pr)} must be an https URL`);
    next.pr = pr;
  }
  return next;
}

/** Record an approval with a person's name. Returns a new task. */
export function approve(task, kind, by, now) {
  if (!APPROVAL_KINDS.includes(kind)) throw new SleekError(`unknown approval kind "${kind}" (use ${APPROVAL_KINDS.join(', ')})`);
  if (!filled(by)) throw new SleekError('an approval needs the name of the person who approves (--by)');
  const next = structuredClone(task);
  const entry = { kind, by: by.trim(), at: toIso(now) };
  if (kind === 'compliance') {
    // It covers this commit and this number of findings only. A later review needs a new decision.
    entry.commit = filled(task.commit) ? task.commit : null;
    entry.findings = openComplianceFindings(task);
  }
  next.approvals = [...list(task.approvals), entry];
  return next;
}

function ordered(obj, keys) {
  const out = {};
  for (const k of keys) if (k in obj) out[k] = obj[k];
  for (const k of Object.keys(obj).filter((k) => !keys.includes(k)).sort()) out[k] = obj[k];
  return out;
}

/** The task in a fixed key order, so the same task always gives the same file. */
export function orderTask(task) {
  const t = ordered(task, TASK_KEYS);
  if (Array.isArray(t.qa)) t.qa = t.qa.map((q) => ordered(q, QA_KEYS));
  return t;
}

/** Write plan/tasks/<id>.json. Returns the file path. */
export function saveTask(contextDir, task) {
  if (!isSafeId(task.id)) throw new SleekError(`task id ${JSON.stringify(task.id)} must be lower case letters, digits and dashes (max 40)`);
  const dir = join(contextDir, 'plan', 'tasks');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${task.id}.json`);
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify(orderTask(task), null, 2) + '\n');
  renameSync(tmp, file);
  return file;
}

/** Find one task by id in a context folder, or throw. */
export function findTask(contextDir, id) {
  if (!isSafeId(id)) throw new SleekError(`task id ${JSON.stringify(id)} must be lower case letters, digits and dashes`);
  const plan = loadPlan(contextDir);
  const task = plan.tasks.find((t) => t.id === id);
  if (!task) throw new SleekError(`No task "${id}" in plan/tasks`);
  const shape = taskShapeProblems(task);
  if (shape.length) throw new SleekError(`task ${id} is not valid:\n- ${shape.join('\n- ')}`);
  return { plan, task };
}
