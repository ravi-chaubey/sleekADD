import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultConfig } from '../scripts/lib/config.mjs';
import { loadCatalog, pickPractices, renderRules } from '../scripts/lib/practices.mjs';
import { PACKS, packsFor, suggestAllPacks } from '../scripts/lib/compliance.mjs';
import { START_BUDGETS } from '../scripts/lib/declutter.mjs';

const ids = (list) => list.map((p) => p.id);
const team = (id) => ({ id, name: id.toUpperCase() });
const cfg = (teams = 1, extra = {}) => defaultConfig({
  project: { name: 'Shop' }, teams: Array.from({ length: teams }, (_, i) => team(`t${i + 1}`)),
  commands: { test: 'npm test', lint: 'npm run lint', format: 'npm run format' }, ...extra,
});
const detected = (platforms, frameworks = []) => ({ platforms, frameworks });

test('the catalog has about 22 practices with a short rule and valid fit fields', () => {
  const cat = loadCatalog();
  assert.ok(cat.length >= 20 && cat.length <= 26, `found ${cat.length}`);
  assert.equal(new Set(ids(cat)).size, cat.length);
  for (const p of cat) {
    assert.match(p.id, /^[a-z0-9-]+$/);
    assert.ok(p.name && typeof p.rule === 'string' && p.rule.length <= 260, p.id);
    assert.ok((p.rule.match(/[.!?](\s|$)/g) || []).length <= 2, `${p.id}: one or two sentences`);
    for (const k of Object.keys(p.fits)) assert.ok(['platforms', 'architectures', 'minTeams', 'always'].includes(k), `${p.id}: ${k}`);
  }
  for (const id of ['tdd', 'solid', 'kiss', 'dry', 'yagni', 'clean-architecture', 'hexagonal', 'twelve-factor', 'trunk-based',
    'feature-flags', 'conventional-commits', 'semver', 'contract-tests', 'ci-caching-parallel', 'observability', 'owasp',
    'accessibility', 'mobile-offline-first', 'mobile-small-builds', 'crash-reporting', 'small-prs', 'one-code-pattern', 'docs-first']) {
    assert.ok(ids(cat).includes(id), id);
  }
});

test('a web app gets accessibility and no mobile practices', () => {
  const got = ids(pickPractices(detected(['web']), cfg()));
  assert.ok(got.includes('accessibility'));
  for (const id of ['tdd', 'solid', 'owasp', 'small-prs', 'one-code-pattern', 'docs-first', 'trunk-based']) assert.ok(got.includes(id), id);
  for (const id of ['mobile-offline-first', 'mobile-small-builds', 'crash-reporting']) assert.ok(!got.includes(id), id);
});

test('a mobile app gets the mobile practices', () => {
  for (const d of [detected(['android']), detected(['ios']), detected([], ['react-native'])]) {
    const got = ids(pickPractices(d, cfg()));
    for (const id of ['mobile-offline-first', 'mobile-small-builds', 'crash-reporting', 'accessibility']) assert.ok(got.includes(id), id);
  }
});

test('a single small team does not get contract tests; two teams do', () => {
  assert.ok(!ids(pickPractices(detected(['web', 'backend']), cfg(1))).includes('contract-tests'));
  assert.ok(ids(pickPractices(detected(['web', 'backend']), cfg(2))).includes('contract-tests'));
});

test('a backend gets the architecture that fits its shape', () => {
  const mono = ids(pickPractices(detected(['backend']), { ...cfg(), architecture: 'monolith' }));
  assert.ok(mono.includes('clean-architecture') && !mono.includes('hexagonal'));
  const micro = ids(pickPractices(detected(['backend']), { ...cfg(), architecture: 'microservices' }));
  assert.ok(micro.includes('hexagonal') && !micro.includes('clean-architecture'));
  assert.ok(micro.includes('twelve-factor') && micro.includes('observability'));
  assert.ok(!ids(pickPractices(detected(['web']), cfg())).includes('clean-architecture'));
});

test('picked practices keep the catalog order', () => {
  const cat = ids(loadCatalog());
  const got = ids(pickPractices(detected(['web', 'backend', 'android']), cfg(3)));
  assert.deepEqual(got, cat.filter((id) => got.includes(id)));
});

test('rules.md has one section per practice and the formatter and linter commands, inside its budget', () => {
  const all = loadCatalog();
  const text = renderRules(all, cfg());
  for (const p of all) assert.ok(text.includes(`## ${p.name}`), p.id);
  assert.ok(text.includes('npm run lint') && text.includes('npm run format') && text.includes('npm test'));
  assert.ok(text.length <= START_BUDGETS.rules, `${text.length} characters`);
  const bare = renderRules(all.slice(0, 2), defaultConfig({ project: { name: 'X' }, teams: [team('a')], commands: { test: 'pytest' } }));
  assert.match(bare, /Format: not set/);
});

test('compliance packs come from the domain, regions and data kinds', () => {
  assert.deepEqual(PACKS.map((p) => p.id), ['hipaa', 'health-data', 'pci-dss', 'gdpr', 'dpdp', 'soc2']);
  assert.deepEqual(packsFor({ domain: 'health', regions: ['US'] }), ['hipaa', 'health-data']);
  assert.deepEqual(packsFor({ domain: 'health', regions: [] }), ['hipaa', 'health-data']);
  assert.deepEqual(packsFor({ domain: 'health', regions: ['India'], dataKinds: ['health'] }), ['health-data', 'dpdp']);
  assert.deepEqual(packsFor({ domain: 'payments', regions: ['de'] }), ['pci-dss', 'gdpr']);
  assert.deepEqual(packsFor({ domain: 'education', regions: ['EU'], dataKinds: ['personal'] }), ['gdpr']);
  assert.deepEqual(packsFor({ domain: 'education', regions: ['EU'], dataKinds: ['logs'] }), []);
  assert.deepEqual(packsFor({ domain: 'b2b', regions: ['US'] }), ['soc2']);
  assert.deepEqual(packsFor({ dataKinds: ['cards'], regions: ['in'], audits: true }), ['pci-dss', 'dpdp', 'soc2']);
  assert.deepEqual(packsFor({}), []);
});

test('compliance packs match words inside free text, without case', () => {
  assert.deepEqual(packsFor({ domain: 'A telemedicine platform', regions: ['US', 'Germany'], dataKinds: ['health records', 'personal data'] }),
    ['hipaa', 'health-data', 'gdpr']);
  assert.deepEqual(packsFor({ domain: 'Healthcare app', regions: ['India'], dataKinds: ['patient records'] }), ['health-data', 'dpdp']);
  assert.deepEqual(packsFor({ domain: 'E-commerce', regions: ['EU'], dataKinds: ['card payments', 'email addresses'] }), ['pci-dss', 'gdpr']);
  assert.deepEqual(packsFor({ domain: 'Online shop', regions: ['European Union'], dataKinds: ['Customer profiles'] }), ['pci-dss', 'gdpr']);
  assert.deepEqual(packsFor({ domain: 'clinic booking', regions: ['United States'] }), ['hipaa', 'health-data']);
  assert.deepEqual(packsFor({ domain: 'Hospital records', regions: ['France'] }), ['health-data', 'gdpr']);
  assert.deepEqual(packsFor({ domain: 'notes', regions: ['IN'], dataKinds: ['user accounts'] }), ['dpdp']);
  assert.deepEqual(packsFor({ domain: 'Enterprise SaaS', regions: ['USA'], dataKinds: ['logs'] }), ['soc2']);
  assert.deepEqual(packsFor({ domain: 'game', regions: ['Brazil'], dataKinds: ['scores'] }), []);
  assert.deepEqual(packsFor({ domain: 'pharmacy', regions: 'US, Spain' }), ['hipaa', 'health-data', 'gdpr']);
  for (const r of ['Europe', 'eu', 'Netherlands', 'nl', 'Czechia', 'Poland', 'SE']) {
    assert.deepEqual(packsFor({ domain: 'blog', regions: [r], dataKinds: ['email'] }), ['gdpr'], r);
  }
});

test('suggestAllPacks offers every pack, none checked', () => {
  const all = suggestAllPacks();
  assert.deepEqual(all.map((p) => p.id), PACKS.map((p) => p.id));
  for (const p of all) {
    assert.equal(p.checked, false);
    assert.ok(p.name && p.about, p.id);
  }
});
