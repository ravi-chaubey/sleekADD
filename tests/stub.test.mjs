import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startStub, matchPath } from '../scripts/lib/stub.mjs';
import { proposeContract } from '../scripts/lib/contract.mjs';

const CLI = fileURLToPath(new URL('../scripts/cli.mjs', import.meta.url));

function sample() {
  return {
    name: 'auth-api', provider: 'backend', consumers: ['web'],
    endpoints: [
      {
        method: 'POST', path: '/login', request: { fields: ['email', 'password'] },
        response: { status: 201, fields: ['token'], example: { token: 'abc' } },
      },
      { method: 'GET', path: '/users/:id', response: { status: 200, fields: ['id'], example: { id: 7 } } },
    ],
  };
}

async function withStub(fn) {
  const stub = await startStub(sample());
  try { await fn(stub); } finally { await stub.close(); }
}

test('the stub returns the example for a known path', () => withStub(async (stub) => {
  const res = await fetch(stub.url + '/login', { method: 'POST', body: '{"email":"a"}', headers: { 'content-type': 'application/json' } });
  assert.equal(res.status, 201);
  assert.match(res.headers.get('content-type'), /application\/json/);
  assert.deepEqual(await res.json(), { token: 'abc' });
}));

test('the stub returns 404 JSON for an unknown path', () => withStub(async (stub) => {
  const res = await fetch(stub.url + '/nope');
  assert.equal(res.status, 404);
  const body = await res.json();
  assert.equal(typeof body.error, 'string');
}));

test('the stub matches path params and ignores the query string', () => withStub(async (stub) => {
  const res = await fetch(stub.url + '/users/42?x=1');
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { id: 7 });
  assert.equal((await fetch(stub.url + '/users/42/extra')).status, 404);
  assert.equal((await fetch(stub.url + '/users/')).status, 404);
}));

test('the stub refuses a wrong method on a known path', () => withStub(async (stub) => {
  const res = await fetch(stub.url + '/login');
  assert.equal(res.status, 405);
  assert.equal(typeof (await res.json()).error, 'string');
}));

test('the stub answers a browser preflight so web clients can call it', () => withStub(async (stub) => {
  const res = await fetch(stub.url + '/login', { method: 'OPTIONS' });
  assert.equal(res.status, 204);
  assert.equal(res.headers.get('access-control-allow-origin'), '*');
}));

test('the stub binds to 127.0.0.1 and refuses other hosts', async () => {
  await withStub(async (stub) => assert.match(stub.url, /^http:\/\/127\.0\.0\.1:\d+$/));
  await assert.rejects(() => startStub(sample(), { host: '0.0.0.0' }), /127\.0\.0\.1/);
});

test('the stub refuses an invalid contract', async () => {
  const c = sample();
  delete c.endpoints[0].response.example;
  await assert.rejects(() => startStub(c), /example/);
});

test('matchPath matches one segment per param', () => {
  assert.equal(matchPath('/users/:id', '/users/1'), true);
  assert.equal(matchPath('/users/:id/posts/:post', '/users/1/posts/2'), true);
  assert.equal(matchPath('/users/:id', '/users'), false);
  assert.equal(matchPath('/users/:id', '/users/1/2'), false);
  assert.equal(matchPath('/a', '/b'), false);
  assert.equal(matchPath('/a', '/a/'), true);
});

test('CLI stub serve prints the URL and serves until killed', async () => {
  const context = mkdtempSync(join(tmpdir(), 'sleekadd-stub-'));
  proposeContract(context, sample());
  const child = spawn(process.execPath, [CLI, 'stub', 'serve', 'auth-api', '--context', context, '--port', '0']);
  try {
    const url = await new Promise((resolve, reject) => {
      let out = '';
      child.stdout.on('data', (d) => {
        out += d;
        const m = out.match(/http:\/\/127\.0\.0\.1:\d+/);
        if (m) resolve(m[0]);
      });
      child.on('exit', (code) => reject(new Error(`exited ${code}`)));
    });
    const res = await fetch(url + '/users/5');
    assert.deepEqual(await res.json(), { id: 7 });
  } finally {
    child.kill();
  }
});
