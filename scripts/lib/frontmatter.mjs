// Front matter for Markdown files: a small, strict subset of YAML.
// Values are strings, numbers, booleans, null or flat lists of strings.
import { SleekError } from './errors.mjs';

const KEY = /^[A-Za-z][A-Za-z0-9_-]*$/;
const PLAIN = /^[A-Za-z0-9_./@+-](?:[A-Za-z0-9_./@+ ()-]*[A-Za-z0-9_./@+)-])?$/;
const NUMBER = /^-?\d+(?:\.\d+)?$/;
const RESERVED = new Set(['true', 'false', 'null', '~']);
const BLOCK = /^---\r?\n(?:([\s\S]*?)\r?\n)?---(?:\r?\n|$)/;

function isPlain(s) {
  return PLAIN.test(s) && !RESERVED.has(s) && !NUMBER.test(s);
}

function formatString(s) {
  return isPlain(s) ? s : JSON.stringify(s);
}

function formatValue(key, v) {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'boolean') return String(v);
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw new SleekError(`front matter ${key}: number must be finite`);
    return String(v);
  }
  if (typeof v === 'string') return formatString(v);
  if (Array.isArray(v)) {
    if (v.some((x) => typeof x !== 'string')) throw new SleekError(`front matter ${key}: must be a list of strings`);
    return `[${v.map(formatString).join(', ')}]`;
  }
  throw new SleekError(`front matter ${key}: objects are not allowed`);
}

/** Make Markdown text with front matter. Keys keep the order of `data`. */
export function formatFrontMatter(data, body = '') {
  const lines = [];
  for (const [k, v] of Object.entries(data || {})) {
    if (!KEY.test(k)) throw new SleekError(`front matter key ${JSON.stringify(k)} must be letters, digits, "_" or "-"`);
    lines.push(`${k}: ${formatValue(k, v)}`);
  }
  return `---\n${lines.length ? lines.join('\n') + '\n' : ''}---\n${body}`;
}

function readQuoted(s, i) {
  // s[i] is '"'. Returns [value, nextIndex].
  let j = i + 1;
  while (j < s.length) {
    if (s[j] === '\\') { j += 2; continue; }
    if (s[j] === '"') break;
    j++;
  }
  if (j >= s.length) throw new SleekError(`front matter: unclosed quote in ${s}`);
  return [JSON.parse(s.slice(i, j + 1)), j + 1];
}

function parseList(raw) {
  const inner = raw.slice(1, -1).trim();
  if (!inner) return [];
  const items = [];
  let i = 0;
  while (i <= inner.length) {
    while (inner[i] === ' ') i++;
    let item;
    if (inner[i] === '"') {
      [item, i] = readQuoted(inner, i);
      while (inner[i] === ' ') i++;
    } else {
      const end = inner.indexOf(',', i);
      const stop = end === -1 ? inner.length : end;
      item = inner.slice(i, stop).trim();
      i = stop;
    }
    items.push(item);
    if (i >= inner.length) break;
    if (inner[i] !== ',') throw new SleekError(`front matter: bad list ${raw}`);
    i++;
  }
  return items;
}

function parseValue(raw) {
  const s = raw.trim();
  if (s.startsWith('"')) {
    const [v, end] = readQuoted(s, 0);
    if (end !== s.length) throw new SleekError(`front matter: text after the closing quote in ${s}`);
    return v;
  }
  if (s.length >= 2 && s.startsWith("'") && s.endsWith("'")) return s.slice(1, -1).replace(/''/g, "'");
  if (s.startsWith('[') && s.endsWith(']')) return parseList(s);
  if (s === 'true') return true;
  if (s === 'false') return false;
  if (s === 'null' || s === '~') return null;
  if (NUMBER.test(s)) return Number(s);
  return s;
}

/** Read front matter. Text without a front matter block gives `{ data: {}, body: text }`. */
export function parseFrontMatter(text) {
  const src = String(text ?? '');
  if (!/^---\r?\n/.test(src)) return { data: {}, body: src };
  const m = BLOCK.exec(src);
  if (!m) throw new SleekError('front matter block is not closed with "---"');
  const data = {};
  for (const line of (m[1] || '').split(/\r?\n/)) {
    if (!line.trim() || line.trimStart().startsWith('#')) continue;
    const colon = line.indexOf(':');
    const key = colon === -1 ? '' : line.slice(0, colon).trim();
    if (!KEY.test(key)) throw new SleekError(`front matter: bad line ${JSON.stringify(line)}`);
    data[key] = parseValue(line.slice(colon + 1));
  }
  return { data, body: src.slice(m[0].length) };
}
