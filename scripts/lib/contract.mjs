// API contracts between teams (spec section 26). A provider team writes the contract first,
// the consumer teams accept it, and everyone builds in parallel against a stub.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { SleekError } from './errors.mjs';

export const CONTRACTS_DIR = 'contracts';
export const METHODS = Object.freeze(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']);
const SAFE_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const SAFE_PATH = /^\/[A-Za-z0-9._~:/-]*$/;
const STATES = ['proposed', 'agreed'];

function isObject(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function contractError(problems) {
  const list = Array.isArray(problems) ? problems : [problems];
  return new SleekError(`Contract problems:\n- ${list.join('\n- ')}`, { code: 'CONTRACT_INVALID', details: list });
}

function isStringList(v) {
  return Array.isArray(v) && v.every((x) => typeof x === 'string' && x.trim());
}

/** "POST /login" */
export function endpointKey(e) {
  return `${e.method} ${e.path}`;
}

/** List every problem in a contract. An empty list means the contract is valid. */
export function checkContract(contract) {
  if (!isObject(contract)) return ['contract must be a JSON object'];
  const c = contract;
  const p = [];
  if (typeof c.name !== 'string' || !SAFE_ID.test(c.name)) {
    p.push(`name ${JSON.stringify(c.name)} must be lower case letters, digits and dashes (max 40)`);
  }
  if (typeof c.provider !== 'string' || !SAFE_ID.test(c.provider)) p.push('provider must be a team id');
  if (!Array.isArray(c.consumers) || c.consumers.length === 0) {
    p.push('consumers must list at least one team id');
  } else {
    const seen = new Set();
    for (const t of c.consumers) {
      if (typeof t !== 'string' || !SAFE_ID.test(t)) p.push(`consumer ${JSON.stringify(t)} must be a team id`);
      else if (seen.has(t)) p.push(`duplicate consumer "${t}"`);
      seen.add(t);
    }
  }
  if (c.version !== undefined && (!Number.isInteger(c.version) || c.version < 1)) p.push('version must be a positive whole number');
  if (c.state !== undefined && !STATES.includes(c.state)) p.push(`state must be one of ${STATES.join(', ')}`);
  if (c.acceptedBy !== undefined) {
    if (!isObject(c.acceptedBy)) {
      p.push('acceptedBy must be an object');
    } else {
      const consumers = Array.isArray(c.consumers) ? c.consumers : [];
      for (const [team, a] of Object.entries(c.acceptedBy)) {
        const at = `acceptedBy.${JSON.stringify(team)}`;
        if (!consumers.includes(team)) p.push(`${at}: team is not in consumers`);
        if (!isObject(a)) { p.push(`${at} must be an object with by, at and version`); continue; }
        if (typeof a.by !== 'string' || !a.by.trim()) p.push(`${at}.by must be a name`);
        if (typeof a.at !== 'string' || !a.at.trim()) p.push(`${at}.at must be a time`);
        if (!Number.isInteger(a.version) || a.version < 1) p.push(`${at}.version must be a positive whole number`);
      }
    }
  }
  if (!Array.isArray(c.endpoints) || c.endpoints.length === 0) {
    p.push('endpoints must list at least one endpoint');
    return p;
  }
  const keys = new Set();
  c.endpoints.forEach((e, i) => {
    const at = `endpoints[${i}]`;
    if (!isObject(e)) { p.push(`${at} must be an object`); return; }
    if (!METHODS.includes(e.method)) p.push(`${at}.method must be one of ${METHODS.join(', ')}`);
    if (typeof e.path !== 'string' || !SAFE_PATH.test(e.path)) {
      p.push(`${at}.path must start with "/" and hold no spaces or query string`);
    } else if (e.path.split('/').some((seg) => seg === '.' || seg === '..')) {
      p.push(`${at}.path must not hold "." or ".." segments`);
    }
    const key = endpointKey(e);
    if (keys.has(key)) p.push(`duplicate endpoint ${key}`);
    keys.add(key);
    if (e.request !== undefined && (!isObject(e.request) || (e.request.fields !== undefined && !isStringList(e.request.fields)))) {
      p.push(`${at}.request.fields must be a list of field names`);
    }
    const r = e.response;
    if (!isObject(r)) { p.push(`${at}.response is required`); return; }
    if (!Number.isInteger(r.status) || r.status < 100 || r.status > 599) p.push(`${at}.response.status must be an HTTP status`);
    if (!isStringList(r.fields)) p.push(`${at}.response.fields must be a list of field names`);
    if (!isObject(r.example)) {
      p.push(`${at}.response.example is required: one example response object`);
    } else if (isStringList(r.fields)) {
      for (const f of r.fields) {
        if (!Object.hasOwn(r.example, f)) p.push(`${at}.response.example has no field "${f}"`);
      }
    }
  });
  return p;
}

function assertValid(contract) {
  const problems = checkContract(contract);
  if (problems.length) throw contractError(problems);
}

/**
 * The contract with keys in a fixed order, so the same input gives the same file.
 * The state always comes from the acceptances; a stored state is ignored.
 */
function normalize(c) {
  const acceptedBy = {};
  for (const team of Object.keys(c.acceptedBy || {}).sort()) {
    const a = c.acceptedBy[team];
    acceptedBy[team] = { by: a.by, at: a.at, version: a.version };
  }
  const out = {
    name: c.name,
    provider: c.provider,
    consumers: [...c.consumers],
    version: c.version ?? 1,
    state: 'proposed',
    acceptedBy,
    endpoints: c.endpoints.map(normalizeEndpoint),
  };
  out.state = isAgreed(out) ? 'agreed' : 'proposed';
  return out;
}

function normalizeEndpoint(e) {
  const out = { method: e.method, path: e.path };
  if (e.request !== undefined) out.request = { fields: [...(e.request.fields || [])] };
  out.response = { status: e.response.status, fields: [...e.response.fields], example: structuredClone(e.response.example) };
  return out;
}

/** JSON with object keys sorted at every level. Used only to compare. */
function canonical(v) {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (isObject(v)) return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
  return JSON.stringify(v);
}

/** True when every consumer accepted the current version. */
export function isAgreed(contract) {
  if (!isObject(contract) || !Array.isArray(contract.consumers) || contract.consumers.length === 0) return false;
  const acc = contract.acceptedBy || {};
  return contract.consumers.every((t) => isObject(acc[t]) && acc[t].version === contract.version);
}

function withState(c) {
  return { ...c, state: isAgreed(c) ? 'agreed' : 'proposed' };
}

/** Consumers that still have to accept the current version. */
export function waitingFor(contract) {
  const acc = contract.acceptedBy || {};
  return contract.consumers.filter((t) => !(isObject(acc[t]) && acc[t].version === contract.version));
}

/**
 * Make the next version of a contract from the previous one (or null) and a new draft.
 * A change to endpoints raises the version and clears every acceptance. Otherwise the version and the
 * acceptances of teams that are still consumers stay.
 */
export function reviseContract(previous, next) {
  assertValid(next);
  const draft = normalize({ ...next, acceptedBy: {} });
  if (!previous) return withState({ ...draft, version: 1, acceptedBy: {} });
  const prev = normalize(previous);
  if (canonical(prev.endpoints) !== canonical(draft.endpoints)) {
    return { ...draft, version: prev.version + 1, state: 'proposed', acceptedBy: {} };
  }
  const acceptedBy = {};
  for (const t of draft.consumers) {
    if (prev.acceptedBy[t]?.version === prev.version) acceptedBy[t] = prev.acceptedBy[t];
  }
  return withState({ ...draft, version: prev.version, acceptedBy });
}

function contractFile(contextDir, name) {
  if (typeof name !== 'string' || !SAFE_ID.test(name)) {
    throw new SleekError(`Contract name ${JSON.stringify(name)} must be lower case letters, digits and dashes`, { code: 'CONTRACT_INVALID' });
  }
  return join(contextDir, CONTRACTS_DIR, `${name}.json`);
}

/** Read and check contracts/<name>.json. */
export function loadContract(contextDir, name) {
  const file = contractFile(contextDir, name);
  if (!existsSync(file)) throw new SleekError(`No contract "${name}" in ${join(contextDir, CONTRACTS_DIR)}`, { code: 'CONTRACT_MISSING' });
  let raw;
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) {
    throw new SleekError(`${CONTRACTS_DIR}/${name}.json is not valid JSON: ${e.message}`, { code: 'CONTRACT_INVALID' });
  }
  assertValid(raw);
  if (raw.name !== name) throw contractError(`file ${name}.json holds contract "${raw.name}"`);
  return normalize(raw);
}

/** Check and write contracts/<name>.json with stable key order. Returns the path. */
export function saveContract(contextDir, contract) {
  assertValid(contract);
  const file = contractFile(contextDir, contract.name);
  mkdirSync(join(contextDir, CONTRACTS_DIR), { recursive: true });
  writeFileSync(file, JSON.stringify(normalize(contract), null, 2) + '\n');
  return file;
}

/** Write a new or changed contract. Returns the saved contract. */
export function proposeContract(contextDir, contract) {
  assertValid(contract);
  const file = contractFile(contextDir, contract.name);
  const previous = existsSync(file) ? loadContract(contextDir, contract.name) : null;
  const next = reviseContract(previous, contract);
  saveContract(contextDir, next);
  return next;
}

/** Record that a consumer team accepts the current version. Returns a new contract; the input is not changed. */
export function acceptContract(contract, team, by, now = new Date()) {
  assertValid(contract);
  const c = normalize(contract);
  if (typeof by !== 'string' || !by.trim()) throw new SleekError('Accept needs the name of the person who accepts', { code: 'CONTRACT_ACCEPT' });
  if (!c.consumers.includes(team)) {
    throw new SleekError(`Team ${JSON.stringify(team)} is not a consumer of "${c.name}" (consumers: ${c.consumers.join(', ')})`, { code: 'CONTRACT_ACCEPT' });
  }
  const at = now instanceof Date ? now.toISOString() : String(now);
  return withState({ ...c, acceptedBy: { ...c.acceptedBy, [team]: { by: by.trim(), at, version: c.version } } });
}

function fillPath(path) {
  return path.split('/').map((s) => (s.startsWith(':') ? '1' : s)).join('/');
}

/** Call the real API and check that each endpoint returns the status and fields in the contract. */
export async function contractTest(contract, baseUrl, { fetchImpl = fetch } = {}) {
  assertValid(contract);
  let base;
  try {
    base = new URL(baseUrl);
  } catch {
    base = null;
  }
  if (!base || !['http:', 'https:'].includes(base.protocol)) {
    throw new SleekError(`The base URL must be an http or https address (found ${JSON.stringify(baseUrl)})`, { code: 'CONTRACT_TEST' });
  }
  if (base.search || base.hash || /[?#]/.test(String(baseUrl))) {
    throw new SleekError(`The base URL must not hold a query or a hash (found ${JSON.stringify(baseUrl)})`, { code: 'CONTRACT_TEST' });
  }
  const basePath = base.pathname.replace(/\/+$/, '');
  const urlFor = (path) => {
    const u = new URL(base.href);
    u.pathname = basePath + fillPath(path);
    return u.href;
  };
  const results = [];
  for (const e of contract.endpoints) {
    const problems = [];
    const init = { method: e.method, headers: { accept: 'application/json' } };
    if (e.method !== 'GET' && e.method !== 'HEAD') {
      const body = {};
      for (const f of e.request?.fields || []) body[f] = `example-${f}`;
      init.body = JSON.stringify(body);
      init.headers['content-type'] = 'application/json';
    }
    try {
      const res = await fetchImpl(urlFor(e.path), init);
      if (res.status !== e.response.status) problems.push(`status ${res.status}, expected ${e.response.status}`);
      if (e.response.fields.length) {
        const text = await res.text();
        let json;
        try {
          json = JSON.parse(text);
        } catch {
          json = undefined;
        }
        if (!isObject(json)) problems.push('body is not a JSON object');
        else for (const f of e.response.fields) if (!Object.hasOwn(json, f)) problems.push(`body has no field "${f}"`);
      }
    } catch (err) {
      problems.push(`request failed: ${err && err.message ? err.message : err}`);
    }
    results.push({ endpoint: endpointKey(e), ok: problems.length === 0, problems });
  }
  return { passed: results.every((r) => r.ok), results };
}
