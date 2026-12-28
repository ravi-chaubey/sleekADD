import { readFileSync } from 'node:fs';
import { SleekError } from '../lib/errors.mjs';
import { maskText } from '../lib/mask.mjs';

async function readStdin() {
  const chunks = [];
  for await (const c of process.stdin) chunks.push(c);
  return Buffer.concat(chunks).toString('utf8');
}

export async function run({ flags }) {
  let text;
  if (flags.file) {
    try {
      text = readFileSync(flags.file, 'utf8');
    } catch (e) {
      throw new SleekError(`Cannot read ${flags.file}: ${e.code || e.message}`);
    }
  } else {
    text = await readStdin();
  }
  process.stdout.write(maskText(text));
  return 0;
}
