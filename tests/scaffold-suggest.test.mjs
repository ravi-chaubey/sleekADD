// Task 5B: `scaffold suggest` gives setup the practices and compliance packs to offer as checkboxes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { COMMANDS } from '../scripts/lib/commands.mjs';
import { loadCatalog } from '../scripts/lib/practices.mjs';
import { PACKS } from '../scripts/lib/compliance.mjs';

const CLI = fileURLToPath(new URL('../scripts/cli.mjs', import.meta.url));

function project(answers) {
  const dir = mkdtempSync(join(tmpdir(), 'sleekadd-suggest-'));
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'x', scripts: { test: 'vitest' }, dependencies: { react: '1' } }));
  const file = join(mkdtempSync(join(tmpdir(), 'sleekadd-answers-')), 'answers.json');
  writeFileSync(file, JSON.stringify(answers));
  return { dir, file };
}
const run = (dir, ...args) => spawnSync(process.execPath, [CLI, ...args, '--repo', dir], { encoding: 'utf8' });

test('scaffold suggest is registered', () => {
  assert.ok(Object.keys(COMMANDS).includes('scaffold suggest'));
});

test('scaffold suggest lists every practice with the fitting ones checked, and the matching packs', () => {
  const { dir, file } = project({ project: { name: 'Clinic' }, teams: [{ id: 'web', name: 'Web' }], domain: 'telehealth clinic', regions: ['US', 'India'] });
  const r = run(dir, 'scaffold', 'suggest', '--answers', file, '--json');
  assert.equal(r.status, 0, r.stderr);
  const j = JSON.parse(r.stdout);
  assert.equal(j.practices.length, loadCatalog().length);
  assert.equal(j.practices.find((p) => p.id === 'tdd').checked, true);
  assert.equal(j.practices.find((p) => p.id === 'mobile-offline-first').checked, false);
  assert.deepEqual(j.packs.filter((p) => p.checked).map((p) => p.id), ['hipaa', 'health-data', 'dpdp']);
  assert.equal(j.matched, true);
  assert.match(j.note, /not legal advice/);
});

test('scaffold suggest offers every pack unchecked when none matched', () => {
  const { dir, file } = project({ project: { name: 'Game' }, teams: [{ id: 'web', name: 'Web' }], domain: 'puzzle game', dataKinds: ['scores'] });
  mkdirSync(join(dir, '.sleekadd', 'compliance'), { recursive: true });
  const r = run(dir, 'scaffold', 'suggest', '--answers', file, '--json');
  assert.equal(r.status, 0, r.stderr);
  const j = JSON.parse(r.stdout);
  assert.equal(j.matched, false);
  assert.deepEqual(j.packs.map((p) => p.id), PACKS.map((p) => p.id));
  assert.ok(j.packs.every((p) => p.checked === false));
});

test('scaffold suggest prints a readable list without --json', () => {
  const { dir, file } = project({ project: { name: 'Shop' }, teams: [{ id: 'web', name: 'Web' }], domain: 'online shop', regions: 'Germany' });
  const r = run(dir, 'scaffold', 'suggest', '--answers', file);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /\[x\] tdd/);
  assert.match(r.stdout, /\[x\] pci-dss/);
  assert.match(r.stdout, /\[x\] gdpr/);
  assert.match(r.stdout, /not legal advice/);
});
