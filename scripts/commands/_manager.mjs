// Helpers shared by the manager commands. Not a command itself.
import { SleekError } from '../lib/errors.mjs';
import { DEFAULT_HEARTBEAT_MINUTES } from '../lib/manager.mjs';

/** Minutes after which a heartbeat is old, from config or the default. */
export function heartbeatMinutes(config) {
  return config?.manager?.heartbeatMinutes ?? DEFAULT_HEARTBEAT_MINUTES;
}

/** A positive whole number from a flag, or undefined when the flag is not given. */
export function positiveInt(flags, name) {
  if (flags[name] === undefined) return undefined;
  const n = Number(flags[name]);
  if (!Number.isInteger(n) || n <= 0) throw new SleekError(`--${name} must be a positive whole number`);
  return n;
}
