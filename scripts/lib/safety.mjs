// Checks that run before anything is written to the context branch (spec section 8, rule 4).
// Secret detection reduces risk. It does not guarantee that no secret passes.
import { posix, win32 } from 'node:path';
import { SleekError } from './errors.mjs';

export const MAX_FILE_BYTES = 200 * 1024;
export const ALLOWED_EXTENSIONS = Object.freeze(['.md', '.json']);

const PLACEHOLDER = /^(?:<.*|\$\{.*|\$[A-Z_]+.*|process\.env\..*|env\(.*|os\.environ.*|\*+|x+|\.+|(?:your|my|example|changeme|redacted)[-_a-z]*)$/i;

const PATTERNS = [
  { kind: 'private key', re: /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/g },
  { kind: 'AWS access key id', re: /\b(?:AKIA|ASIA|ABIA|ACCA)[0-9A-Z]{16}\b/g },
  { kind: 'GitHub token', re: /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{22,})\b/g },
  { kind: 'Slack token', re: /\bxox[abposr]-[A-Za-z0-9-]{10,}/g },
  { kind: 'Slack webhook', re: /https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9/]{20,}/g },
  { kind: 'JWT', re: /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g },
  {
    kind: 'secret assignment',
    // The keyword comes first and the name tail is bounded, so long text cannot cause slow backtracking.
    re: /(?:password|passwd|secret|token|api[_-]?key)[A-Za-z0-9_.-]{0,40}["']?[ \t]{0,8}[:=][ \t]{0,8}["'`]?([^\s"'`,;]{16,256})/gi,
    value: 1,
  },
];

function mask(s) {
  return s.length <= 6 ? '***' : `${s.slice(0, 4)}***`;
}

function lineOf(text, index) {
  let n = 1;
  for (let i = 0; i < index; i++) if (text.charCodeAt(i) === 10) n++;
  return n;
}

/** Find likely secrets. Returns [{ kind, line, match }]; match is masked and never holds the full secret. */
export function scanText(text) {
  const s = String(text ?? '');
  const findings = [];
  for (const { kind, re, value } of PATTERNS) {
    re.lastIndex = 0;
    for (const m of s.matchAll(re)) {
      if (value !== undefined && PLACEHOLDER.test(m[value])) continue;
      findings.push({ kind, line: lineOf(s, m.index), match: mask(m[0]) });
    }
  }
  return findings.sort((a, b) => a.line - b.line);
}

/** Problems with a path inside the context folder. An empty list means the path is fine. */
export function checkPath(p) {
  if (typeof p !== 'string' || p === '') return ['path is empty'];
  const shown = JSON.stringify(p);
  if (p.includes('\0') || p.includes('\\')) return [`${shown}: use forward slashes only`];
  if (posix.isAbsolute(p) || win32.isAbsolute(p) || /^[A-Za-z]:/.test(p)) return [`${shown}: must be a relative path`];
  const parts = p.split('/');
  if (parts.includes('..')) return [`${shown}: must not contain ".."`];
  if (posix.normalize(p) !== p || parts.includes('.') || parts.includes('')) {
    return [`${shown}: must be a plain relative path inside the context folder`];
  }
  if (parts[0].startsWith('.git') || parts.includes('.git')) return [`${shown}: must not be inside .git`];
  return [];
}

function extensionProblem(p) {
  const ext = posix.extname(p).toLowerCase();
  return ALLOWED_EXTENSIONS.includes(ext) ? null : `${p}: only .md and .json files are allowed`;
}

/**
 * Check files before they go to the context branch. files: [{ path, content }].
 * Throws SleekError listing every problem. Returns true when all files are fine.
 */
export function checkFiles(files, { maxBytes = MAX_FILE_BYTES } = {}) {
  if (!Array.isArray(files)) throw new SleekError('files must be a list');
  const problems = [];
  for (const f of files) {
    const p = f && f.path;
    const pathProblems = checkPath(p);
    if (pathProblems.length) { problems.push(...pathProblems); continue; }
    const ext = extensionProblem(p);
    if (ext) { problems.push(ext); continue; }
    const content = f.content ?? '';
    const bytes = Buffer.isBuffer(content) ? content.length : Buffer.byteLength(String(content));
    if (bytes > maxBytes) {
      problems.push(`${p}: ${Math.ceil(bytes / 1024)} KB is over the ${Math.round(maxBytes / 1024)} KB limit`);
      continue;
    }
    const found = scanText(Buffer.isBuffer(content) ? content.toString('utf8') : content);
    if (found.length) {
      problems.push(`${p}: ${found.map((x) => `line ${x.line}: likely ${x.kind}`).join('; ')}`);
    }
  }
  if (problems.length) {
    throw new SleekError(`Refused to save:\n- ${problems.join('\n- ')}`, { code: 'UNSAFE_FILES', details: problems });
  }
  return true;
}

/** A team writes only in its own teams/<team>/ folder. Shared folders (plan, decisions, ...) are allowed. */
export function checkTeamWrite(files, team) {
  const problems = [];
  for (const f of files) {
    const parts = String(f && f.path).split('/');
    if (parts[0] === 'teams' && parts[1] !== team) {
      problems.push(`${f.path}: team "${team}" may write only in teams/${team}/`);
    }
  }
  if (problems.length) {
    throw new SleekError(`Refused to save:\n- ${problems.join('\n- ')}`, { code: 'TEAM_FOLDER', details: problems });
  }
  return true;
}
