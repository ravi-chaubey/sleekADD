// Compliance packs (spec section 27): which packs fit a project, and the checklist of each pack.
// The packs are short checklists for engineers, not legal advice.
import { readFileSync } from 'node:fs';
import { SleekError } from './errors.mjs';

export const PACKS = Object.freeze([
  { id: 'hipaa', name: 'HIPAA', about: 'US health data' },
  { id: 'health-data', name: 'Health data', about: 'general rules for health records' },
  { id: 'pci-dss', name: 'PCI DSS', about: 'card payments' },
  { id: 'gdpr', name: 'GDPR', about: 'personal data of people in the EU' },
  { id: 'dpdp', name: 'DPDP', about: 'personal data of people in India' },
  { id: 'soc2', name: 'SOC 2', about: 'business customers that ask for audits' },
].map((p) => Object.freeze(p)));

const EU = new Set(['eu', 'eea', 'europe', 'european union', 'at', 'be', 'bg', 'hr', 'cy', 'cz', 'dk', 'ee', 'fi', 'fr', 'de',
  'gr', 'hu', 'ie', 'it', 'lv', 'lt', 'lu', 'mt', 'nl', 'pl', 'pt', 'ro', 'sk', 'si', 'es', 'se', 'is', 'li', 'no']);
const US = new Set(['us', 'usa', 'united states', 'america']);
const INDIA = new Set(['in', 'india']);
const HEALTH = ['health', 'medical', 'healthcare'];
const PAYMENTS = ['payments', 'cards', 'card', 'fintech'];
const AUDITS = ['b2b', 'enterprise', 'saas'];
const PERSONAL = ['personal', 'health', 'payments', 'cards', 'children'];

const norm = (xs) => (Array.isArray(xs) ? xs : xs ? [xs] : []).map((x) => String(x).trim().toLowerCase()).filter(Boolean);

/**
 * Packs that fit a project, in PACKS order. A person confirms them.
 * No data kinds given means the project may hold personal data, so the regional packs are offered.
 */
export function packsFor({ domain, regions, dataKinds, audits } = {}) {
  const d = String(domain ?? '').trim().toLowerCase();
  const r = norm(regions);
  const k = norm(dataKinds);
  const out = new Set();
  const health = HEALTH.includes(d) || k.includes('health');
  const payments = PAYMENTS.includes(d) || k.some((x) => PAYMENTS.includes(x));
  const personal = health || payments || !k.length || k.some((x) => PERSONAL.includes(x));
  if (health && (!r.length || r.some((x) => US.has(x)))) out.add('hipaa');
  if (health) out.add('health-data');
  if (payments) out.add('pci-dss');
  if (personal && r.some((x) => EU.has(x))) out.add('gdpr');
  if (personal && r.some((x) => INDIA.has(x))) out.add('dpdp');
  if (audits === true || AUDITS.includes(d) || k.includes('audits')) out.add('soc2');
  return PACKS.map((p) => p.id).filter((id) => out.has(id));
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
