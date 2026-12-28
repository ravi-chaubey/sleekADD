import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFrontMatter, formatFrontMatter } from '../scripts/lib/frontmatter.mjs';

test('front matter round trips every allowed value type', () => {
  const data = {
    id: '2026-01-01-retry-login',
    count: 3,
    ratio: -1.5,
    share: true,
    off: false,
    approvedBy: null,
    area: ['src/auth/', 'a, b', 'x: y'],
    empty: [],
    colon: 'key: value # not a comment',
    quoted: 'say "hi"',
    looksTrue: 'true',
    looksNumber: '42',
    blank: '',
    multi: 'line one\nline two',
  };
  const text = formatFrontMatter(data, '## What\n\nBody text.\n');
  assert.ok(text.startsWith('---\n'));
  const back = parseFrontMatter(text);
  assert.deepEqual(back.data, data);
  assert.equal(back.body, '## What\n\nBody text.\n');
});

test('plain values are written without quotes', () => {
  const text = formatFrontMatter({ team: 'web', list: ['a', 'b'] }, '');
  assert.equal(text, '---\nteam: web\nlist: [a, b]\n---\n');
});

test('text without front matter gives empty data and the whole body', () => {
  assert.deepEqual(parseFrontMatter('# Title\n\nText\n'), { data: {}, body: '# Title\n\nText\n' });
});

test('CRLF line ends are read', () => {
  const { data, body } = parseFrontMatter('---\r\nteam: web\r\nn: 2\r\n---\r\nBody\r\n');
  assert.deepEqual(data, { team: 'web', n: 2 });
  assert.equal(body, 'Body\r\n');
});

test('nested objects and unsafe keys are refused', () => {
  assert.throws(() => formatFrontMatter({ a: { b: 1 } }, ''), /a: .*not allowed/);
  assert.throws(() => formatFrontMatter({ list: [1, 2] }, ''), /list of strings/);
  assert.throws(() => formatFrontMatter({ 'bad key': 'x' }, ''), /key/);
});

test('an unclosed front matter block is refused', () => {
  assert.throws(() => parseFrontMatter('---\nteam: web\n'), /not closed/);
});

test('same input gives the same output', () => {
  const d = { b: 'x', a: ['1'] };
  assert.equal(formatFrontMatter(d, 'z'), formatFrontMatter({ ...d }, 'z'));
});
