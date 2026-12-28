// Remove likely secrets and personal data from logs before they go into a pull request.
export const MASK = '[masked]';

const PEM = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g;
const JWT = /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g;
const AWS_KEY_ID = /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g;
const GITHUB = /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/g;
const SLACK = /\bxox[abpr]-[A-Za-z0-9-]{10,}/g;
// sk-... (incl. sk-ant-...), Stripe sk_/rk_ live and test keys, Google AIza... keys (39 characters).
const PROVIDER_KEY = /\b(?:sk-[A-Za-z0-9_-]{20,}|(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{10,}|AIza[0-9A-Za-z_-]{35}(?![0-9A-Za-z_-]))/g;
const AUTH_SCHEME = /\b((?:Bearer|Basic)\s+)[A-Za-z0-9._~+/=-]+/gi;
// scheme://user:password@host. Only the password goes.
const URL_PASSWORD = /\b([a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:)[^\s@/]+(?=@)/gi;
// A Cookie or Set-Cookie header line. Names stay; values go.
const COOKIE_LINE = /^([ \t]*(?:Set-)?Cookie[ \t]*:[ \t]*)(.*)$/gim;
const COOKIE_PAIR = /([^\s=;,]+=)[^;\s]*/g;
// key=value or key: value. The key name stays; only the value goes. A quoted value goes up to its closing quote.
const KEY_VALUE = new RegExp(
  '\\b([\\w-]*(?:password|passwd|secret|token|api[_-]?key|session|cookie|auth|authorization|private[_-]?key|client[_-]?secret)["\']?\\s*[:=]\\s*)' +
    '(?:"((?:[^"\\\\]|\\\\.)*)"|\'((?:[^\'\\\\]|\\\\.)*)\'|((?:Bearer|Basic)\\s+)?([^\\s"\'&,;]+))',
  'gi',
);
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
// Phone candidates: a number that starts with +, digits in phone-like groups, or a plain run of 10-15 digits.
// The callback drops dates, IP addresses and short numbers.
const PHONE = new RegExp(
  '(?<![\\w.:/+-])(?:' +
    '\\+\\d{1,3}(?:[ .-]?\\(?\\d{1,5}\\)?){1,5}' +
    '|\\(\\d{2,5}\\) ?\\d{2,5}(?:[ .-]\\d{2,5}){0,3}' +
    '|\\d{2,5}(?:[ .-]\\d{2,5}){1,4}' +
    '|\\d{10,15}' +
    ')(?![\\w:/-]|\\.\\d)',
  'g',
);
const DATE = /^\d{4}-\d{1,2}-\d{1,2}|^\d{1,2}-\d{1,2}-\d{4}/;
const IPV4 = /^\d{1,3}(?:\.\d{1,3}){3}$/;

function digitCount(s) {
  return s.replace(/\D/g, '').length;
}

function maskPhone(match) {
  const digits = digitCount(match);
  if (match.startsWith('+')) return digits >= 7 && digits <= 15 ? MASK : match;
  if (digits < 10 || digits > 15) return match;
  if (DATE.test(match) || IPV4.test(match)) return match;
  // A lone 3-digit number in front (for example an HTTP status) is not part of the phone number.
  const lead = /^(\d{3} )(.+)$/.exec(match);
  if (lead && digitCount(lead[2]) >= 10) return lead[1] + MASK;
  return MASK;
}

function maskKeyValue(m, key, dq, sq, scheme, bare) {
  if (dq !== undefined) return `${key}"${MASK}"`;
  if (sq !== undefined) return `${key}'${MASK}'`;
  if (bare.includes(MASK)) return m; // an earlier rule already masked this value
  return `${key}${scheme || ''}${MASK}`;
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
    .replace(PROVIDER_KEY, MASK)
    .replace(URL_PASSWORD, `$1${MASK}`)
    .replace(COOKIE_LINE, (m, head, rest) => head + rest.replace(COOKIE_PAIR, `$1${MASK}`))
    .replace(AUTH_SCHEME, `$1${MASK}`)
    .replace(KEY_VALUE, maskKeyValue)
    .replace(EMAIL, MASK)
    .replace(PHONE, maskPhone);
}
