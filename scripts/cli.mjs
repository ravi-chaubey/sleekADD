#!/usr/bin/env node
// sleekADD command line. Skills call this for every exact step.
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { SleekError } from './lib/errors.mjs';
import { COMMANDS } from './lib/commands.mjs';

export function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      if (eq > 2) { flags[a.slice(2, eq)] = a.slice(eq + 1); continue; }
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) flags[key] = true;
      else { flags[key] = next; i++; }
    } else positional.push(a);
  }
  return { positional, flags };
}

// Flags that always need a value. Other flags may stand alone (for example --json).
const STRING_FLAGS = new Set(['repo', 'team', 'task', 'by', 'state', 'reason', 'base-url', 'port', 'file', 'message',
  'session', 'person', 'from', 'kind', 'case', 'result', 'evidence', 'date', 'limit', 'name', 'out', 'commit', 'branch',
  'context', 'unblock-by', 'title', 'rule', 'what', 'why', 'where', 'how', 'impact', 'area', 'id', 'version', 'notes',
  'at', 'plugin-root', 'answers', 'only', 'overwrite', 'base', 'base-commit', 'pr',
  'compliance-high', 'merged-by']);

export function helpText() {
  const lines = ['sleekadd: agent-driven development framework', '', 'Commands:'];
  for (const [name, c] of Object.entries(COMMANDS)) lines.push(`  ${name.padEnd(22)} ${c.help}`);
  lines.push('', 'Common flags: --repo <path> (default: current folder), --json');
  return lines.join('\n');
}

/** The command name at the start of the positional arguments, or null. */
function commandName(positional) {
  const two = positional.slice(0, 2).join(' ');
  return COMMANDS[two] ? two : COMMANDS[positional[0]] ? positional[0] : null;
}

/** One command's help line and, when known, its flags. */
export function commandHelp(name) {
  const c = COMMANDS[name];
  const lines = [`sleekadd ${name}: ${c.help}`];
  if (c.flags) lines.push(`Usage: sleekadd ${name} ${c.flags}`);
  lines.push('Common flags: --repo <path> (default: current folder). Run `sleekadd help` for every command.');
  return lines.join('\n');
}

export async function main(argv = process.argv.slice(2)) {
  const { positional, flags } = parseArgs(argv);
  const asked = positional[0] === 'help' ? commandName(positional.slice(1)) : flags.help ? commandName(positional) : null;
  if (asked) {
    process.stdout.write(commandHelp(asked) + '\n');
    return 0;
  }
  if (positional.length === 0 || positional[0] === 'help' || flags.help) {
    process.stdout.write(helpText() + '\n');
    return 0;
  }
  const name = commandName(positional);
  if (!name) {
    process.stderr.write(`Unknown command: ${positional.join(' ')}\n`);
    process.stdout.write(helpText() + '\n');
    return 1;
  }
  const rest = positional.slice(name.split(' ').length);
  const ctx = { args: rest, flags, repo: flags.repo || process.cwd(), out: (s) => process.stdout.write(s + '\n') };
  try {
    for (const [k, v] of Object.entries(flags)) {
      if (v === true && STRING_FLAGS.has(k)) throw new SleekError(`--${k} needs a value`);
    }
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

function isMainModule() {
  try {
    return Boolean(process.argv[1]) && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
  } catch {
    return false;
  }
}
const isMain = isMainModule();
if (isMain) {
  // A closed pipe (for example `| head`) is not an error for the person.
  // Drop further output and keep the command's own exit code.
  process.stdout.on('error', (e) => {
    if (e && e.code === 'EPIPE') process.stdout.write = () => true;
    else throw e;
  });
  main().then((code) => { process.exitCode = code; });
}
