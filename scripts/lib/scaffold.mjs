// Scaffold (spec sections 5, 6, 7): plan every file that setup writes, then write only new files and named ones.
// Templates are plain text with {{a.b}} placeholders and simple {{#if a.b}} ... {{/if}} blocks (no nesting).
// Rendering never runs code. File text and answers are data.
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, posix, relative, resolve, sep, isAbsolute } from 'node:path';
import { AGENTS, ARCHITECTURES, CONFIG_PATH, defaultConfig, validateConfig } from './config.mjs';
import { SleekError } from './errors.mjs';
import { parseFrontMatter } from './frontmatter.mjs';
import { detect } from './detect.mjs';
import { buildGuide, GUIDE_PATH } from './guide.mjs';
import { pickPractices, practicesById, renderRules } from './practices.mjs';
import { packsFor, resolvePack } from './compliance.mjs';

export const CLAUDE_START = '<!-- sleekadd:start -->';
export const CLAUDE_END = '<!-- sleekadd:end -->';
export { ARCHITECTURES };
const TEMPLATES = new URL('../../templates/', import.meta.url);
const IF_BLOCK = /\{\{#if ([A-Za-z0-9_.-]+)\}\}\r?\n?([\s\S]*?)\{\{\/if\}\}\r?\n?/g;
const VALUE = /\{\{([A-Za-z0-9_.-]+)\}\}/g;
const COMPLIANCE_MODEL_FROM = 'reviewer-security';

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const oneLine = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const orNot = (s, fallback = 'not set') => oneLine(s) || fallback;
const template = (rel) => readFileSync(new URL(rel, TEMPLATES), 'utf8');

function lookup(vars, key) {
  let v = vars;
  for (const part of key.split('.')) {
    if (!isObject(v) || !Object.prototype.hasOwnProperty.call(v, part)) return undefined;
    v = v[part];
  }
  return v;
}

/** Fill a template. A missing or non-text value is an error, so no `{{` is left behind. */
export function render(text, vars) {
  const missing = new Set();
  const withBlocks = String(text).replace(IF_BLOCK, (_, key, body) => (lookup(vars, key) ? body : ''));
  const out = withBlocks.replace(VALUE, (m, key) => {
    const v = lookup(vars, key);
    if (v === undefined || v === null || typeof v === 'object' || typeof v === 'function') {
      missing.add(key);
      return m;
    }
    return String(v);
  });
  if (missing.size) throw new SleekError(`Template values missing or not text: ${[...missing].join(', ')}`);
  return out;
}

/** Config keys that an answers file may hold. `.sleekadd/config.json` itself is a valid answers file. */
export const CONFIG_ANSWER_KEYS = Object.freeze(['version', 'project', 'teams', 'commands', 'riskAreas', 'approvers', 'models',
  'budget', 'context', 'release', 'communication', 'knowledge', 'manager']);
/** Keys that only steer the scaffold. architecture, practices and packs are also stored in the config. */
export const OPTION_ANSWER_KEYS = Object.freeze(['architecture', 'domain', 'regions', 'dataKinds', 'audits', 'public', 'practices', 'packs']);
export const ANSWER_KEYS = Object.freeze([...CONFIG_ANSWER_KEYS, ...OPTION_ANSWER_KEYS]);

/** Split an answers object into the config and the scaffold options. Detected commands fill missing ones. */
export function scaffoldInputs(answers, repoRoot, detected = detect(repoRoot)) {
  if (!isObject(answers)) throw new SleekError('The answers must be a JSON object');
  const unknown = Object.keys(answers).filter((k) => !ANSWER_KEYS.includes(k));
  if (unknown.length) {
    throw new SleekError(`Unknown answer keys: ${unknown.join(', ')}. Allowed keys: ${ANSWER_KEYS.join(', ')}.`);
  }
  const { domain, regions, dataKinds, audits, public: isPublic, practices, packs, ...rest } = answers;
  const architecture = answers.architecture === '' ? undefined : answers.architecture;
  delete rest.architecture;
  if (architecture !== undefined && !ARCHITECTURES.includes(architecture)) {
    throw new SleekError(`architecture must be one of ${ARCHITECTURES.join(', ')}`);
  }
  for (const [k, v] of Object.entries({ practices, packs })) {
    if (v !== undefined && (!Array.isArray(v) || v.some((x) => typeof x !== 'string'))) throw new SleekError(`${k} must be a list of ids`);
  }
  const commands = { ...(detected?.commands || {}), ...(isObject(rest.commands) ? rest.commands : {}) };
  const config = defaultConfig({ ...rest, commands });
  return {
    config,
    options: { detected, architecture, domain, regions, dataKinds, audits, public: isPublic === true, practices, packs },
  };
}

function isoDate(d) {
  return new Date(d).toISOString().slice(0, 10);
}

const list = (xs) => (Array.isArray(xs) ? xs : xs ? [xs] : []).map(oneLine).filter(Boolean);

function installCommand(config) {
  const first = oneLine(config.commands.run || config.commands.test).split(' ')[0];
  const known = { npm: 'npm install', pnpm: 'pnpm install', yarn: 'yarn install', bun: 'bun install', uv: 'uv sync', poetry: 'poetry install', go: 'go mod download' };
  return known[first] || null;
}

const code = (s, fallback) => (oneLine(s) ? `\`${oneLine(s)}\`` : fallback);

/** Values shared by the project templates. */
function projectVars(config, o) {
  const platforms = new Set(o.detected?.platforms || []);
  if ((o.detected?.frameworks || []).some((f) => ['react-native', 'expo', 'flutter'].includes(f))) platforms.add('ios').add('android');
  const shown = ['web', 'backend', 'android', 'ios'];
  const teams = config.teams.map((t) => {
    const extra = [t.lead && `lead: ${oneLine(t.lead)}`, Array.isArray(t.paths) && t.paths.length && `paths: ${list(t.paths).join(', ')}`].filter(Boolean);
    return `- ${oneLine(t.name)} (\`${t.id}\`)${extra.length ? `, ${extra.join(', ')}` : ''}`;
  });
  const connections = list(config.communication.connections);
  return {
    project: { name: oneLine(config.project.name), description: orNot(config.project.description, 'Not written yet.') },
    approvers: { design: orNot(config.approvers.design), highRisk: orNot(config.approvers.highRisk), release: orNot(config.approvers.release) },
    release: { gitops: config.release.gitops ? 'yes' : 'no', pipeline: orNot(config.release.pipeline), secretStore: orNot(config.release.secretStore) },
    communication: { medium: orNot(config.communication.medium) },
    context: { branch: oneLine(config.context.branch) },
    knowledge: { share: config.knowledge.share === true, label: config.knowledge.share ? 'yes' : 'no' },
    answers: {
      domain: orNot(o.domain, 'not given'),
      regions: list(o.regions).join(', ') || 'not given',
      dataKinds: list(o.dataKinds).join(', ') || 'not given',
      architecture: o.architecture || 'not decided yet',
    },
    lists: {
      teams: teams.join('\n') || '- No teams yet.',
      practices: o.practices.map((p) => p.name).join(', ') || 'none',
      packs: o.packs.length
        ? o.packs.map((p) => `- ${p.name} (\`${p.id}\`): ${p.about}. Agent: \`compliance-${p.id}\`.`).join('\n')
        : '- None chosen.',
      connections: connections.length ? connections.map((c) => `- [ ] ${c}`).join('\n') : '- [ ] Nothing listed yet. Add the tools that your team uses.',
      platforms: [...platforms].sort().join(', ') || 'none detected',
    },
    run: {
      install: code(installCommand(config), 'not set. See the project README and write the command here.'),
      start: code(config.commands.run, 'not set. Add `commands.run` to `.sleekadd/config.json`.'),
      test: code(config.commands.test, 'not set'),
    },
    platform: { ...Object.fromEntries(shown.map((p) => [p, platforms.has(p)])), none: !shown.some((p) => platforms.has(p)) },
    today: isoDate(o.now),
    publicWarning: o.public
      ? '\n> Warning: this repository is public, so its context branch is public too. Never write secrets, personal data or private notes there.\n'
      : '',
  };
}

const finish = (text) => `${text.replace(/\n{3,}/g, '\n\n').trimEnd()}\n`;

/** One agent file. `pack` is set for a compliance agent. */
function renderAgent(name, config, pack) {
  const m = config.models[pack ? COMPLIANCE_MODEL_FROM : name];
  const vars = {
    project: { name: oneLine(config.project.name) },
    model: m.model,
    effort: m.effort,
    knowledge: { share: config.knowledge.share === true },
    pack: pack ? { id: pack.id, name: pack.name, about: pack.about, checklist: pack.checklist } : {},
  };
  return finish(render(template(`agents/${pack ? 'compliance' : name}.md`), vars));
}

function resolvePractices(ids, detected, config, architecture) {
  if (ids !== undefined) return practicesById(ids);
  return pickPractices(detected, { ...config, architecture });
}

/** Pack objects with their checklists. Named ids may be built-in packs or team packs in .sleekadd/compliance/. */
function resolvePacks(ids, o, repoRoot) {
  const chosen = ids === undefined ? packsFor(o) : [...new Set(ids)];
  return chosen.map((id) => resolvePack(id, repoRoot));
}

/** Remove HTML comment marks, so a value cannot open or close the CLAUDE.md marker block. */
function stripMarkers(value) {
  if (typeof value === 'string') {
    let out = value;
    for (let prev = null; prev !== out;) {
      prev = out;
      out = out.replace(/<!--|-->/g, '');
    }
    return out;
  }
  if (isObject(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, stripMarkers(v)]));
  return value;
}

function readOrNull(file) {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

/** `.claude/settings.json`: our keys merged into the existing file, which keeps all its other keys. */
function settingsContent(current) {
  const ours = JSON.parse(template('project/settings.json'));
  if (current === null) return { content: `${JSON.stringify(ours, null, 2)}\n` };
  let data;
  try {
    data = JSON.parse(current);
  } catch {
    data = null;
  }
  if (!isObject(data)) return { content: `${JSON.stringify(ours, null, 2)}\n`, note: 'The existing file is not a JSON object; overwrite replaces it' };
  const merged = { ...data };
  merged.enabledPlugins = { ...(isObject(data.enabledPlugins) ? data.enabledPlugins : {}), ...ours.enabledPlugins };
  const markets = isObject(data.extraKnownMarketplaces) ? data.extraKnownMarketplaces : {};
  merged.extraKnownMarketplaces = { ...markets, sleekadd: markets.sleekadd ?? ours.extraKnownMarketplaces.sleekadd };
  const content = `${JSON.stringify(merged, null, 2)}\n`;
  // Same data in another layout counts as the same file.
  return { content: JSON.stringify(merged) === JSON.stringify(data) ? current : content };
}

/** CLAUDE.md: the sleekADD block between markers. Text outside the markers is never changed. */
function claudeContent(current, block) {
  const wrapped = `${CLAUDE_START}\n${block.trimEnd()}\n${CLAUDE_END}\n`;
  if (current === null) return wrapped;
  const start = current.indexOf(CLAUDE_START);
  if (start === -1) return `${current.trimEnd()}${current.trim() ? '\n\n' : ''}${wrapped}`;
  const end = current.indexOf(CLAUDE_END, start);
  if (end === -1) throw new SleekError(`CLAUDE.md has ${CLAUDE_START} but no ${CLAUDE_END} after it. Fix the file by hand, then plan again.`);
  let after = current.slice(end + CLAUDE_END.length);
  if (after.startsWith('\r\n')) after = after.slice(2);
  else if (after.startsWith('\n')) after = after.slice(1);
  return `${current.slice(0, start)}${wrapped}${after}`;
}

/**
 * Every file that setup writes: [{ path, content, exists, same, note? }].
 * options: { detected, practices (ids), packs (ids), public, architecture, domain, regions, dataKinds, audits, now }.
 */
export function planScaffold(config, repoRoot, options = {}) {
  validateConfig(config);
  if (/[\r\n]/.test(String(config.project.name))) throw new SleekError('The project name must be one line (no new line)');
  const detected = options.detected || detect(repoRoot);
  const o = {
    ...options,
    detected,
    now: options.now || new Date(),
    practices: resolvePractices(options.practices, detected, config, options.architecture),
    packs: resolvePacks(options.packs, options, repoRoot),
  };
  const vars = projectVars(config, o);
  const read = (rel) => readOrNull(join(repoRoot, rel));
  const files = [];
  const add = (path, content, note) => files.push({ path, content, ...(note ? { note } : {}) });

  // The config keeps what was chosen, so `scaffold write --answers .sleekadd/config.json` restores the same files.
  const stored = {
    ...config,
    architecture: options.architecture || '',
    practices: o.practices.map((p) => p.id),
    packs: o.packs.map((p) => p.id),
  };
  validateConfig(stored);
  add(CONFIG_PATH, `${JSON.stringify(stored, null, 2)}\n`);
  add('.sleekadd/rules.md', renderRules(o.practices, config));
  add('.sleekadd/run.md', finish(render(template('project/run.md'), vars)));
  add('.sleekadd/setup.md', finish(render(template('project/setup.md'), vars)));

  const agents = [];
  const addAgent = (name, content) => {
    add(`.claude/agents/${name}.md`, content);
    const { data, body } = parseFrontMatter(content);
    agents.push({ name, model: data.model, effort: /\bEffort: ([a-z]+)\b/.exec(body)[1], description: data.description, file: true });
  };
  for (const a of AGENTS) addAgent(a, renderAgent(a, config));
  for (const pack of o.packs) addAgent(`compliance-${pack.id}`, renderAgent(null, config, pack));
  add(GUIDE_PATH, buildGuide(repoRoot, config, { agents }));

  const settings = settingsContent(read('.claude/settings.json'));
  add('.claude/settings.json', settings.content, settings.note);
  add('.github/pull_request_template.md', finish(render(template('project/pull_request_template.md'), vars)));
  add('docs/okf/index.md', finish(render(template('okf/index.md'), vars)));
  add('docs/okf/architecture.md', finish(render(template('okf/architecture.md'), vars)));
  // The architect reads the decision template from the project: CLAUDE_PLUGIN_ROOT is not set inside project agents.
  add('.sleekadd/templates/decision.md', template('okf/decision.md'));
  add('CLAUDE.md', claudeContent(read('CLAUDE.md'), render(template('project/CLAUDE.md'), stripMarkers(vars))));

  return files.map((f) => {
    const current = read(f.path);
    return { ...f, exists: current !== null || existsSync(join(repoRoot, f.path)), same: current === f.content };
  });
}

/** The absolute path of a scaffold file. Throws when the path could write outside the repository. */
function checkTarget(repoRoot, path) {
  const refuse = (why) => new SleekError(`Refused to write ${JSON.stringify(path)}: ${why}`);
  if (typeof path !== 'string' || !path || path.includes('\0') || path.includes('\\')) throw refuse('not a plain relative path');
  if (isAbsolute(path) || /^[A-Za-z]:/.test(path)) throw refuse('outside the repository (absolute path)');
  const parts = path.split('/');
  if (parts.includes('..') || posix.normalize(path) !== path || parts.includes('.')) throw refuse('outside the repository');
  if (parts[0] === '.git') throw refuse('inside .git');
  const root = realpathSync(repoRoot);
  const abs = resolve(root, path);
  let probe = abs;
  while (!existsSync(probe) && probe !== root) probe = dirname(probe);
  let real;
  try {
    real = realpathSync(probe);
  } catch {
    throw refuse('cannot check the folder');
  }
  const rel = relative(root, real);
  if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) throw refuse('outside the repository (through a link)');
  if (isLink(abs)) throw refuse('the file is a link');
  return abs;
}

function isLink(file) {
  try {
    return lstatSync(file).isSymbolicLink();
  } catch {
    return false;
  }
}

/**
 * Write a plan. New files are written. An existing file is written only when its path is in `overwrite`.
 * `only` limits the write to the named paths. Returns { written, skipped }.
 */
export function writeScaffold(plan, repoRoot, { only, overwrite = [] } = {}) {
  if (!Array.isArray(plan)) throw new SleekError('The plan must be a list');
  const paths = new Set(plan.map((e) => e && e.path));
  for (const [flag, names] of Object.entries({ only: only || [], overwrite })) {
    const unknown = names.filter((n) => !paths.has(n));
    if (unknown.length) throw new SleekError(`--${flag} names files that are not in the plan: ${unknown.join(', ')}`);
  }
  const chosen = only ? plan.filter((e) => only.includes(e.path)) : plan;
  const targets = chosen.map((e) => ({ e, abs: checkTarget(repoRoot, e.path) }));
  const written = [];
  const skipped = [];
  for (const { e, abs } of targets) {
    const current = readOrNull(abs);
    const exists = current !== null || existsSync(abs);
    if (current === e.content || (exists && !overwrite.includes(e.path))) {
      skipped.push(e.path);
      continue;
    }
    mkdirSync(dirname(abs), { recursive: true });
    checkTarget(repoRoot, e.path);
    writeFileSync(abs, e.content);
    written.push(e.path);
  }
  return { written, skipped };
}
