#!/usr/bin/env node
// sleekADD command line. Skills call this for every exact step.
import { SleekError } from './lib/errors.mjs';
import { COMMANDS } from './lib/commands.mjs';

export function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) flags[key] = true;
      else { flags[key] = next; i++; }
    } else positional.push(a);
  }
  return { positional, flags };
}

export function helpText() {
  const lines = ['sleekadd: agent-driven development framework', '', 'Commands:'];
  for (const [name, c] of Object.entries(COMMANDS)) lines.push(`  ${name.padEnd(22)} ${c.help}`);
  lines.push('', 'Common flags: --repo <path> (default: current folder), --json');
  return lines.join('\n');
}

export async function main(argv = process.argv.slice(2)) {
  const { positional, flags } = parseArgs(argv);
  if (positional.length === 0 || positional[0] === 'help' || flags.help) {
    process.stdout.write(helpText() + '\n');
    return 0;
  }
  const two = positional.slice(0, 2).join(' ');
  const name = COMMANDS[two] ? two : COMMANDS[positional[0]] ? positional[0] : null;
  if (!name) {
    process.stderr.write(`Unknown command: ${positional.join(' ')}\n`);
    process.stdout.write(helpText() + '\n');
    return 1;
  }
  const rest = positional.slice(name.split(' ').length);
  const ctx = { args: rest, flags, repo: flags.repo || process.cwd(), out: (s) => process.stdout.write(s + '\n') };
  try {
    const mod = await COMMANDS[name].load();
    const code = await mod.run(ctx);
    return typeof code === 'number' ? code : 0;
  } catch (e) {
    if (e instanceof SleekError) {
      process.stderr.write(e.message + '\n');
      return 1;
    }
    process.stderr.write(`Unexpected error: ${e && e.stack ? e.stack : e}\n`);
    return 1;
  }
}

const isMain = process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href;
if (isMain) main().then((code) => { process.exitCode = code; });
