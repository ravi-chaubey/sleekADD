// Errors that the CLI prints to the person, without a stack trace.
export class SleekError extends Error {
  constructor(message, { code = 'SLEEKADD_ERROR', details } = {}) {
    super(message);
    this.name = 'SleekError';
    this.code = code;
    this.details = details;
  }
}

export class ConfigError extends SleekError {
  constructor(problems) {
    const list = Array.isArray(problems) ? problems : [problems];
    super(`Config problems:\n- ${list.join('\n- ')}`, { code: 'CONFIG_INVALID', details: list });
    this.name = 'ConfigError';
    this.problems = list;
  }
}
