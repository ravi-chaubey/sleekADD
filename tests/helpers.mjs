// Shared test helpers for task 4B. Not a test file itself.
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';

export function tmpContext() {
  return mkdtempSync(join(tmpdir(), 'sleekadd-ctx-'));
}

export function writeText(dir, rel, text) {
  const file = join(dir, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  return file;
}

export function writeJson(dir, rel, value) {
  return writeText(dir, rel, JSON.stringify(value, null, 2) + '\n');
}

export const T0 = '2026-01-01T00:00:00.000Z';

/** A complete task that is ready to build. */
export function makeTask(overrides = {}) {
  return {
    id: 't1',
    title: 'Login page',
    milestone: 'm1',
    team: 'web',
    owner: 'Asha',
    result: 'A person can log in with email and password',
    risk: 'low',
    dependsOn: [],
    files: ['src/login/'],
    doneCriteria: [{ id: 'd1', text: 'A person can log in' }],
    qa: [{
      id: 'q1', criterion: 'd1', steps: 'Open /login and sign in', expected: 'The home page shows',
      type: 'manual', result: 'not run', evidence: null, ranBy: null, commit: null,
    }],
    state: 'planned',
    blocked: null,
    approvals: [],
    branch: null,
    commit: null,
    pr: null,
    history: [{ state: 'planned', at: T0, by: 'Planner' }],
    ...overrides,
  };
}

export function planOf(tasks, contracts = {}, milestones = []) {
  return { goal: 'Ship login', milestones, tasks, contracts };
}

export function config(overrides = {}) {
  return {
    teams: [{ id: 'web', name: 'Web', paths: ['src/'] }, { id: 'api', name: 'API', paths: ['server/'] }],
    riskAreas: [{ name: 'auth', paths: ['src/auth/'] }],
    approvers: { design: '', highRisk: 'Ravi', release: '' },
    ...overrides,
  };
}
