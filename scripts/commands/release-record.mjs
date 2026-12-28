import { recordRelease } from '../lib/metrics.mjs';
import { contextFrom, need, maybe, configOrNull, rebuildBoard } from './_common.mjs';

export function run({ flags, repo, out }) {
  const dir = contextFrom(flags, repo);
  const config = configOrNull(repo);
  const r = recordRelease(dir, {
    id: need(flags, 'id'), result: need(flags, 'result'), by: need(flags, 'by'),
    version: maybe(flags, 'version'), notes: maybe(flags, 'notes'), at: maybe(flags, 'at'),
  });
  rebuildBoard(dir, config);
  out(`Release ${r.id} recorded: ${r.result}${r.version ? `, version ${r.version}` : ''}. BOARD.md is updated.`);
  return 0;
}
