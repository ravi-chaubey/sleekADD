import { approveLesson } from '../lib/lessons.mjs';
import { contextFrom, need, arg, configOrNull, rebuildBoard, shareChange } from './_common.mjs';

export function run({ args, flags, repo, out }) {
  const dir = contextFrom(flags, repo);
  const config = configOrNull(repo);
  const path = arg(args, 'a lesson path (teams/<team>/lessons/<file>.md)');
  const data = approveLesson(dir, path, need(flags, 'by'));
  rebuildBoard(dir, config);
  out(`Lesson approved by ${data.approvedBy}: ${path}. BOARD.md is updated.`);
  shareChange(flags, repo, `sleekadd: lesson approve ${data.id ?? path}`);
  return 0;
}
