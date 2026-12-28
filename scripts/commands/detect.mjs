import { detect, formatDetect } from '../lib/detect.mjs';

export function run({ repo, flags, out }) {
  const d = detect(repo);
  out(flags.json ? JSON.stringify(d, null, 2) : formatDetect(d));
  return 0;
}
