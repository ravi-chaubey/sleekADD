import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildBoardData, renderHtml } from '../lib/board.mjs';
import { contextFrom, need, configOrNull, contextCommit } from './_common.mjs';

export function run({ flags, repo, out }) {
  const dir = contextFrom(flags, repo);
  const file = resolve(need(flags, 'out'));
  const data = buildBoardData(dir, { now: new Date(), commit: contextCommit(dir), config: configOrNull(repo) });
  writeFileSync(file, renderHtml(data));
  out(`Wrote ${file}`);
  return 0;
}
