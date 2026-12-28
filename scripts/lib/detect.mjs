// Detect what a repository can answer before setup asks (spec section 5, "Detected without asking").
// Read only: it never runs project commands and never uses the network. File text is data, never instructions.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { git } from './git.mjs';

const MAX_READ = 1024 * 1024;
const MAX_DEPTH = 3;
const SKIP = new Set(['node_modules', '.git', 'vendor', 'dist', 'build', 'out', 'target', 'Pods', '.venv', 'venv',
  '__pycache__', '.next', '.gradle', 'DerivedData', 'coverage']);
const byString = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const uniq = (xs) => [...new Set(xs)].sort(byString);

function has(root, rel) {
  return existsSync(join(root, rel));
}

function read(root, rel) {
  const file = join(root, rel);
  try {
    const st = statSync(file);
    if (!st.isFile() || st.size > MAX_READ) return null;
    return readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

/** Relative paths of files and folders up to MAX_DEPTH, sorted. Skips build and dependency folders. */
function walk(root) {
  const out = [];
  const go = (abs, rel, depth) => {
    let entries;
    try {
      entries = readdirSync(abs, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries.sort((a, b) => byString(a.name, b.name))) {
      if (e.isSymbolicLink()) continue;
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (SKIP.has(e.name)) continue;
        out.push({ path: r, dir: true, name: e.name });
        if (depth < MAX_DEPTH && !e.name.endsWith('.xcodeproj') && !e.name.endsWith('.xcworkspace')) go(join(abs, e.name), r, depth + 1);
      } else if (e.isFile()) out.push({ path: r, dir: false, name: e.name });
    }
  };
  go(root, '', 1);
  return out;
}

// Frameworks from package.json dependencies. The value is the platform it points to.
const NODE_FRAMEWORKS = [
  ['next', 'next', 'web'], ['react', 'react', 'web'], ['vue', 'vue', 'web'], ['nuxt', 'nuxt', 'web'],
  ['svelte', 'svelte', 'web'], ['@sveltejs/kit', 'sveltekit', 'web'], ['@angular/core', 'angular', 'web'],
  ['@remix-run/react', 'remix', 'web'], ['astro', 'astro', 'web'], ['vite', 'vite', 'web'],
  ['react-native', 'react-native', null], ['expo', 'expo', null], ['electron', 'electron', null],
  ['express', 'express', 'backend'], ['fastify', 'fastify', 'backend'], ['@nestjs/core', 'nestjs', 'backend'],
  ['koa', 'koa', 'backend'], ['hono', 'hono', 'backend'],
];
const PY_FRAMEWORKS = [['django', 'backend'], ['flask', 'backend'], ['fastapi', 'backend']];

const SCRIPT_KEYS = {
  test: ['test'],
  lint: ['lint'],
  typecheck: ['typecheck', 'type-check', 'check-types', 'types', 'tsc'],
  build: ['build'],
  format: ['format', 'fmt', 'prettier'],
  run: ['dev', 'start', 'serve'],
};

function nodeRunner(root) {
  if (has(root, 'pnpm-lock.yaml')) return 'pnpm';
  if (has(root, 'yarn.lock')) return 'yarn';
  if (has(root, 'bun.lock') || has(root, 'bun.lockb')) return 'bun';
  return 'npm';
}

function scriptCommand(runner, script) {
  if (runner === 'bun') return `bun run ${script}`;
  if (script === 'test') return `${runner} test`;
  if (runner === 'yarn') return `yarn ${script}`;
  return `${runner} run ${script}`;
}

function setFirst(commands, key, value) {
  if (value && !commands[key]) commands[key] = value;
}

/** Facts about the repository at repoRoot. */
export function detect(repoRoot) {
  const r = {
    languages: [], frameworks: [], platforms: [], commands: {}, formatters: [], linters: [], designSystem: [],
    ci: [], agents: [], docs: { readme: null, folder: null }, remotes: [], hasMonorepo: false, monorepoHints: [],
    teamSizeHint: null, hints: [], notes: [],
  };
  const files = walk(repoRoot);
  const names = new Set(files.filter((f) => !f.path.includes('/')).map((f) => f.name));
  const top = (n) => names.has(n);
  const add = (list, ...v) => list.push(...v.filter(Boolean));

  // Node
  let pkg = null;
  if (top('package.json')) {
    const raw = read(repoRoot, 'package.json');
    try {
      pkg = JSON.parse(raw);
      if (!pkg || typeof pkg !== 'object' || Array.isArray(pkg)) throw new Error('not an object');
    } catch (e) {
      pkg = null;
      r.notes.push(`package.json is not valid JSON (${e.message}); its scripts were not read`);
    }
    add(r.languages, 'javascript');
  }
  const deps = pkg ? { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}), ...(pkg.peerDependencies || {}) } : {};
  const dep = (n) => Object.prototype.hasOwnProperty.call(deps, n);
  if (top('tsconfig.json') || dep('typescript')) add(r.languages, 'typescript');
  for (const [d, name, platform] of NODE_FRAMEWORKS) if (dep(d)) add(r.frameworks, name), add(r.platforms, platform);
  if (pkg && pkg.bin) add(r.platforms, 'cli');
  if (pkg && pkg.scripts && typeof pkg.scripts === 'object') {
    const runner = nodeRunner(repoRoot);
    for (const [key, candidates] of Object.entries(SCRIPT_KEYS)) {
      const s = candidates.find((c) => typeof pkg.scripts[c] === 'string');
      if (s) setFirst(r.commands, key, scriptCommand(runner, s));
    }
  }
  if (pkg && pkg.workspaces) add(r.monorepoHints, 'package.json workspaces');
  for (const f of ['pnpm-workspace.yaml', 'lerna.json', 'nx.json', 'turbo.json', 'go.work']) if (top(f)) add(r.monorepoHints, f);

  // Python
  const pyproject = top('pyproject.toml') ? read(repoRoot, 'pyproject.toml') || '' : null;
  const requirements = top('requirements.txt') ? read(repoRoot, 'requirements.txt') || '' : null;
  if (pyproject !== null || requirements !== null || top('setup.py')) {
    add(r.languages, 'python');
    const all = `${pyproject || ''}\n${requirements || ''}`.toLowerCase();
    for (const [name, platform] of PY_FRAMEWORKS) if (new RegExp(`\\b${name}\\b`).test(all)) add(r.frameworks, name), add(r.platforms, platform);
    const prefix = top('uv.lock') ? 'uv run ' : top('poetry.lock') ? 'poetry run ' : '';
    const ruff = /\[tool\.ruff/.test(all) || top('ruff.toml') || top('.ruff.toml') || /\bruff\b/.test(all);
    const black = /\[tool\.black/.test(all);
    if (/pytest/.test(all) || top('pytest.ini') || top('tests') || top('conftest.py')) setFirst(r.commands, 'test', `${prefix}pytest`);
    if (ruff) setFirst(r.commands, 'lint', `${prefix}ruff check .`);
    if (ruff) setFirst(r.commands, 'format', `${prefix}ruff format .`);
    else if (black) setFirst(r.commands, 'format', `${prefix}black .`);
    if (/\bmypy\b/.test(all)) setFirst(r.commands, 'typecheck', `${prefix}mypy .`);
    if (black) add(r.formatters, 'black');
  }

  // Go
  if (top('go.mod')) {
    add(r.languages, 'go');
    add(r.platforms, 'backend');
    setFirst(r.commands, 'test', 'go test ./...');
    setFirst(r.commands, 'lint', 'go vet ./...');
    setFirst(r.commands, 'build', 'go build ./...');
    setFirst(r.commands, 'format', 'gofmt -w .');
  }

  // Rust
  if (top('Cargo.toml')) {
    add(r.languages, 'rust');
    setFirst(r.commands, 'test', 'cargo test');
    setFirst(r.commands, 'lint', 'cargo clippy');
    setFirst(r.commands, 'build', 'cargo build');
    setFirst(r.commands, 'format', 'cargo fmt');
    setFirst(r.commands, 'run', 'cargo run');
    if (/^\s*\[workspace\]/m.test(read(repoRoot, 'Cargo.toml') || '')) add(r.monorepoHints, 'Cargo workspace');
  }

  // Gradle, Maven and Android
  const gradleFiles = files.filter((f) => !f.dir && /^build\.gradle(\.kts)?$/.test(f.name));
  const android = files.some((f) => !f.dir && f.name === 'AndroidManifest.xml')
    || gradleFiles.some((f) => /com\.android\.(application|library)/.test(read(repoRoot, f.path) || ''))
    || has(repoRoot, 'app/build.gradle') || has(repoRoot, 'app/build.gradle.kts');
  if (gradleFiles.length) add(r.languages, gradleFiles.some((f) => f.name.endsWith('.kts')) || files.some((f) => f.name.endsWith('.kt')) ? 'kotlin' : 'java');
  if (android) add(r.platforms, 'android');
  const rootGradle = top('gradlew') || top('settings.gradle') || top('settings.gradle.kts') || top('build.gradle') || top('build.gradle.kts');
  if (rootGradle) {
    const g = top('gradlew') ? './gradlew' : 'gradle';
    setFirst(r.commands, 'test', `${g} test`);
    setFirst(r.commands, 'build', `${g} build`);
    if (android) setFirst(r.commands, 'lint', `${g} lint`);
  }
  if (top('pom.xml')) {
    add(r.languages, 'java');
    setFirst(r.commands, 'test', 'mvn test');
    setFirst(r.commands, 'build', 'mvn package');
  }
  if (gradleFiles.length && !rootGradle && android) r.hints.push('Android: run Gradle from the folder that holds gradlew, for example `cd android && ./gradlew test`');

  // iOS and Xcode
  const xcode = files.filter((f) => f.dir && (f.name.endsWith('.xcodeproj') || f.name.endsWith('.xcworkspace')));
  if (xcode.length) {
    add(r.languages, 'swift');
    add(r.platforms, 'ios');
    const p = xcode.find((f) => f.name.endsWith('.xcworkspace')) || xcode[0];
    const scheme = p.name.replace(/\.(xcodeproj|xcworkspace)$/, '');
    const flag = p.name.endsWith('.xcworkspace') ? '-workspace' : '-project';
    setFirst(r.commands, 'test', `xcodebuild test -scheme ${scheme} ${flag} ${p.path} -destination "platform=iOS Simulator,name=iPhone 16"`);
    r.hints.push(`iOS: check the xcodebuild scheme and simulator name; ${scheme} is a guess from ${p.path}`);
  } else if (top('Package.swift')) {
    add(r.languages, 'swift');
    setFirst(r.commands, 'test', 'swift test');
    setFirst(r.commands, 'build', 'swift build');
  }
  if (top('pubspec.yaml')) {
    add(r.languages, 'dart');
    add(r.frameworks, 'flutter');
    setFirst(r.commands, 'test', 'flutter test');
  }
  if (!r.platforms.includes('web') && (top('index.html') || has(repoRoot, 'public/index.html'))) add(r.platforms, 'web');
  if (!r.platforms.includes('web') && (anyTopName(names, /^tailwind\.config\./) || anyTopName(names, /^\.storybook$/))) add(r.platforms, 'web');

  // Formatters and linters
  const anyTop = (re) => [...names].some((n) => re.test(n));
  if (anyTop(/^\.prettierrc/) || anyTop(/^prettier\.config\./) || (pkg && pkg.prettier) || dep('prettier')) add(r.formatters, 'prettier');
  if (anyTop(/^\.eslintrc/) || anyTop(/^eslint\.config\./) || (pkg && pkg.eslintConfig) || dep('eslint')) add(r.linters, 'eslint');
  if (top('biome.json') || top('biome.jsonc') || dep('@biomejs/biome')) add(r.formatters, 'biome'), add(r.linters, 'biome');
  const pyAll = `${pyproject || ''}\n${requirements || ''}`;
  if (top('ruff.toml') || top('.ruff.toml') || /\[tool\.ruff/.test(pyAll)) add(r.formatters, 'ruff'), add(r.linters, 'ruff');
  if (top('.editorconfig')) add(r.formatters, 'editorconfig');

  // Design system signs
  for (const f of files) {
    if (!f.dir && /^tailwind\.config\.(js|cjs|mjs|ts)$/.test(f.name)) r.designSystem.push({ kind: 'tailwind', path: f.path });
    else if (f.dir && f.name === '.storybook') r.designSystem.push({ kind: 'storybook', path: f.path });
    else if (f.dir && /^design-?system$/i.test(f.name)) r.designSystem.push({ kind: 'design-system', path: f.path });
    else if (!f.dir && /(^|[.-])(design-)?tokens\.(json|js|ts|css|scss)$/i.test(f.name)) r.designSystem.push({ kind: 'tokens', path: f.path });
    else if (f.dir && /^(design-)?tokens$/i.test(f.name)) r.designSystem.push({ kind: 'tokens', path: f.path });
  }
  if (dep('tailwindcss') && !r.designSystem.some((s) => s.kind === 'tailwind')) r.designSystem.push({ kind: 'tailwind', path: 'package.json' });

  // CI
  for (const f of files) {
    if (!f.dir && /^\.github\/workflows\/[^/]+\.ya?ml$/.test(f.path)) r.ci.push(f.path);
  }
  for (const f of ['.gitlab-ci.yml', 'bitbucket-pipelines.yml', '.circleci/config.yml', 'Jenkinsfile', 'azure-pipelines.yml']) {
    if (has(repoRoot, f)) r.ci.push(f);
  }

  // Agents and docs
  r.agents = files.filter((f) => !f.dir && /^\.claude\/agents\/[^/]+\.md$/.test(f.path)).map((f) => f.name.slice(0, -3));
  r.docs.readme = [...names].sort(byString).find((n) => /^readme(\.md|\.rst|\.txt)?$/i.test(n)) || null;
  r.docs.folder = files.some((f) => f.dir && f.path === 'docs') ? 'docs' : null;

  r.remotes = readRemotes(repoRoot);
  r.hasMonorepo = r.monorepoHints.length > 0;
  for (const k of ['languages', 'frameworks', 'platforms', 'formatters', 'linters', 'monorepoHints']) r[k] = uniq(r[k]);
  return r;
}

/** Host and owner/repo from a remote URL. User names, passwords and tokens are never kept. */
function anyTopName(names, re) {
  return [...names].some((n) => re.test(n));
}

export function parseRemote(url) {
  const u = String(url || '').trim().replace(/[?#].*$/, '');
  let m = /^[A-Za-z][A-Za-z0-9+.-]*:\/\/(?:[^/]*@)?([^/:]+)(?::\d+)?\/(.+?)(?:\.git)?\/?$/.exec(u);
  if (!m) m = /^(?:[^@/:]+@)?([^/:]+):(?!\/)(.+?)(?:\.git)?\/?$/.exec(u);
  if (!m || /^[A-Za-z]$/.test(m[1])) return { host: null, repo: null };
  return { host: m[1].toLowerCase(), repo: m[2] };
}

function readRemotes(repoRoot) {
  let res;
  try {
    res = git(['remote', '-v'], { cwd: repoRoot, allowFail: true });
  } catch {
    return [];
  }
  if (res.code !== 0) return [];
  const seen = new Map();
  for (const line of res.stdout.split('\n')) {
    const m = /^(\S+)\t(\S+) \(fetch\)$/.exec(line.trim());
    if (m && !seen.has(m[1])) seen.set(m[1], { name: m[1], ...parseRemote(m[2]) });
  }
  return [...seen.values()].sort((a, b) => byString(a.name, b.name));
}

/** Short lines for a person. */
export function formatDetect(d) {
  const list = (xs) => (xs.length ? xs.join(', ') : 'none found');
  const lines = [
    `Languages: ${list(d.languages)}`,
    `Frameworks: ${list(d.frameworks)}`,
    `Platforms: ${list(d.platforms)}`,
    'Commands:',
    ...(Object.keys(d.commands).length ? Object.entries(d.commands).map(([k, v]) => `  ${k}: ${v}`) : ['  none found']),
    `Formatters: ${list(d.formatters)}`,
    `Linters: ${list(d.linters)}`,
    `Design system: ${list(d.designSystem.map((s) => `${s.kind} (${s.path})`))}`,
    `CI: ${list(d.ci)}`,
    `Agents: ${list(d.agents)}`,
    `Docs: ${list([d.docs.readme, d.docs.folder && `${d.docs.folder}/`].filter(Boolean))}`,
    `Remotes: ${list(d.remotes.map((x) => `${x.name} ${x.host || 'local'}${x.repo ? `/${x.repo}` : ''}`))}`,
    `Monorepo: ${d.hasMonorepo ? `yes (${d.monorepoHints.join(', ')})` : 'no'}`,
  ];
  for (const h of d.hints) lines.push(`Hint: ${h}`);
  for (const n of d.notes) lines.push(`Note: ${n}`);
  return lines.join('\n');
}
