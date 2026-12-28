import { contextFrom, configOrNull, rebuildBoard } from './_common.mjs';

export function run({ flags, repo, out }) {
  const file = rebuildBoard(contextFrom(flags, repo), configOrNull(repo));
  out(`Wrote ${file}`);
  return 0;
}
