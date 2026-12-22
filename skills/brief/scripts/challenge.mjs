#!/usr/bin/env node
/**
 * The list of things someone who did not write the brief should try to knock down.
 *
 *   node challenge.mjs <folder>                         prints what still needs checking
 *   node challenge.mjs <folder> --record verdicts.json  saves verdicts to challenge.json
 *
 * Each verdict belongs to the exact words it was given for. Change the words, or the
 * evidence under them, and that item needs checking again.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { rank } from './score.mjs';

export const VERDICTS = ['holds', 'overstated', 'unsupported', 'wrong'];
const PICK_VERDICTS = ['holds', 'doubtful', 'wrong'];
const mark = (v) => createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 12);

export function items(b) {
  const r = rank(b), p = b.plan || {}, d = b.decision || {};
  const byId = new Map((b.evidence || []).map((e) => [e.id, e]));
  const facts = (ids) => (ids || []).map((id) => byId.get(id)).filter(Boolean).map(({ id, level, customer, kind, says, quote, source, check }) => ({ id, level, customer, kind, says, quote, source, check }));
  const out = [];
  const add = (id, ask, claim, evidence) => out.push({ id, ask, claim, ...(evidence ? { evidence } : {}) });

  for (const e of facts([...byId.keys()])) add(`evidence ${e.id}`, 'Does the page show what "says" states? Do "level", "customer" and "kind" match it?', e);
  const compared = [...new Set([d.pick, r.runnerUp?.id])].map((id) => b.groups?.find((g) => g.id === id)).filter(Boolean);
  for (const g of compared) for (const [k, s] of Object.entries(g.scores || {})) add(`score ${g.id} ${k}`, 'Does this evidence earn this score for this group of customers?', { group: g.name, who: g.who, question: k, score: s.score, why: s.why }, facts(s.evidence));
  add('story', 'Is each of these known, or is a guess written as a fact?', { site: b.currentTarget, trigger: p.trigger, today: p.today, switch: p.switch, offer: p.offer });
  (p.proof || []).forEach((x, i) => add(`proof ${i + 1}`, 'Does the evidence prove this?', x.claim, facts(x.evidence)));
  (p.targets || []).forEach((t, i) => add(`target ${i + 1}`, 'Does it exist, does it fit the chosen group, and is the reason true?', { name: t.name, why: t.why, first: t.first, source: t.source }));
  (p.messages || []).forEach((m, i) => add(`message ${i + 1}`, 'Is every statement and promise true, for every person it goes to?', { to: m.to, channel: m.channel, subject: m.subject, text: m.text }, facts((m.claims || []).flatMap((c) => c.evidence || []))));
  (b.fixes || []).forEach((f, i) => add(`fix ${i + 1}`, 'Is this on the page now, and is the new wording true?', { page: f.page, seen: f.seen, why: f.why, after: f.after }));
  add('pick', 'What is the strongest honest case that this is the wrong group?', { pick: d.pick, why: d.why, override: d.override || undefined, wanted: d.wanted || undefined, targets: (p.targets || []).map((t) => t.name), ranking: r.groups.map((g) => ({ id: g.id, name: g.name, score: g.score })), confidence: r.confidence }, facts([...new Set(compared.flatMap((g) => Object.values(g.scores || {}).flatMap((s) => s.evidence || [])))]));
  return out.map((x) => ({ ...x, mark: mark([x.claim, x.evidence]) }));
}

/** What still has no verdict for its current words, what failed, and what was said about the pick. */
export function review(b, challenge) {
  const said = challenge?.verdicts || {};
  const open = [], failed = [];
  for (const x of items(b)) {
    const v = said[x.id];
    if (!v || v.mark !== x.mark) open.push(x);
    else if (x.id === 'pick' ? v.verdict === 'wrong' && !b.decision?.override?.by : v.verdict !== 'holds') failed.push({ id: x.id, ...v });
  }
  const pick = open.some((x) => x.id === 'pick') ? null : said.pick;
  return { open, failed, pick, doubtful: !!pick && pick.verdict !== 'holds' };
}

export const loadChallenge = (dir) => {
  const file = join(dir, 'challenge.json');
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
};

/** Merge new verdicts. Returns the problems with them, and saves nothing if there are any. */
export function record(b, challenge, verdicts) {
  const all = new Map(items(b).map((x) => [x.id, x]));
  const problems = [], merged = {};
  for (const [id, v] of Object.entries(challenge?.verdicts || {})) if (all.get(id)?.mark === v.mark) merged[id] = v;
  for (const v of Array.isArray(verdicts) ? verdicts : []) {
    const x = all.get(v.id), allowed = v.id === 'pick' ? PICK_VERDICTS : VERDICTS;
    if (!x) problems.push(`"${v.id}" is not on the list`);
    else if (!allowed.includes(v.verdict)) problems.push(`${v.id}: verdict must be ${allowed.join(', ')}`);
    else if (!v.why) problems.push(`${v.id}: say what you saw in "why"`);
    else if (v.id === 'pick' && !v.against) problems.push('pick: write the strongest case against it in "against"');
    else merged[v.id] = { verdict: v.verdict, why: v.why, ...(v.against ? { against: v.against } : {}), mark: x.mark };
  }
  if (!Array.isArray(verdicts) || !verdicts.length) problems.push('the verdicts must be a list');
  return { problems, challenge: { date: new Date().toLocaleDateString('en-CA'), verdicts: merged } };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const at = args.indexOf('--record');
  const dir = resolve(args.find((a, i) => !a.startsWith('--') && (at < 0 || i !== at + 1)) || '.');
  const brief = JSON.parse(readFileSync(join(dir, 'brief.json'), 'utf8'));
  if (at < 0) console.log(JSON.stringify(review(brief, loadChallenge(dir)).open.map(({ mark: _, ...x }) => x), null, 1));
  else {
    const out = record(brief, loadChallenge(dir), JSON.parse(readFileSync(args[at + 1], 'utf8')));
    if (out.problems.length) { out.problems.forEach((p) => console.error(p)); process.exit(1); }
    writeFileSync(join(dir, 'challenge.json'), JSON.stringify(out.challenge, null, 2) + '\n');
    const now = review(brief, out.challenge);
    now.failed.forEach((f) => console.log(`${f.verdict.padEnd(12)} ${f.id}: ${f.why}`));
    console.log(`\n${now.open.length} still to check, ${now.failed.length} did not hold.${now.pick ? ` The pick: ${now.pick.verdict}.` : ''}`);
  }
}
