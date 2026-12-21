#!/usr/bin/env node
/**
 * Checks a brief before anyone acts on it.
 *
 *   node check-brief.mjs <folder> [--stage customer|full] [--json]
 *
 * --stage customer checks only the choice of customer. Run it before planning.
 * Exits 1 if anything must be fixed.
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CRITERIA, LEVELS, rank } from './score.mjs';

export const LIMITS = { fixes: 5, targetsMin: 5, targetsMax: 10, messageWords: 120, messagesMin: 3, briefWords: 2500 };

const STEPS = ['find', 'understand', 'trust', 'price', 'contact', 'buy'];
const STOCK = /\b(hope this (email )?finds you well|just (checking in|following up|circling back)|touch(ing)? base|synerg\w*|leverag(e|ing)|game.?chang\w*|cutting.?edge|best.?in.?class|world.?class|revolutioni[sz]\w*|unlock\w*|supercharge\w*|seamless\w*|elevate your)\b/i;
const PLACEHOLDER = /\[(?!First name\]|Your name\])[^\]]{1,60}\]|\{\{.*?\}\}|\b(lorem ipsum|TBD|TODO|XX+)\b/i;

const words = (s) => (String(s || '').match(/\S+/g) || []).length;
const isWeb = (u) => { try { return /^https?:$/.test(new URL(u).protocol); } catch { return false; } };

/** Words the reader has to get through. Evidence is a reference list, so it does not count. */
export function readingLength(b) {
  const walk = (v) => typeof v === 'string' ? (isWeb(v) ? 0 : words(v))
    : v && typeof v === 'object' ? Object.values(v).reduce((n, x) => n + walk(x), 0) : 0;
  const groups = (b.groups || []).map((g) => [g.name, g.who]);
  return walk([b.company?.what, b.currentTarget, groups, b.decision, b.plan, b.fixes, b.backlog]);
}

export function check(b, stage = 'full') {
  const problems = [], notes = [];
  const bad = (where, msg) => problems.push({ where, msg });
  const need = (where, obj, keys) => keys.forEach((k) => {
    const v = obj?.[k];
    if (v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length)) bad(where, `"${k}" is missing`);
  });

  need('company', b.company, ['name', 'url', 'date', 'what', 'sells']);
  need('currentTarget', b.currentTarget, ['who', 'verdict', 'why', 'evidence']);
  if (b.currentTarget?.verdict && !['right', 'partly', 'wrong', 'unclear'].includes(b.currentTarget.verdict)) bad('currentTarget', 'verdict must be right, partly, wrong or unclear');

  /* evidence */
  const ids = new Set();
  for (const e of b.evidence || []) {
    const at = `evidence ${e.id || '?'}`;
    need(at, e, ['id', 'level', 'says', 'source', 'check']);
    if (ids.has(e.id)) bad(at, 'this id is used twice');
    ids.add(e.id);
    if (e.level && !LEVELS[e.level]) bad(at, `level "${e.level}" is not one of ${Object.keys(LEVELS).join(', ')}`);
    if (e.check && !['confirmed', 'unconfirmed', 'wrong'].includes(e.check)) bad(at, 'check must be confirmed, unconfirmed or wrong');
    if (['bought', 'asking', 'market'].includes(e.level)) {
      if (!isWeb(e.source)) bad(at, 'public evidence needs a web address as its source');
      if (!e.quote) bad(at, 'public evidence needs the exact words from the page in "quote"');
    }
    if (e.check === 'unconfirmed') notes.push(`${e.id} has not been confirmed, so it counts as a guess.`);
  }
  const cites = (where, list) => (list || []).forEach((id) => { if (!ids.has(id)) bad(where, `cites ${id}, which is not in the evidence list`); });
  cites('currentTarget', b.currentTarget?.evidence);

  /* groups */
  const groups = b.groups || [];
  if (groups.length < 3 || groups.length > 6) bad('groups', `compare 3 to 6 customer groups (found ${groups.length})`);
  if (new Set(groups.map((g) => g.id)).size !== groups.length) bad('groups', 'two groups share an id');
  for (const g of groups) {
    need(`group ${g.id}`, g, ['id', 'name', 'who', 'scores']);
    for (const c of CRITERIA) {
      const s = g.scores?.[c.id];
      if (!s) { bad(`group ${g.id}`, `no score for "${c.id}"`); continue; }
      if (!Number.isInteger(s.score) || s.score < 0 || s.score > 3) bad(`group ${g.id}`, `"${c.id}" must be a whole number from 0 to 3`);
      if (!s.why) bad(`group ${g.id}`, `"${c.id}" has no reason`);
      cites(`group ${g.id}`, s.evidence);
    }
  }

  /* decision */
  const r = rank(b);
  for (const g of r.groups) for (const p of g.parts) {
    if (p.asked > p.cap) bad(`group ${g.id}`, `"${p.id}" is scored ${p.asked}, but its evidence supports ${p.cap} at most`);
  }
  const d = b.decision || {};
  need('decision', d, ['pick', 'why', 'notChasing', 'wouldChange']);
  if (d.pick && !groups.some((g) => g.id === d.pick)) bad('decision', `"${d.pick}" is not one of the groups`);
  else if (d.pick && r.winner) {
    const top = r.groups.filter((g) => g.points === r.winner.points).map((g) => g.id);
    if (!top.includes(d.pick) && !(d.override?.by && d.override?.why)) bad('decision', `picks "${d.pick}", but "${r.winner.id}" scores highest. Pick that group, or record who overruled it and why in "override"`);
  }
  for (const n of d.notChasing || []) {
    if (!groups.some((g) => g.id === n.group)) bad('decision', `"notChasing" names "${n.group}", which is not one of the groups`);
    if (n.group === d.pick) bad('decision', 'the chosen group is also on the "notChasing" list');
    if (!n.why) bad('decision', `no reason for not chasing "${n.group}"`);
  }
  (d.wouldChange || []).forEach((q, i) => need(`decision question ${i + 1}`, q, ['ask', 'flips']));

  if (stage === 'full') plan(b, r, { bad, need, cites, notes });
  return { pass: problems.length === 0, stage, problems, notes, words: readingLength(b), rank: r };
}

function plan(b, r, { bad, need, cites, notes }) {
  const p = b.plan || {};
  need('plan', p, ['trigger', 'today', 'switch', 'offer', 'proof', 'route', 'targets', 'messages', 'hoursPerWeek', 'tasks', 'rule']);
  if (p.route && !['accounts', 'partners', 'places'].includes(p.route)) bad('plan', 'route must be accounts, partners or places');

  const byId = new Map((b.evidence || []).map((e) => [e.id, e]));
  (p.proof || []).forEach((x, i) => {
    const at = `proof ${i + 1}`;
    need(at, x, ['claim', 'evidence']);
    cites(at, x.evidence);
    const solid = (x.evidence || []).map((id) => byId.get(id)).filter((e) => e && e.check === 'confirmed' && e.level !== 'guess');
    if (x.evidence?.length && !solid.length) bad(at, 'rests on guesses or unconfirmed evidence. Confirm it, or move it to "proofGaps"');
  });

  const targets = p.targets || [];
  if (targets.length < LIMITS.targetsMin || targets.length > LIMITS.targetsMax) bad('targets', `name ${LIMITS.targetsMin} to ${LIMITS.targetsMax} (found ${targets.length})`);
  targets.forEach((t, i) => {
    need(`target ${i + 1}`, t, ['name', 'source', 'why', 'first']);
    if (t.source && !isWeb(t.source)) bad(`target ${i + 1}`, `"${t.name}" needs a web address that shows it exists`);
  });
  if (new Set(targets.map((t) => String(t.name).toLowerCase())).size !== targets.length) bad('targets', 'the same name appears twice');
  const yes = targets.filter((t) => t.firstYes).length;
  if (targets.length && yes !== 1) bad('targets', `mark exactly one as "firstYes" (found ${yes})`);

  const messages = p.messages || [];
  if (messages.length < LIMITS.messagesMin) bad('messages', `write at least ${LIMITS.messagesMin}`);
  messages.forEach((m, i) => {
    const at = `message ${i + 1}`;
    need(at, m, ['day', 'channel', 'text']);
    if (words(m.text) > LIMITS.messageWords) bad(at, `is ${words(m.text)} words. Keep it to ${LIMITS.messageWords}`);
    const all = `${m.subject || ''} ${m.text || ''}`;
    const hole = all.match(PLACEHOLDER);
    if (hole) bad(at, `still has a blank to fill in: ${hole[0]}`);
    const stock = all.match(STOCK);
    if (stock) bad(at, `uses a stock phrase: "${stock[0]}"`);
    if (i && Number(m.day) <= Number(messages[i - 1].day)) bad(at, 'must be sent on a later day than the message before it');
  });

  const tasks = p.tasks || [];
  tasks.forEach((t, i) => {
    need(`task ${i + 1}`, t, ['day', 'what', 'owner', 'minutes', 'done']);
    if (!(t.day >= 1 && t.day <= 14)) bad(`task ${i + 1}`, 'must fall on day 1 to 14');
  });
  const minutes = tasks.reduce((n, t) => n + (Number(t.minutes) || 0), 0);
  const room = (Number(p.hoursPerWeek) || 0) * 120;
  if (minutes > room) bad('tasks', `add up to ${minutes} minutes, but two weeks at ${p.hoursPerWeek} hours a week is ${room}`);

  const rule = p.rule || {};
  need('rule', rule, ['tries', 'goodSign', 'ifQuiet', 'thenGroup']);
  if (rule.thenGroup) {
    if (rule.thenGroup === b.decision?.pick || !(b.groups || []).some((g) => g.id === rule.thenGroup)) bad('rule', '"thenGroup" must name a different group from the list');
    else if (r.closeCall && r.runnerUp && ![r.runnerUp.id, r.winner.id].includes(rule.thenGroup)) bad('rule', `this was a close call, so "thenGroup" should be the runner-up, "${r.runnerUp.id}"`);
  }

  /* fixes: only what stands between this customer and a sale */
  const fixes = b.fixes || [];
  if (fixes.length > LIMITS.fixes) bad('fixes', `list ${LIMITS.fixes} at most (found ${fixes.length}). Move the rest to "backlog"`);
  const firstContact = Math.min(...tasks.filter((t) => t.outreach).map((t) => t.day));
  if (tasks.length && !Number.isFinite(firstContact)) bad('tasks', 'mark at least one task as "outreach"');
  fixes.forEach((f, i) => {
    const at = `fix ${i + 1}`;
    need(at, f, ['page', 'step', 'harm', 'seen', 'why', 'after', 'minutes', 'done']);
    if (f.step && !STEPS.includes(f.step)) bad(at, `step must be one of ${STEPS.join(', ')}`);
    if (f.harm && !['stops', 'doubt'].includes(f.harm)) bad(at, 'harm must be "stops" or "doubt"');
    if (f.page && !isWeb(f.page)) bad(at, 'page must be a web address');
    if (f.done && (!isWeb(f.done.url) || !(f.done.has || f.done.hasNot))) bad(at, '"done" needs a url and the words the page must have ("has") or must not have ("hasNot")');
    if (f.beforeOutreach) {
      const t = tasks.find((x) => x.fix === i + 1);
      if (!t) bad(at, 'must be done before outreach, but no task does it. Add "fix": ' + (i + 1) + ' to one');
      else if (t.day > firstContact) bad(at, `is planned for day ${t.day}, after outreach starts on day ${firstContact}`);
    }
  });
  if (!fixes.length) notes.push('No website fixes. That is fine if nothing on the site blocks this customer.');
  (b.backlog || []).forEach((x, i) => need(`backlog ${i + 1}`, x, ['what', 'why']));

  const n = readingLength(b);
  if (n > LIMITS.briefWords) bad('length', `the brief is ${n} words. Keep it to ${LIMITS.briefWords}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const dir = resolve(args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--stage') || '.');
  const stage = args.includes('--stage') ? args[args.indexOf('--stage') + 1] : 'full';
  if (!['customer', 'full'].includes(stage)) { console.error('--stage must be customer or full'); process.exit(2); }
  let brief;
  try { brief = JSON.parse(readFileSync(join(dir, 'brief.json'), 'utf8')); }
  catch (e) { console.error(`Cannot read ${join(dir, 'brief.json')}: ${e.message}`); process.exit(2); }
  const out = check(brief, stage);
  if (args.includes('--json')) console.log(JSON.stringify(out, null, 2));
  else {
    const r = out.rank;
    r.groups.forEach((g) => console.log(`${String(g.score).padStart(3)}  ${g.name}`));
    if (r.winner) console.log(`\nConfidence: ${r.confidence}. Lead: ${r.gap} points.${r.closeCall ? ' Close call.' : ''}`);
    out.notes.forEach((n) => console.log(`note  ${n}`));
    out.problems.forEach((p) => console.log(`FIX   ${p.where}: ${p.msg}`));
    console.log(out.pass ? `\nPASS  ${out.words} words` : `\nFAIL  ${out.problems.length} to fix`);
  }
  process.exit(out.pass ? 0 : 1);
}
