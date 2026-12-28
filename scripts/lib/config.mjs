import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { ConfigError } from './errors.mjs';

export const CONFIG_PATH = '.sleekadd/config.json';

export const AGENTS = Object.freeze([
  'manager', 'planner', 'architect', 'designer', 'developer',
  'reviewer-correctness', 'reviewer-security', 'reviewer-maintainability',
  'final-judge', 'test-runner', 'release', 'deployer',
]);

export const READ_ONLY_AGENTS = Object.freeze([
  'reviewer-correctness', 'reviewer-security', 'reviewer-maintainability', 'final-judge', 'test-runner',
]);

export const MODEL_ALIASES = Object.freeze(['opus', 'sonnet', 'haiku', 'fable', 'inherit']);
export const EFFORTS = Object.freeze(['low', 'medium', 'high', 'max']);

export const DEFAULT_MODELS = Object.freeze({
  manager: { model: 'opus', effort: 'high' },
  planner: { model: 'opus', effort: 'high' },
  architect: { model: 'opus', effort: 'high' },
  designer: { model: 'sonnet', effort: 'medium' },
  developer: { model: 'sonnet', effort: 'medium' },
  'reviewer-correctness': { model: 'opus', effort: 'medium' },
  'reviewer-security': { model: 'opus', effort: 'medium' },
  'reviewer-maintainability': { model: 'opus', effort: 'medium' },
  'final-judge': { model: 'opus', effort: 'max' },
  'test-runner': { model: 'haiku', effort: 'low' },
  release: { model: 'sonnet', effort: 'medium' },
  deployer: { model: 'sonnet', effort: 'medium' },
});

export const DEFAULT_BUDGET = Object.freeze({
  summaryChars: 4000,
  briefChars: 6000,
  reportChars: 1500,
  statusChars: 3000,
  keepHandoffs: 5,
});

const COMMAND_KEYS = ['test', 'lint', 'typecheck', 'build', 'format', 'run'];
const SAFE_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
export const ARCHITECTURES = Object.freeze(['monolith', 'microservices']);

/** A branch name that is safe to pass to git as an argument. */
export function isSafeBranch(name) {
  if (typeof name !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(name)) return false;
  if (name.includes('..') || name.includes('//') || name.startsWith('refs/') || name.endsWith('/')
    || name.endsWith('.lock') || name.endsWith('.')) return false;
  return !['main', 'master', 'HEAD'].includes(name);
}

function isObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/** Make a full config from partial answers. Values given win over defaults. */
export function defaultConfig(answers = {}) {
  const models = {};
  for (const agent of AGENTS) models[agent] = { ...DEFAULT_MODELS[agent] };
  if (isObject(answers.models)) {
    for (const [agent, value] of Object.entries(answers.models)) {
      models[agent] = { ...(models[agent] || {}), ...(isObject(value) ? value : {}) };
    }
  }
  return {
    version: answers.version ?? 1,
    project: { name: '', description: '', ...(answers.project || {}) },
    teams: answers.teams ?? [],
    commands: { ...(answers.commands || {}) },
    riskAreas: answers.riskAreas ?? [],
    approvers: { design: '', highRisk: '', release: '', ...(answers.approvers || {}) },
    models,
    budget: { ...DEFAULT_BUDGET, ...(answers.budget || {}) },
    context: { remote: 'origin', branch: 'sleekadd/context', ...(answers.context || {}) },
    release: { gitops: false, pipeline: '', secretStore: '', ...(answers.release || {}) },
    communication: { medium: '', connections: [], ...(answers.communication || {}) },
    knowledge: { share: false, ...(answers.knowledge || {}) },
    manager: { maxParallel: 3, maxFixRounds: 3, heartbeatMinutes: 30, ...(answers.manager || {}) },
    // Optional: what setup chose, so a later scaffold can restore the same files. Kept only when given.
    ...(answers.architecture !== undefined ? { architecture: answers.architecture } : {}),
    ...(answers.practices !== undefined ? { practices: answers.practices } : {}),
    ...(answers.packs !== undefined ? { packs: answers.packs } : {}),
  };
}

/** Check a full config. Throws ConfigError with every problem found. Returns the config. */
export function validateConfig(cfg) {
  const p = [];
  if (cfg.version !== 1) p.push(`version must be 1 (found ${JSON.stringify(cfg.version)})`);
  if (!isObject(cfg.project) || typeof cfg.project.name !== 'string' || !cfg.project.name.trim()) {
    p.push('project.name is required');
  }
  if (!Array.isArray(cfg.teams) || cfg.teams.length === 0) {
    p.push('teams must list at least one team');
  } else {
    const seen = new Set();
    for (const t of cfg.teams) {
      if (!isObject(t) || typeof t.id !== 'string' || !SAFE_ID.test(t.id)) {
        p.push(`team id ${JSON.stringify(t && t.id)} must be lower case letters, digits and dashes`);
        continue;
      }
      if (seen.has(t.id)) p.push(`duplicate team id "${t.id}"`);
      seen.add(t.id);
      if (typeof t.name !== 'string' || !t.name.trim()) p.push(`team "${t.id}" needs a name`);
      if (t.paths !== undefined && (!Array.isArray(t.paths) || t.paths.some((x) => typeof x !== 'string'))) {
        p.push(`team "${t.id}" paths must be a list of strings`);
      }
    }
  }
  if (!isObject(cfg.commands)) {
    p.push('commands must be an object');
  } else {
    if (typeof cfg.commands.test !== 'string' || !cfg.commands.test.trim()) {
      p.push('commands.test is required: the command that runs your tests');
    }
    for (const [k, v] of Object.entries(cfg.commands)) {
      if (!COMMAND_KEYS.includes(k)) p.push(`unknown command "${k}" (use ${COMMAND_KEYS.join(', ')})`);
      else if (v !== undefined && typeof v !== 'string') p.push(`commands.${k} must be a string`);
    }
  }
  if (!Array.isArray(cfg.riskAreas)) p.push('riskAreas must be a list');
  else {
    const good = (a) => (typeof a === 'string' && a.trim() !== '')
      || (isObject(a) && typeof a.name === 'string' && a.name.trim() !== ''
        && Array.isArray(a.paths) && a.paths.length > 0 && a.paths.every((x) => typeof x === 'string' && x.trim() !== ''));
    cfg.riskAreas.forEach((a, i) => {
      if (!good(a)) p.push(`riskAreas[${i}] must be { "name": "<area>", "paths": ["<path>", ...] }`);
    });
  }
  if (!isObject(cfg.models)) {
    p.push('models must be an object');
  } else {
    for (const [agent, m] of Object.entries(cfg.models)) {
      if (!AGENTS.includes(agent)) { p.push(`unknown agent "${agent}" in models`); continue; }
      if (!isObject(m) || !MODEL_ALIASES.includes(m.model)) {
        p.push(`models.${agent}: model "${m && m.model}" is not one of ${MODEL_ALIASES.join(', ')}`);
      }
      if (isObject(m) && !EFFORTS.includes(m.effort)) {
        p.push(`models.${agent}: effort "${m.effort}" is not one of ${EFFORTS.join(', ')}`);
      }
    }
  }
  for (const [k, v] of Object.entries(cfg.budget || {})) {
    if (!Number.isInteger(v) || v <= 0) p.push(`budget.${k} must be a positive whole number`);
  }
  if (!isObject(cfg.context) || !isSafeBranch(cfg.context.branch)) {
    p.push('context.branch must be a plain branch name (not main or master, no leading "-", no "..", no "refs/")');
  }
  if (!isObject(cfg.context) || typeof cfg.context.remote !== 'string' || !/^[A-Za-z0-9_][A-Za-z0-9._-]*$/.test(cfg.context.remote)) {
    p.push('context.remote must be a git remote name');
  }
  if (typeof cfg.knowledge?.share !== 'boolean') p.push('knowledge.share must be true or false');
  for (const k of ['maxParallel', 'maxFixRounds', 'heartbeatMinutes']) {
    if (!Number.isInteger(cfg.manager?.[k]) || cfg.manager[k] <= 0) p.push(`manager.${k} must be a positive whole number`);
  }
  for (const k of ['practices', 'packs']) {
    if (cfg[k] !== undefined && (!Array.isArray(cfg[k]) || cfg[k].some((x) => typeof x !== 'string' || !SAFE_ID.test(x)))) {
      p.push(`${k} must be a list of ids (lower case letters, digits and dashes)`);
    }
  }
  if (cfg.architecture !== undefined && !['', ...ARCHITECTURES].includes(cfg.architecture)) {
    p.push(`architecture must be one of ${ARCHITECTURES.join(', ')}, or empty`);
  }
  if (p.length) throw new ConfigError(p);
  return cfg;
}

/** Read, fill and check `.sleekadd/config.json` in repoRoot. */
export function loadConfig(repoRoot) {
  const file = join(repoRoot, CONFIG_PATH);
  if (!existsSync(file)) {
    throw new ConfigError(`No ${CONFIG_PATH} in ${repoRoot}. Run /sleekadd:setup first.`);
  }
  let raw;
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) {
    throw new ConfigError(`${CONFIG_PATH} is not valid JSON: ${e.message}`);
  }
  if (!isObject(raw)) throw new ConfigError(`${CONFIG_PATH} must hold a JSON object`);
  return validateConfig(defaultConfig(raw));
}
