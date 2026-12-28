import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  checkContract, loadContract, saveContract, proposeContract, acceptContract, isAgreed, contractTest, reviseContract,
} from '../scripts/lib/contract.mjs';
import { startStub } from '../scripts/lib/stub.mjs';

const CLI = fileURLToPath(new URL('../scripts/cli.mjs', import.meta.url));
const NOW = '2026-12-28T10:00:00.000Z';

function sample(overrides = {}) {
  return {
    name: 'auth-api',
    provider: 'backend',
    consumers: ['web', 'ios'],
    endpoints: [
      {
        method: 'POST', path: '/login',
        request: { fields: ['email', 'password'] },
        response: { status: 200, fields: ['token', 'user'], example: { token: 'x', user: { id: 1 } } },
      },
      {
        method: 'GET', path: '/users/:id',
        response: { status: 200, fields: ['id', 'name'], example: { id: 7, name: 'Asha' } },
      },
    ],
    ...overrides,
  };
}

const ctx = () => mkdtempSync(join(tmpdir(), 'sleekadd-contract-'));

/** A small server for tests. handler(req, res, body) */
async function serve(handler) {
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => handler(req, res, body));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => server.close(r)) };
}

test('a valid contract has no problems', () => {
  assert.deepEqual(checkContract(sample()), []);
});

test('a contract without an example response is refused', () => {
  const c = sample();
  delete c.endpoints[0].response.example;
  assert.ok(checkContract(c).some((p) => /example/.test(p)));
});

test('an example that leaves out a listed field is refused', () => {
  const c = sample();
  c.endpoints[0].response.example = { token: 'x' };
  assert.ok(checkContract(c).some((p) => /example.*"user"/.test(p)));
});

test('every basic problem is listed', () => {
  const problems = checkContract({ name: '../x', consumers: [], endpoints: [] });
  assert.ok(problems.some((p) => /name/.test(p)));
  assert.ok(problems.some((p) => /provider/.test(p)));
  assert.ok(problems.some((p) => /consumers/.test(p)));
  assert.ok(problems.some((p) => /endpoint/.test(p)));
  const bad = sample();
  bad.endpoints[0].method = '';
  bad.endpoints[0].path = 'login';
  delete bad.endpoints[0].response.status;
  delete bad.endpoints[1].response.fields;
  const p2 = checkContract(bad);
  assert.ok(p2.some((p) => /method/.test(p)));
  assert.ok(p2.some((p) => /path/.test(p)));
  assert.ok(p2.some((p) => /status/.test(p)));
  assert.ok(p2.some((p) => /fields/.test(p)));
  assert.ok(checkContract(null).length > 0);
});

test('a duplicate endpoint is refused', () => {
  const c = sample();
  c.endpoints.push(structuredClone(c.endpoints[0]));
  assert.ok(checkContract(c).some((p) => /duplicate/.test(p)));
});

test('propose writes version 1, proposed, no acceptances, with stable JSON', () => {
  const dir = ctx();
  const c = proposeContract(dir, sample());
  assert.equal(c.version, 1);
  assert.equal(c.state, 'proposed');
  assert.deepEqual(c.acceptedBy, {});
  const text = readFileSync(join(dir, 'contracts', 'auth-api.json'), 'utf8');
  assert.ok(text.endsWith('}\n'));
  assert.deepEqual(Object.keys(JSON.parse(text)), ['name', 'provider', 'consumers', 'version', 'state', 'acceptedBy', 'endpoints']);
  saveContract(dir, loadContract(dir, 'auth-api'));
  assert.equal(readFileSync(join(dir, 'contracts', 'auth-api.json'), 'utf8'), text);
});

test('propose refuses an invalid contract', () => {
  const c = sample();
  delete c.endpoints[0].response.example;
  assert.throws(() => proposeContract(ctx(), c), /example/);
});

test('it becomes agreed only when every named team accepts', () => {
  let c = proposeContract(ctx(), sample());
  c = acceptContract(c, 'web', 'Asha', NOW);
  assert.equal(c.state, 'proposed');
  assert.equal(isAgreed(c), false);
  assert.deepEqual(c.acceptedBy.web, { by: 'Asha', at: NOW, version: 1 });
  c = acceptContract(c, 'ios', 'Ravi', NOW);
  assert.equal(c.state, 'agreed');
  assert.equal(isAgreed(c), true);
});

test('accept does not change the contract it was given', () => {
  const c = proposeContract(ctx(), sample());
  acceptContract(c, 'web', 'Asha', NOW);
  assert.deepEqual(c.acceptedBy, {});
});

test('accept by a team not in consumers is refused', () => {
  const c = proposeContract(ctx(), sample());
  assert.throws(() => acceptContract(c, 'android', 'Asha', NOW), /android.*not a consumer/);
  assert.throws(() => acceptContract(c, 'backend', 'Asha', NOW), /not a consumer/);
});

test('accept without a name is refused', () => {
  const c = proposeContract(ctx(), sample());
  assert.throws(() => acceptContract(c, 'web', '', NOW), /name/);
  assert.throws(() => acceptContract(c, 'web', undefined, NOW), /name/);
});

test('a change to endpoints sets it back to proposed and clears acceptances', () => {
  const dir = ctx();
  let c = proposeContract(dir, sample());
  c = acceptContract(acceptContract(c, 'web', 'Asha', NOW), 'ios', 'Ravi', NOW);
  saveContract(dir, c);
  assert.equal(loadContract(dir, 'auth-api').state, 'agreed');
  const changed = sample();
  changed.endpoints[0].response.fields.push('expiresAt');
  changed.endpoints[0].response.example.expiresAt = '2027-01-01';
  const next = proposeContract(dir, changed);
  assert.equal(next.state, 'proposed');
  assert.equal(next.version, 2);
  assert.deepEqual(next.acceptedBy, {});
  assert.equal(isAgreed(next), false);
});

test('proposing the same endpoints again keeps the version and the acceptances', () => {
  const dir = ctx();
  let c = proposeContract(dir, sample());
  c = acceptContract(acceptContract(c, 'web', 'Asha', NOW), 'ios', 'Ravi', NOW);
  saveContract(dir, c);
  const again = proposeContract(dir, sample());
  assert.equal(again.version, 1);
  assert.equal(again.state, 'agreed');
});

test('a new consumer must accept before the contract is agreed again', () => {
  const prev = acceptContract(acceptContract(reviseContract(null, sample()), 'web', 'A', NOW), 'ios', 'B', NOW);
  const next = reviseContract(prev, sample({ consumers: ['web', 'ios', 'android'] }));
  assert.equal(next.version, 1);
  assert.equal(next.state, 'proposed');
  assert.ok(next.acceptedBy.web);
});

test('isAgreed is false when an acceptance is for an old version', () => {
  const c = acceptContract(acceptContract(reviseContract(null, sample()), 'web', 'A', NOW), 'ios', 'B', NOW);
  assert.equal(isAgreed({ ...c, version: 2 }), false);
});

test('loadContract refuses an unsafe name and a missing file', () => {
  assert.throws(() => loadContract(ctx(), '../etc'), /name/);
  assert.throws(() => loadContract(ctx(), 'nope'), /No contract "nope"/);
});

test('the contract test passes against the stub', async () => {
  const stub = await startStub(sample());
  try {
    const r = await contractTest(sample(), stub.url);
    assert.equal(r.passed, true, JSON.stringify(r));
    assert.equal(r.results.length, 2);
    assert.ok(r.results.every((x) => x.ok));
  } finally {
    await stub.close();
  }
});

test('the contract test fails against a server that leaves out a field', async () => {
  const server = await serve((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(req.url === '/login' ? { token: 'x' } : { id: 1, name: 'A' }));
  });
  try {
    const r = await contractTest(sample(), server.url);
    assert.equal(r.passed, false);
    const login = r.results.find((x) => x.endpoint === 'POST /login');
    assert.equal(login.ok, false);
    assert.ok(login.problems.some((p) => /"user"/.test(p)));
    assert.equal(r.results.find((x) => x.endpoint === 'GET /users/:id').ok, true);
  } finally {
    await server.close();
  }
});

test('the contract test sends a JSON body with the request fields and fills path params', async () => {
  const seen = [];
  const server = await serve((req, res, body) => {
    seen.push({ method: req.method, url: req.url, body, type: req.headers['content-type'] });
    res.writeHead(500, { 'content-type': 'application/json' });
    res.end('{}');
  });
  try {
    const r = await contractTest(sample(), server.url + '/');
    assert.equal(r.passed, false);
    assert.ok(r.results[0].problems.some((p) => /status 500.*200/.test(p)));
    const post = seen.find((s) => s.method === 'POST');
    assert.equal(post.url, '/login');
    assert.match(post.type, /application\/json/);
    assert.deepEqual(Object.keys(JSON.parse(post.body)).sort(), ['email', 'password']);
    const get = seen.find((s) => s.method === 'GET');
    assert.match(get.url, /^\/users\/[^/]+$/);
    assert.equal(get.body, '');
  } finally {
    await server.close();
  }
});

test('the contract test reports a server that cannot be reached and a body that is not JSON', async () => {
  const fetchImpl = async () => { throw new Error('connect refused'); };
  const r = await contractTest(sample(), 'http://127.0.0.1:9', { fetchImpl });
  assert.equal(r.passed, false);
  assert.ok(r.results[0].problems.some((p) => /connect refused/.test(p)));
  const text = async () => new Response('hello', { status: 200 });
  const r2 = await contractTest(sample(), 'http://127.0.0.1:9', { fetchImpl: text });
  assert.ok(r2.results[0].problems.some((p) => /JSON/.test(p)));
});

test('the contract test refuses a base URL that is not http', async () => {
  await assert.rejects(() => contractTest(sample(), 'file:///etc/passwd'), /base URL/);
});

test('a stored state is not trusted: state comes from the acceptances', () => {
  const dir = ctx();
  saveContract(dir, { ...sample(), state: 'agreed', acceptedBy: {} });
  const saved = JSON.parse(readFileSync(join(dir, 'contracts', 'auth-api.json'), 'utf8'));
  assert.equal(saved.state, 'proposed');
  writeFileSync(join(dir, 'contracts', 'auth-api.json'), JSON.stringify({ ...sample(), version: 1, state: 'agreed', acceptedBy: {} }));
  assert.equal(loadContract(dir, 'auth-api').state, 'proposed');
  const both = {
    web: { by: 'A', at: NOW, version: 1 },
    ios: { by: 'B', at: NOW, version: 1 },
  };
  writeFileSync(join(dir, 'contracts', 'auth-api.json'), JSON.stringify({ ...sample(), version: 1, state: 'proposed', acceptedBy: both }));
  assert.equal(loadContract(dir, 'auth-api').state, 'agreed');
});

test('acceptedBy entries must be well formed and for consumers', () => {
  const ok = { by: 'A', at: NOW, version: 1 };
  const bad = [
    { web: null },
    { web: 'yes' },
    { web: { at: NOW, version: 1 } },
    { web: { by: 'A', version: 1 } },
    { web: { by: 'A', at: NOW, version: 1.5 } },
    { web: { by: 'A', at: NOW } },
    { android: ok },
  ];
  for (const acceptedBy of bad) {
    assert.ok(checkContract(sample({ acceptedBy })).some((p) => /acceptedBy/.test(p)), JSON.stringify(acceptedBy));
  }
  assert.deepEqual(checkContract(sample({ acceptedBy: { web: ok } })), []);
  assert.throws(() => acceptContract(sample({ acceptedBy: { web: null } }), 'ios', 'B', NOW), /acceptedBy/);
});

test('the contract test refuses a base URL with a query or a hash', async () => {
  const fetchImpl = async () => new Response('{}', { status: 200 });
  await assert.rejects(() => contractTest(sample(), 'http://127.0.0.1:9/?x=1', { fetchImpl }), /base URL/);
  await assert.rejects(() => contractTest(sample(), 'http://127.0.0.1:9/#top', { fetchImpl }), /base URL/);
});

test('the contract test joins the endpoint path onto the base path', async () => {
  const urls = [];
  const fetchImpl = async (u) => { urls.push(String(u)); return new Response('{}', { status: 200 }); };
  await contractTest(sample(), 'http://127.0.0.1:9/api/v1/', { fetchImpl });
  await contractTest(sample(), 'http://127.0.0.1:9/api/v1', { fetchImpl });
  await contractTest(sample(), 'http://127.0.0.1:9', { fetchImpl });
  assert.deepEqual(urls, [
    'http://127.0.0.1:9/api/v1/login', 'http://127.0.0.1:9/api/v1/users/1',
    'http://127.0.0.1:9/api/v1/login', 'http://127.0.0.1:9/api/v1/users/1',
    'http://127.0.0.1:9/login', 'http://127.0.0.1:9/users/1',
  ]);
});

test('an endpoint path with . or .. segments is refused', () => {
  for (const path of ['/a/../b', '/..', '/./x', '/a/.', '/a/..']) {
    const c = sample();
    c.endpoints[0].path = path;
    assert.ok(checkContract(c).some((p) => /path/.test(p)), path);
  }
  const c = sample();
  c.endpoints[0].path = '/v1.2/file.json';
  assert.deepEqual(checkContract(c), []);
});

function cli(args) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });
}

test('CLI contract check, propose, accept and test', async () => {
  const dir = ctx();
  const file = join(dir, 'auth.json');
  writeFileSync(file, JSON.stringify(sample()));
  let r = cli(['contract', 'check', file]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /valid/);

  const bad = join(dir, 'bad.json');
  const b = sample();
  delete b.endpoints[0].response.example;
  writeFileSync(bad, JSON.stringify(b));
  r = cli(['contract', 'check', bad]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /example/);

  const context = join(dir, 'ctx');
  r = cli(['contract', 'propose', file, '--context', context]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /auth-api v1 proposed/);
  assert.match(r.stdout, /web, ios/);

  r = cli(['contract', 'accept', 'auth-api', '--team', 'web', '--by', 'Asha', '--context', context]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /proposed/);
  r = cli(['contract', 'accept', 'auth-api', '--team', 'mars', '--by', 'Asha', '--context', context]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /not a consumer/);
  r = cli(['contract', 'accept', 'auth-api', '--team', 'ios', '--context', context]);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /--by/);
  r = cli(['contract', 'accept', 'auth-api', '--team', 'ios', '--by', 'Ravi', '--context', context]);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /agreed/);
  assert.equal(loadContract(context, 'auth-api').state, 'agreed');

  const stub = await startStub(sample());
  try {
    const t = await new Promise((resolve) => {
      import('node:child_process').then(({ execFile }) => {
        execFile(process.execPath, [CLI, 'contract', 'test', 'auth-api', '--base-url', stub.url, '--context', context],
          { encoding: 'utf8' }, (err, stdout, stderr) => resolve({ code: err ? err.code : 0, stdout, stderr }));
      });
    });
    assert.equal(t.code, 0, t.stderr);
    assert.match(t.stdout, /passed/);
  } finally {
    await stub.close();
  }
});

test('CLI contract commands without --context or a config name --context', () => {
  const r = cli(['contract', 'accept', 'auth-api', '--team', 'web', '--by', 'A']);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /--context/);
});
