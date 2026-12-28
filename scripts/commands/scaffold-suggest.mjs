import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { SleekError } from '../lib/errors.mjs';
import { scaffoldInputs } from '../lib/scaffold.mjs';
import { loadCatalog, pickPractices } from '../lib/practices.mjs';
import { getPack, packsFor, suggestAllPacks } from '../lib/compliance.mjs';

const NOTE = 'The compliance packs are short checklists for engineers, not legal advice. A named person signs off.';

function readAnswers(flags) {
  if (typeof flags.answers !== 'string' || !flags.answers) return {};
  try {
    return JSON.parse(readFileSync(resolve(flags.answers), 'utf8'));
  } catch (e) {
    throw new SleekError(`Could not read --answers ${flags.answers}: ${e.message}`);
  }
}

/** The practices and packs that setup offers as checkboxes, with the fitting ones checked. */
export function suggest(answers, repo) {
  const { config, options } = scaffoldInputs(answers, repo);
  const picked = new Set(pickPractices(options.detected, { ...config, architecture: options.architecture }).map((p) => p.id));
  const practices = loadCatalog().map((p) => ({ id: p.id, name: p.name, rule: p.rule, checked: picked.has(p.id) }));
  const ids = packsFor(options);
  const packs = ids.length
    ? ids.map((id) => { const p = getPack(id); return { id: p.id, name: p.name, about: p.about, checked: true }; })
    : suggestAllPacks(repo);
  return { practices, packs, matched: ids.length > 0, note: NOTE };
}

export function run({ repo, flags, out }) {
  const s = suggest(readAnswers(flags), repo);
  if (flags.json) {
    out(JSON.stringify(s, null, 2));
    return 0;
  }
  const box = (c) => (c ? '[x]' : '[ ]');
  out('Practices (checked ones fit the project):');
  for (const p of s.practices) out(`  ${box(p.checked)} ${p.id}: ${p.name}`);
  out(s.matched ? 'Compliance packs that match the requirements:' : 'No compliance pack matched. All packs, none checked:');
  for (const p of s.packs) out(`  ${box(p.checked)} ${p.id}: ${p.name} (${p.about})`);
  out(s.note);
  return 0;
}
