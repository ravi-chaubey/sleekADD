import { confirmDaily } from '../lib/daily.mjs';
import { contextFrom, need, arg } from './_common.mjs';

export function run({ args, flags, repo, out }) {
  const dir = contextFrom(flags, repo);
  const path = arg(args, 'a daily plan path (teams/<team>/daily/<date>.md)');
  const data = confirmDaily(dir, path, need(flags, 'by'));
  out(`Daily plan confirmed by ${data.confirmedBy}: ${path}. sleekADD sends no message; the lead tells the team.`);
  return 0;
}
