import { addLesson } from '../lib/lessons.mjs';
import { contextFrom, maybe, configOrNull, rebuildBoard, shareChange } from './_common.mjs';

export function run({ flags, repo, out }) {
  const dir = contextFrom(flags, repo);
  const config = configOrNull(repo);
  const input = {};
  for (const k of ['team', 'title', 'rule', 'by', 'what', 'why', 'where', 'how', 'impact', 'area']) input[k] = maybe(flags, k);
  const lesson = addLesson(dir, input);
  rebuildBoard(dir, config);
  out(`Lesson proposed: ${lesson.path}. It binds only after a named person approves it (sleekadd lesson approve).`);
  shareChange(flags, repo, `sleekadd: lesson add ${lesson.id}`);
  return 0;
}
