// Remove likely secrets and personal data from logs before they go into a pull request.
export const MASK = '[masked]';

const PEM = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g;
const JWT = /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g;
const AWS_KEY_ID = /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g;
const GITHUB = /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/g;
const SLACK = /\bxox[abpr]-[A-Za-z0-9-]{10,}/g;
const BEARER = /\b(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi;
// key=value or key: value. The key name stays; only the value goes.
const KEY_VALUE = /\b([\w-]*(?:password|passwd|secret|token|api[_-]?key)["']?\s*[:=]\s*["']?)([^\s"'&,;]+)/gi;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
// A run of digits with optional +, spaces, dashes and brackets. The callback drops dates and short numbers.
const PHONE = /(?<![\w.:/+-])\+?\(?\d[\d\s()-]{5,}\d(?![\w:/-]|\.\d)/g;
const DATE = /^\d{4}-\d{1,2}-\d{1,2}|^\d{1,2}-\d{1,2}-\d{4}/;

function maskPhone(match) {
  const digits = match.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) return match;
  if (DATE.test(match.trim())) return match;
  if (/^\d{13}$/.test(match)) return match; // an epoch time in milliseconds
  return MASK;
}

/** Return text with likely secrets, tokens, email addresses and phone numbers replaced by [masked]. */
export function maskText(text) {
  if (typeof text !== 'string' || text === '') return '';
  return text
    .replace(PEM, MASK)
    .replace(JWT, MASK)
    .replace(AWS_KEY_ID, MASK)
    .replace(GITHUB, MASK)
    .replace(SLACK, MASK)
    .replace(BEARER, `$1${MASK}`)
    .replace(KEY_VALUE, `$1${MASK}`)
    .replace(EMAIL, MASK)
    .replace(PHONE, maskPhone);
}
