// Health check (spec section 20). It reports pass, warn or fail for each check and changes nothing.
// Each failure names the command that fixes it.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { AGENTS, CONFIG_PATH, loadConfig } from './config.mjs';
import { contextRemoteUrl } from './context.mjs';
import { git } from './git.mjs';
import { measureStartFiles, planDeclutter } from './declutter.mjs';
import { GUIDE_PATH } from './guide.mjs';

export const MIN_NODE = 20;
export const HOOK_EVENTS = Object.freeze(['SessionStart', 'PreToolUse', 'Stop']);
const LS_REMOTE_TIMEOUT_MS = 10000;

const item = (check, status, detail, fix = null) => ({ check, status, detail, fix });

function nodeCheck(version) {
  const major = Number(String(version).split('.')[0]);
  return major >= MIN_NODE
    ? item('node', 'pass', `Node.js ${version}`)
    : item('node', 'fail', `Node.js ${version} is too old`, `Install Node.js ${MIN_NODE} or later`);
}

function gitCheck(repoRoot) {
  try {
    const v = git(['--version'], { cwd: repoRoot }).stdout.trim();
    return item('git', 'pass', v);
  } catch {
    return item('git', 'fail', 'git is not installed or not on PATH', 'Install git');
  }
}

function readRawConfig(repoRoot) {
  try {
    return JSON.parse(readFileSync(join(repoRoot, CONFIG_PATH), 'utf8'));
  } catch {
    return null;
  }
}

function configCheck(repoRoot) {
  if (!existsSync(join(repoRoot, CONFIG_PATH))) {
    return { config: null, result: item('config', 'fail', `${CONFIG_PATH} is missing`, 'Run /sleekadd:setup') };
  }
  try {
    const config = loadConfig(repoRoot);
    return { config, result: item('config', 'pass', `${CONFIG_PATH} is valid`) };
  } catch (e) {
    const detail = (e.problems || [e.message]).join('; ');
    return { config: null, result: item('config', 'fail', detail, `Fix ${CONFIG_PATH}, then run \`sleekadd config check\` (or run /sleekadd:setup again)`) };
  }
}

function agentsCheck(repoRoot) {
  const raw = readRawConfig(repoRoot);
  const models = raw && typeof raw.models === 'object' && raw.models !== null && !Array.isArray(raw.models) ? raw.models : {};
  const unknown = Object.keys(models).filter((a) => !AGENTS.includes(a)).sort();
  if (unknown.length) {
    return item('agents', 'fail', `The models table names unknown agents: ${unknown.join(', ')}`,
      `Remove them from models in ${CONFIG_PATH} (known agents: ${AGENTS.join(', ')})`);
  }
  const missing = AGENTS.filter((a) => !existsSync(join(repoRoot, '.claude', 'agents', `${a}.md`)));
  if (missing.length) {
    return item('agents', 'warn', `No agent file for: ${missing.join(', ')}`, 'Run /sleekadd:setup or `sleekadd scaffold write`');
  }
  const count = readdirSync(join(repoRoot, '.claude', 'agents'), { withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith('.md')).length;
  return item('agents', 'pass', `${count} agent files exist in .claude/agents/`);
}

function hooksCheck(pluginRoot) {
  const file = pluginRoot ? join(pluginRoot, 'hooks', 'hooks.json') : null;
  if (!file || !existsSync(file)) {
    return item('hooks', 'warn', 'The plugin hooks file was not found', 'Install the plugin again: /plugin install sleekadd');
  }
  let data;
  try {
    data = JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) {
    return item('hooks', 'fail', `hooks/hooks.json is not valid JSON: ${e.message}`, 'Install the plugin again: /plugin install sleekadd');
  }
  const hooks = data && typeof data.hooks === 'object' && data.hooks !== null ? data.hooks : data || {};
  const missing = HOOK_EVENTS.filter((ev) => !Array.isArray(hooks[ev]) || hooks[ev].length === 0);
  if (missing.length) {
    return item('hooks', 'fail', `hooks/hooks.json has no hook for: ${missing.join(', ')}`, 'Install the plugin again: /plugin install sleekadd');
  }
  return item('hooks', 'pass', `Hooks for ${HOOK_EVENTS.join(', ')}`);
}

function settingsCheck(repoRoot) {
  const file = join(repoRoot, '.claude', 'settings.json');
  const fix = 'Run /sleekadd:setup or `sleekadd scaffold write`';
  if (!existsSync(file)) return item('settings', 'fail', '.claude/settings.json is missing', fix);
  let data;
  try {
    data = JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) {
    return item('settings', 'fail', `.claude/settings.json is not valid JSON: ${e.message}`, fix);
  }
  const enabled = data && typeof data.enabledPlugins === 'object' && data.enabledPlugins !== null ? data.enabledPlugins : {};
  const key = Object.keys(enabled).find((k) => (k === 'sleekadd' || k.startsWith('sleekadd@')) && enabled[k] === true);
  return key
    ? item('settings', 'pass', `.claude/settings.json enables ${key}`)
    : item('settings', 'fail', '.claude/settings.json does not enable the sleekadd plugin', fix);
}

function contextBranchCheck(repoRoot, config, timeoutMs) {
  if (!config) return item('context-branch', 'warn', 'Not checked: the config is not valid', 'Fix the config first');
  let url;
  try {
    url = contextRemoteUrl(config, repoRoot);
  } catch (e) {
    const exists = git(['remote'], { cwd: repoRoot, allowFail: true }).stdout.split('\n').includes(config.context.remote);
    return item('context-branch', 'fail', e.message,
      `git remote ${exists ? 'set-url' : 'add'} ${config.context.remote} <url>`);
  }
  const branch = config.context.branch;
  let out;
  try {
    out = execFileSync('git', ['ls-remote', '--heads', '--', url, `refs/heads/${branch}`], {
      cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: timeoutMs,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    });
  } catch {
    return item('context-branch', 'warn', `Could not reach remote "${config.context.remote}" to look for ${branch}`,
      'Check the network and your access, then run `sleekadd health` again');
  }
  return out.trim()
    ? item('context-branch', 'pass', `${branch} exists on remote "${config.context.remote}"`)
    : item('context-branch', 'fail', `${branch} does not exist on remote "${config.context.remote}"`, 'sleekadd context init');
}

function identityCheck(repoRoot) {
  const get = (key) => {
    const r = git(['config', '--get', key], { cwd: repoRoot, allowFail: true });
    return r.code === 0 ? r.stdout.trim() : '';
  };
  const name = get('user.name') || process.env.GIT_AUTHOR_NAME || '';
  const email = get('user.email') || process.env.GIT_AUTHOR_EMAIL || '';
  const missing = [!name && 'user.name', !email && 'user.email'].filter(Boolean);
  if (!missing.length) return item('git-identity', 'pass', 'git user.name and user.email are set');
  const fix = missing.map((k) => (k === 'user.name' ? 'git config user.name "Your Name"' : 'git config user.email "you@example.com"')).join(' and ');
  return item('git-identity', 'fail', `git ${missing.join(' and ')} not set`, fix);
}

function fileCheck(repoRoot, check, rel, status, fix) {
  return existsSync(join(repoRoot, rel)) ? item(check, 'pass', `${rel} exists`) : item(check, status, `${rel} is missing`, fix);
}

function budgetCheck(repoRoot) {
  const over = measureStartFiles(repoRoot).filter((f) => f.over && (f.kind === 'claude' || f.kind === 'rules'));
  if (!over.length) return item('start-budget', 'pass', 'CLAUDE.md and .sleekadd/rules.md are within budget');
  return item('start-budget', 'warn', over.map((f) => `${f.path} has ${f.chars} of ${f.budget} characters`).join('; '),
    'Run /sleekadd:declutter (`sleekadd declutter`)');
}

function contextBudgetCheck(repoRoot, contextDir, config) {
  const over = planDeclutter(repoRoot, contextDir, config).summaryOver;
  if (!over.length) return item('context-budget', 'pass', 'Every team status.md is within budget');
  return item('context-budget', 'warn', over.map((f) => `${f.path} has ${f.chars} of ${f.budget} characters`).join('; '),
    'Run /sleekadd:declutter (`sleekadd declutter`)');
}

function cliPathCheck(cliPath) {
  const fix = 'Restart Claude Code in this project so the sleekADD session-start hook sets SLEEKADD_CLI';
  if (!cliPath) return item('cli-path', 'warn', 'SLEEKADD_CLI is not set, so project agents cannot run sleekADD commands', fix);
  if (!existsSync(cliPath)) return item('cli-path', 'warn', `SLEEKADD_CLI points to a missing file: ${cliPath}`, fix);
  return item('cli-path', 'pass', `SLEEKADD_CLI is ${cliPath}`);
}

/** Run one check. A check that throws is a failure with its message, so the other checks still run. */
function safe(check, fn) {
  try {
    return fn();
  } catch (e) {
    return item(check, 'fail', e && e.message ? e.message : String(e), 'Run `sleekadd health` again; if it still fails, report it');
  }
}

/** Run every check. Returns [{ check, status, detail, fix }]. Changes nothing. */
export function health(repoRoot, {
  contextDir, pluginRoot, nodeVersion = process.versions.node, timeoutMs = LS_REMOTE_TIMEOUT_MS, cliPath = process.env.SLEEKADD_CLI,
} = {}) {
  const setup = 'Run /sleekadd:setup or `sleekadd scaffold write`';
  let config = null;
  return [
    safe('node', () => nodeCheck(nodeVersion)),
    safe('git', () => gitCheck(repoRoot)),
    safe('config', () => {
      const r = configCheck(repoRoot);
      config = r.config;
      return r.result;
    }),
    safe('agents', () => agentsCheck(repoRoot)),
    safe('hooks', () => hooksCheck(pluginRoot)),
    safe('settings', () => settingsCheck(repoRoot)),
    safe('context-branch', () => contextBranchCheck(repoRoot, config, timeoutMs)),
    safe('git-identity', () => identityCheck(repoRoot)),
    safe('rules', () => fileCheck(repoRoot, 'rules', '.sleekadd/rules.md', 'fail', setup)),
    safe('run', () => fileCheck(repoRoot, 'run', '.sleekadd/run.md', 'fail', setup)),
    safe('guide', () => fileCheck(repoRoot, 'guide', GUIDE_PATH, 'warn', '`sleekadd guide build --write`')),
    safe('start-budget', () => budgetCheck(repoRoot)),
    safe('cli-path', () => cliPathCheck(cliPath)),
    ...(contextDir && existsSync(contextDir) ? [safe('context-budget', () => contextBudgetCheck(repoRoot, contextDir, config))] : []),
  ];
}

/** Short lines for a person, with the fix under each warning and failure. */
export function formatHealth(list) {
  const lines = [];
  for (const c of list) {
    lines.push(`${c.status.toUpperCase()} ${c.check}: ${c.detail}`);
    if (c.status !== 'pass' && c.fix) lines.push(`  Fix: ${c.fix}`);
  }
  const n = (s) => list.filter((c) => c.status === s).length;
  lines.push(`Health: ${n('pass')} pass, ${n('warn')} warn, ${n('fail')} fail.`);
  return lines.join('\n');
}
