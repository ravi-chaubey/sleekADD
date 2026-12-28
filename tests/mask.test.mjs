import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { maskText } from '../scripts/lib/mask.mjs';

const CLI = fileURLToPath(new URL('../scripts/cli.mjs', import.meta.url));

// Fake values, built at run time so the source holds no real-looking secret.
const GH = 'ghp_' + 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8';
const AWS = 'AKIA' + 'ABCDEFGHIJKLMNOP';
const SLACK = 'xoxb-' + '1234567890-abcdefghijkl';
const JWT = 'eyJhbGciOiJIUzI1NiJ9' + '.eyJzdWIiOiIxMjM0In0' + '.abcDEF123_-xyz';
const PEM = ['-----BEGIN RSA PRIVATE KEY-----', 'MIIEowIBAAKCAQEAabc', 'def123==', '-----END RSA PRIVATE KEY-----'].join('\n');

test('a GitHub token is masked', () => {
  const out = maskText(`token is ${GH} ok`);
  assert.ok(!out.includes(GH));
  assert.match(out, /token is \[masked\] ok/);
});

test('other GitHub token kinds are masked', () => {
  for (const t of ['gho_' + 'x'.repeat(36), 'ghs_' + 'y'.repeat(36), 'github_pat_' + 'Z9'.repeat(20)]) {
    assert.ok(!maskText(`use ${t}`).includes(t), t);
  }
});

test('an AWS access key id is masked', () => {
  assert.equal(maskText(`key=${AWS}`).includes(AWS), false);
  assert.equal(maskText(`id ${'ASIA' + 'QRSTUVWXYZ234567'} end`), 'id [masked] end');
});

test('a PEM private key block is masked', () => {
  const out = maskText(`before\n${PEM}\nafter`);
  assert.equal(out, 'before\n[masked]\nafter');
});

test('a Slack token and a JWT are masked', () => {
  assert.equal(maskText(`slack ${SLACK}`), 'slack [masked]');
  assert.equal(maskText(`jwt ${JWT} done`), 'jwt [masked] done');
});

test('a bearer token is masked', () => {
  assert.equal(maskText('Authorization: Bearer abc.DEF-123_xyz'), 'Authorization: Bearer [masked]');
});

test('key=value secrets keep the key name', () => {
  assert.equal(maskText('password=hunter2 user=bob'), 'password=[masked] user=bob');
  assert.equal(maskText('api_key: "s3cr3t"'), 'api_key: "[masked]"');
  assert.equal(maskText('SECRET=abc TOKEN=def'), 'SECRET=[masked] TOKEN=[masked]');
});

test('an email address is masked', () => {
  assert.equal(maskText('sent to jane.doe+x@example.co.uk today'), 'sent to [masked] today');
});

test('phone numbers are masked', () => {
  assert.equal(maskText('call +91 98765 43210 now'), 'call [masked] now');
  assert.equal(maskText('call (555) 123-4567 now'), 'call [masked] now');
  assert.equal(maskText('call 5551234567'), 'call [masked]');
});

test('normal log lines stay the same', () => {
  const lines = [
    '2026-12-28T13:30:00Z INFO server started on port 3000',
    'sleekadd version 1.2.3 (node v20.11.1)',
    'ok 12 - adds two numbers # duration 123 ms',
    'GET /api/users/42 200 15ms',
    'tests 48, pass 48, fail 0',
    'commit 3f9a2c1 on branch task/3-gate-mask',
    '[2026-12-28 13:30:00.123] done in 1234ms',
  ];
  for (const l of lines) assert.equal(maskText(l), l);
});

test('empty and non-string input are safe', () => {
  assert.equal(maskText(''), '');
  assert.equal(maskText(undefined), '');
});

test('CLI proof mask --file prints masked text', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sleekadd-mask-'));
  const file = join(dir, 'log.txt');
  writeFileSync(file, `user a@b.io\nversion 1.2.3\n${GH}\n`);
  const r = spawnSync(process.execPath, [CLI, 'proof', 'mask', '--file', file], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, 'user [masked]\nversion 1.2.3\n[masked]\n');
});

test('CLI proof mask reads stdin', () => {
  const r = spawnSync(process.execPath, [CLI, 'proof', 'mask'], { encoding: 'utf8', input: 'mail x@y.com\n' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, 'mail [masked]\n');
});

test('CLI proof mask with a missing file fails clearly', () => {
  const r = spawnSync(process.execPath, [CLI, 'proof', 'mask', '--file', join(tmpdir(), 'nope-sleekadd-xyz.txt')], { encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Cannot read/);
});
