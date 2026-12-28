// A local stub API that serves a contract's example responses, so client teams can build at once.
import { createServer } from 'node:http';
import { checkContract, endpointKey } from './contract.mjs';
import { SleekError } from './errors.mjs';

const LOOPBACK = ['127.0.0.1', 'localhost', '::1'];
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS',
  'access-control-allow-headers': '*',
};

function segments(path) {
  return path.split('/').filter(Boolean);
}

/** True when a request path fits a contract path. ":name" fits any one segment. */
export function matchPath(pattern, path) {
  const a = segments(pattern);
  const b = segments(path);
  if (a.length !== b.length) return false;
  return a.every((s, i) => (s.startsWith(':') ? b[i].length > 0 : s === b[i]));
}

function send(res, status, body) {
  const headers = { ...CORS };
  if (body === undefined || status === 204 || status === 304) {
    res.writeHead(status, headers);
    res.end();
    return;
  }
  res.writeHead(status, { ...headers, 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

/** Start the stub on 127.0.0.1. Returns { url, port, close() }. */
export async function startStub(contract, { port = 0, host = '127.0.0.1' } = {}) {
  const problems = checkContract(contract);
  if (problems.length) throw new SleekError(`Contract problems:\n- ${problems.join('\n- ')}`, { code: 'CONTRACT_INVALID', details: problems });
  if (!LOOPBACK.includes(host)) {
    throw new SleekError(`The stub listens only on this computer (127.0.0.1), not on ${JSON.stringify(host)}`, { code: 'STUB_HOST' });
  }
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new SleekError(`Port ${JSON.stringify(port)} is not valid`, { code: 'STUB_PORT' });
  const endpoints = contract.endpoints;
  const server = createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      const path = (req.url || '/').split('?')[0];
      const matches = endpoints.filter((e) => matchPath(e.path, path));
      if (matches.length === 0) return send(res, 404, { error: `No endpoint ${req.method} ${path} in contract "${contract.name}"` });
      const hit = matches.find((e) => e.method === req.method);
      if (hit) return send(res, hit.response.status, req.method === 'HEAD' ? undefined : hit.response.example);
      if (req.method === 'OPTIONS') return send(res, 204);
      return send(res, 405, { error: `${req.method} ${path} is not in contract "${contract.name}" (use ${matches.map(endpointKey).join(', ')})` });
    });
  });
  const bindHost = host === 'localhost' ? '127.0.0.1' : host;
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, bindHost, () => { server.off('error', reject); resolve(); });
  });
  const actual = server.address().port;
  const shown = bindHost.includes(':') ? `[${bindHost}]` : bindHost;
  return {
    url: `http://${shown}:${actual}`,
    port: actual,
    close: () => new Promise((resolve) => { server.closeAllConnections?.(); server.close(() => resolve()); }),
  };
}
