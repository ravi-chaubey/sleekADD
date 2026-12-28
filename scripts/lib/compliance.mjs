// Compliance packs (spec section 27): which packs fit a project, and the checklist of each pack.
// The packs are short checklists for engineers, not legal advice.
import { lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { join, relative, isAbsolute, sep } from 'node:path';
import { SleekError } from './errors.mjs';

/** Where a team keeps its own packs, inside the project. */
export const PROJECT_PACKS_DIR = '.sleekadd/compliance';
const PACK_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;

export const PACKS = Object.freeze([
  { id: 'hipaa', name: 'HIPAA', about: 'US health data' },
  { id: 'health-data', name: 'Health data', about: 'general rules for health records' },
  { id: 'pci-dss', name: 'PCI DSS', about: 'card payments' },
  { id: 'gdpr', name: 'GDPR', about: 'personal data of people in the EU' },
  { id: 'dpdp', name: 'DPDP', about: 'personal data of people in India' },
  { id: 'soc2', name: 'SOC 2', about: 'business customers that ask for audits' },
].map((p) => Object.freeze(p)));

// Regions: full names and codes, compared after lower case and without dots ("U.S." is "us").
const EU = new Set([
  'eu', 'eea', 'europe', 'european union', 'european economic area',
  'austria', 'at', 'belgium', 'be', 'bulgaria', 'bg', 'croatia', 'hr', 'cyprus', 'cy', 'czechia', 'czech republic', 'cz',
  'denmark', 'dk', 'estonia', 'ee', 'finland', 'fi', 'france', 'fr', 'germany', 'de', 'greece', 'gr', 'el', 'hungary', 'hu',
  'ireland', 'ie', 'italy', 'it', 'latvia', 'lv', 'lithuania', 'lt', 'luxembourg', 'lu', 'malta', 'mt', 'netherlands',
  'the netherlands', 'nl', 'poland', 'pl', 'portugal', 'pt', 'romania', 'ro', 'slovakia', 'sk', 'slovenia', 'si', 'spain', 'es',
  'sweden', 'se', 'iceland', 'is', 'liechtenstein', 'li', 'norway', 'no',
]);
const US = new Set(['us', 'usa', 'united states', 'united states of america', 'america']);
const INDIA = new Set(['in', 'ind', 'india']);

// Words matched inside free text, without case. Each one starts at a word start.
const words = (...xs) => new RegExp(`(?:^|[^a-z0-9])(?:${xs.join('|')})(?![a-z0-9])`, 'i');
const HEALTH = words('health\\w*', 'medical', 'medicine', 'patients?', 'clinics?', 'clinical', 'hospitals?', 'tele-?medicine',
  'tele-?health', 'pharmac(?:y|ies|ist|ists)', 'ehr', 'emr');
const PAYMENTS = words('cards?', 'payments?', 'checkout', 'e-?commerce', 'shop', 'shops', 'shopping', 'store front', 'storefront',
  'fintech');
const PERSONAL = words('personal', 'e-?mails?', 'e-?mail addresses', 'user accounts?', 'profiles?',
  'customers?', 'children', 'names?', 'phone numbers?', 'addresses');
const AUDITS = words('b2b', 'enterprises?', 'saas', 'audits?', 'soc ?2');

const asList = (xs) => (Array.isArray(xs) ? xs : xs ? [xs] : []).map((x) => String(x));

/** Region names from a list or a text like "US, Germany and India". */
function regionsOf(regions) {
  return asList(regions)
    .flatMap((x) => x.split(/,|;|\/|\band\b|&/i))
    .map((x) => x.replace(/\./g, '').replace(/\s+/g, ' ').trim().toLowerCase())
    .filter(Boolean);
}

/**
 * Packs that fit a project, in PACKS order. A person confirms them.
 * domain and dataKinds are free text. No data kinds given means the project may hold personal data,
 * so the regional packs are offered. HIPAA needs a US region, or no region given.
 */
export function packsFor({ domain, regions, dataKinds, audits } = {}) {
  const kinds = asList(dataKinds).map((x) => x.trim()).filter(Boolean);
  const text = [String(domain ?? ''), ...kinds].join(' \n ');
  const r = regionsOf(regions);
  const out = new Set();
  const health = HEALTH.test(text);
  const payments = PAYMENTS.test(text);
  const personal = health || payments || !kinds.length || PERSONAL.test(text);
  if (health && (!r.length || r.some((x) => US.has(x)))) out.add('hipaa');
  if (health) out.add('health-data');
  if (payments) out.add('pci-dss');
  if (personal && r.some((x) => EU.has(x))) out.add('gdpr');
  if (personal && r.some((x) => INDIA.has(x))) out.add('dpdp');
  if (audits === true || AUDITS.test(text)) out.add('soc2');
  return PACKS.map((p) => p.id).filter((id) => out.has(id));
}

/** Every pack, none checked, so setup can offer them all when nothing matched. Team packs come last. */
export function suggestAllPacks(repoRoot) {
  const team = repoRoot ? projectPackIds(repoRoot).map((id) => projectPack(repoRoot, id)) : [];
  return [...PACKS, ...team].map((p) => ({ id: p.id, name: p.name, about: p.about, checked: false }));
}

/** One pack by id. Throws on an unknown id. */
export function getPack(id) {
  const p = PACKS.find((x) => x.id === id);
  if (!p) throw new SleekError(`Unknown compliance pack: ${id} (known: ${PACKS.map((x) => x.id).join(', ')})`);
  return p;
}

/** The checklist text of one pack, without its title line. */
export function packChecklist(id) {
  getPack(id);
  const text = readFileSync(new URL(`../../templates/compliance/${id}.md`, import.meta.url), 'utf8');
  return text.replace(/^# [^\n]*\n+/, '').trim();
}

const safeText = (v) => String(v ?? '').replace(/[^A-Za-z0-9 .,()&+'-]/g, ' ').replace(/\s+/g, ' ').trim();

function isLink(file) {
  try {
    return lstatSync(file).isSymbolicLink();
  } catch {
    return false;
  }
}

/** The ids of the team packs in .sleekadd/compliance/. Links and odd names are left out. */
export function projectPackIds(repoRoot) {
  const dir = join(repoRoot, PROJECT_PACKS_DIR);
  if (isLink(join(repoRoot, '.sleekadd')) || isLink(dir)) return [];
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isFile() && e.name.endsWith('.md') && PACK_ID.test(e.name.slice(0, -3)))
      .map((e) => e.name.slice(0, -3))
      .filter((id) => !PACKS.some((p) => p.id === id))
      .sort();
  } catch {
    return [];
  }
}

/**
 * A team pack from `.sleekadd/compliance/<id>.md`: { id, name, about, checklist, team: true }.
 * The title line `# Name` gives the name. The id must be safe, and no part of the path may be a link.
 */
export function projectPack(repoRoot, id) {
  if (typeof id !== 'string' || !PACK_ID.test(id)) {
    throw new SleekError(`Bad compliance pack id: ${JSON.stringify(id)} (use lower-case letters, digits and -)`);
  }
  const rel = `${PROJECT_PACKS_DIR}/${id}.md`;
  const refuse = (why) => new SleekError(`Refused compliance pack ${rel}: ${why}`);
  let text;
  try {
    for (const part of ['.sleekadd', PROJECT_PACKS_DIR, rel]) if (isLink(join(repoRoot, part))) throw refuse(`${part} is a link`);
    const root = realpathSync(repoRoot);
    const real = realpathSync(join(repoRoot, rel));
    const r = relative(root, real);
    if (r === '..' || r.startsWith(`..${sep}`) || isAbsolute(r)) throw refuse('outside the repository');
    if (!lstatSync(real).isFile()) throw refuse('not a file');
    text = readFileSync(real, 'utf8');
  } catch (e) {
    if (e instanceof SleekError) throw e;
    throw new SleekError(`Unknown compliance pack: ${id} (known: ${PACKS.map((x) => x.id).join(', ')}; or add ${rel})`);
  }
  const title = /^# ([^\n]+)/.exec(text);
  const name = safeText(title ? title[1] : '') || id;
  const checklist = text.replace(/^# [^\n]*\n+/, '').trim();
  if (!checklist) throw refuse('the checklist is empty');
  return { id, name, about: 'a pack that this team added', checklist, team: true };
}

/** A built-in pack with its checklist, or the team pack of that id. */
export function resolvePack(id, repoRoot) {
  const built = PACKS.find((x) => x.id === id);
  if (built) return { ...built, checklist: packChecklist(id) };
  if (!repoRoot) getPack(id);
  return projectPack(repoRoot, id);
}
