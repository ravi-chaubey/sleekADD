import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scanText, checkFiles, checkPath, checkTeamWrite } from '../scripts/lib/safety.mjs';
import { SleekError } from '../scripts/lib/errors.mjs';

// Fake secrets are built from parts, so this file never holds a real-looking secret in one piece.
const PRIVATE_KEY = ['-----BEGIN RSA ', 'PRIVATE KEY-----\nMIIEowIBAAKCAQEA\n-----END RSA ', 'PRIVATE KEY-----'].join('');
const AWS_KEY = 'AKIA' + 'IOSFODNN7EXAMPLE';
const GH_TOKEN = 'ghp_' + 'a'.repeat(20) + 'B'.repeat(16);
const SLACK_TOKEN = 'xoxb-' + '1234567890-abcdefghij';
const JWT = 'eyJ' + 'hbGciOiJIUzI1NiJ9' + '.eyJ' + 'zdWIiOiIxMjM0NTY3ODkwIn0' + '.' + 'dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U';

test('scanText finds a private key block', () => {
  const f = scanText(`notes\n${PRIVATE_KEY}\n`);
  assert.equal(f.length, 1);
  assert.equal(f[0].kind, 'private key');
  assert.equal(f[0].line, 2);
});

test('scanText finds an AWS access key id', () => {
  assert.deepEqual(scanText(`key ${AWS_KEY}`).map((x) => x.kind), ['AWS access key id']);
});

test('scanText finds GitHub and Slack tokens and JWTs', () => {
  assert.ok(scanText(GH_TOKEN).some((x) => x.kind === 'GitHub token'));
  assert.ok(scanText(SLACK_TOKEN).some((x) => x.kind === 'Slack token'));
  assert.ok(scanText(JWT).some((x) => x.kind === 'JWT'));
});

test('scanText finds a generic secret assignment', () => {
  assert.ok(scanText('api_key = "' + 'q8Zr2LmP0wXv7TnB4kYs"').some((x) => x.kind === 'secret assignment'));
  assert.ok(scanText('DB_PASSWORD: ' + 'Hunter2Hunter2Hunter2').some((x) => x.kind === 'secret assignment'));
});

test('scanText never repeats the full secret', () => {
  for (const f of scanText(`${AWS_KEY}\n${GH_TOKEN}`)) {
    assert.ok(!f.match.includes(AWS_KEY) && !f.match.includes(GH_TOKEN), f.match);
  }
});

test('scanText passes normal text and placeholders', () => {
  assert.deepEqual(scanText('# Plan\n\nThe login page uses a token from the auth API.\n'), []);
  assert.deepEqual(scanText('token = process.env.AUTH_TOKEN_VALUE\npassword: <your password here>\n'), []);
  assert.deepEqual(scanText('secret = short'), []);
});

test('checkFiles passes a normal Markdown file and a JSON file', () => {
  assert.equal(checkFiles([
    { path: 'teams/web/status.md', content: '# Web\n\nAll good.\n' },
    { path: 'plan/tasks/t1.json', content: '{"id":"t1"}\n' },
  ]), true);
});

function refused(files, pattern, opts) {
  assert.throws(() => checkFiles(files, opts), (e) => e instanceof SleekError && pattern.test(e.message));
}

test('checkFiles refuses a private key block', () => {
  refused([{ path: 'a.md', content: PRIVATE_KEY }], /a\.md.*private key/);
});

test('checkFiles refuses a cloud access key', () => {
  refused([{ path: 'a.json', content: `{"k":"${AWS_KEY}"}` }], /a\.json.*AWS access key id/);
});

test('checkFiles refuses a file over 200 KB', () => {
  refused([{ path: 'big.md', content: 'x'.repeat(201 * 1024) }], /big\.md.*200 KB/);
  assert.equal(checkFiles([{ path: 'ok.md', content: 'x'.repeat(200 * 1024) }]), true);
});

test('checkFiles refuses other file types', () => {
  refused([{ path: 'shot.png', content: 'PNG' }], /shot\.png.*\.md and \.json/);
  refused([{ path: 'run.sh', content: 'echo' }], /run\.sh/);
});

test('checkFiles refuses paths outside the context folder', () => {
  for (const p of ['/etc/x.md', '../x.md', 'teams/../../x.md', '.git/config.md', '.gitignore.md', 'a/.git/b.md',
    './x.md', 'a//b.md', 'C:\\x.md', 'a\\b.md', '', 'a/']) {
    assert.ok(checkPath(p).length > 0, `path ${JSON.stringify(p)} should be refused`);
    assert.throws(() => checkFiles([{ path: p, content: '' }]), SleekError, p);
  }
  assert.deepEqual(checkPath('teams/web/handoffs/2026-01-01-t1.md'), []);
});

test('checkFiles lists every problem at once', () => {
  try {
    checkFiles([{ path: 'a.png', content: '' }, { path: '../b.md', content: '' }, { path: 'c.md', content: AWS_KEY }]);
    assert.fail('should throw');
  } catch (e) {
    assert.match(e.message, /a\.png/);
    assert.match(e.message, /\.\.\/b\.md/);
    assert.match(e.message, /c\.md/);
    assert.equal(e.details.length, 3);
  }
});

test('checkTeamWrite refuses another team folder and allows shared folders', () => {
  assert.equal(checkTeamWrite([{ path: 'teams/web/status.md' }, { path: 'decisions/2026-01-01-x.md' }], 'web'), true);
  assert.throws(() => checkTeamWrite([{ path: 'teams/ios/status.md' }], 'web'), /teams\/ios\/status\.md.*web/);
});

test('scanText stays fast on 200 KB of tricky text', () => {
  const start = Date.now();
  for (const s of ['x'.repeat(200 * 1024), 'token'.repeat(40000), 'a_password_'.repeat(18000), 'eyJ'.repeat(60000)]) scanText(s);
  assert.ok(Date.now() - start < 2000, `took ${Date.now() - start} ms`);
});

test('scanText is linear on repeated JWT starts', () => {
  const s = 'eyJ-'.repeat(50 * 1024); // 200 KB
  const start = Date.now();
  scanText(s);
  assert.ok(Date.now() - start < 500, `took ${Date.now() - start} ms`);
});

test('scanText stays fast on 200 KB of text made for each pattern', () => {
  const size = 200 * 1024;
  const fill = (unit) => unit.repeat(Math.ceil(size / unit.length)).slice(0, size);
  const inputs = [
    'eyJ-', 'eyJa.', '-eyJaaaaaaaaa.eyJ', 'xoxb-', '-xoxb-a', 'ghp_', '-ghp_a', 'github_pat_', '-github_pat_a',
    '-----BEGIN A ', '-----BEGIN ', 'AKIA', 'password', 'token=', 'secret: ', 'api_key"', ' eyJ',
    'https://hooks.slack.com/services/', AWS_KEY + ' ',
  ];
  for (const unit of inputs) {
    const start = Date.now();
    scanText(fill(unit));
    const ms = Date.now() - start;
    assert.ok(ms < 500, `${JSON.stringify(unit)} took ${ms} ms`);
  }
});

test('scanText still finds a JWT at the start of a line and after a space', () => {
  assert.ok(scanText(`x ${JWT}`).some((x) => x.kind === 'JWT'));
  assert.ok(scanText(`a\n${JWT}`).some((x) => x.kind === 'JWT' && x.line === 2));
  assert.deepEqual(scanText(`x-${JWT}`).filter((x) => x.kind === 'JWT'), [], 'not inside a longer word');
});

test('checkFiles allows shared gate evidence at evidence/<commit>.json', () => {
  const evidence = { version: 1, commit: 'a'.repeat(40), passed: true, steps: [{ name: 'test', outputTail: 'ok 1 - add' }] };
  assert.equal(checkFiles([{ path: `evidence/${'a'.repeat(40)}.json`, content: JSON.stringify(evidence) }]), true);
});
