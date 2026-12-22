#!/usr/bin/env node
/**
 * Checks a brief before anyone acts on it.
 *
 *   node check-brief.mjs <folder> [--stage customer|draft|full] [--json]
 *
 * --stage customer checks only the choice of customer. Run it before planning.
 * --stage draft checks everything except whether someone else has tried to knock it down.
 * Exits 1 if anything must be fixed.
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CLOSE_CALL, CRITERIA, LEVELS, rank } from './score.mjs';
import { plain } from './page-text.mjs';
import { loadChallenge, review } from './challenge.mjs';

export const LIMITS = { fixes: 5, targetsMin: 5, targetsMax: 10, messageWords: 120, messagesMin: 3, briefWords: 2500 };

const STEPS = ['find', 'understand', 'trust', 'price', 'contact', 'buy'];
const STOCK = /\b(hope this (email )?finds you well|just (checking in|following up|circling back)|touch(ing)? base|synerg\w*|leverag(e|ing)|game.?chang\w*|cutting.?edge|best.?in.?class|world.?class|revolutioni[sz]\w*|unlock\w*|supercharge\w*|seamless\w*|elevate your)\b/i;
const PLACEHOLDER = /\[(?!First name\]|Your name\])[^\]]{1,60}\]|\{\{.*?\}\}|\b(lorem ipsum|TBD|TODO|XX+)\b/i;

// Sentences that tell the reader something about the past, or promise paperwork, need proof behind them.
const PAST = /\b(we|we've|we’ve|i|i've|i’ve|our \w+)\b[^.?!]*\b(made|built|designed|installed|delivered|flew|flown|fitted|helped|worked|supplied|completed)\b/i;
const PAPERS = /\b(insur\w+|licen[sc]\w+|certifi\w+|guarantee\w*|warrant\w+|references)\b|\bsince (19|20)\d\d\b/i;
const PROMISE = /\bwithin (\w+ ){1,3}(hours?|days?)\b|\b(same|next)[- ]day\b|\bguarantee\w*/i;
const SHARED = /\b(you|your|together)\b/i;
const sentences = (s) => String(s || '').split(/(?<=[.?!])\s+|\n+/).filter(Boolean);

const words = (s) => (String(s || '').match(/\S+/g) || []).length;
const isWeb = (u) => { try { return /^https?:$/.test(new URL(u).protocol); } catch { return false; } };

/** Words the reader has to get through. Evidence is a reference list, so it does not count. */
export function readingLength(b) {
  const walk = (v) => typeof v === 'string' ? (isWeb(v) ? 0 : words(v))
    : v && typeof v === 'object' ? Object.values(v).reduce((n, x) => n + walk(x), 0) : 0;
  const groups = (b.groups || []).map((g) => [g.name, g.who]);
  const plan = { ...b.plan, messages: (b.plan?.messages || []).map(({ claims, to, ...m }) => m) };
  return walk([b.company?.what, b.currentTarget, groups, b.decision, plan, b.fixes, b.backlog]);
}

export function check(b, stage = 'full', challenge = null) {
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
    if (['bought', 'together', 'asking', 'market'].includes(e.level)) {
      if (!isWeb(e.source)) bad(at, 'public evidence needs a web address as its source');
      if (!e.quote) bad(at, 'public evidence needs the exact words from the page in "quote"');
    }
    if (['bought', 'together', 'asking'].includes(e.level) && !e.customer) bad(at, 'say who it was in "customer", spelled the same way each time');
    if (e.level === 'bought' && !e.kind) notes.push(`${e.id} does not say what kind of customer it was ("kind"), so it cannot show that a group buys.`);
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
  need('decision', d, ['pick', 'why', 'wouldChange']);
  if (!Array.isArray(d.notChasing)) bad('decision', '"notChasing" is missing. Use an empty list if there is no evidence against any group');
  if (d.pick && !groups.some((g) => g.id === d.pick)) bad('decision', `"${d.pick}" is not one of the groups`);
  else if (d.pick && r.winner) {
    const top = r.groups.filter((g) => g.points === r.winner.points).map((g) => g.id);
    if (!top.includes(d.pick) && !(d.override?.by && d.override?.why) && !d.wanted) bad('decision', `picks "${d.pick}", but "${r.winner.id}" scores highest. Pick that group, record who overruled it and why in "override", or cite what the company asked for in "wanted"`);
  }
  if (d.wanted) {
    need('decision', d.wanted, ['evidence', 'why']);
    cites('decision', d.wanted.evidence);
    if (d.override) bad('decision', 'has both "override" and "wanted". Use "override" only if a person saw the ranking and chose differently');
    if (!(d.wanted.evidence || []).some((id) => b.evidence?.find((e) => e.id === id && e.level === 'record' && e.check === 'confirmed'))) bad('decision', '"wanted" must cite a confirmed company record of what they asked for');
  }
  for (const n of d.notChasing || []) {
    if (!groups.some((g) => g.id === n.group)) bad('decision', `"notChasing" names "${n.group}", which is not one of the groups`);
    if (n.group === d.pick) bad('decision', 'the chosen group is also on the "notChasing" list');
    if (!n.why) bad('decision', `no reason for not chasing "${n.group}"`);
  }
  const stopped = new Set((d.notChasing || []).map((n) => n.group));
  (d.wouldChange || []).forEach((q, i) => {
    const at = `decision question ${i + 1}`;
    need(at, q, ['ask', 'flips']);
    if (!q.to) return;
    if (!groups.some((g) => g.id === q.to) || q.to === d.pick) bad(at, '"to" must name a different group from the list');
    else if (stopped.has(q.to)) bad(at, `could make "${q.to}" the answer, so "${q.to}" cannot be on the "notChasing" list`);
  });
  if (d.wouldChange?.length && !d.wouldChange.some((q) => q.to)) bad('decision', 'at least one question in "wouldChange" must name the group it would move to, in "to"');

  if (stage !== 'customer') plan(b, r, { bad, need, cites, notes });
  // The example's sources are invented, so there is nothing for a fact checker to open.
  let challenged = null;
  if (stage === 'full' && !b.fictional) {
    challenged = review(b, challenge);
    if (challenged.open.length) bad('fact check', `${challenged.open.length} item${challenged.open.length === 1 ? ' has' : 's have'} not been checked by someone who did not write the brief: ${challenged.open.slice(0, 6).map((x) => x.id).join(', ')}${challenged.open.length > 6 ? ' and more' : ''}`);
    challenged.failed.forEach((f) => bad(f.id, `the fact checker says this is ${f.verdict}: ${f.why}`));
    // An independent doubt about the choice outranks the count of customers.
    if (challenged.doubtful && r.confidence === 'public') r.confidence = 'guess';
  }
  return { pass: problems.length === 0, stage, problems, notes, words: readingLength(b), rank: r, challenged };
}

/** Every fact in a message has to rest on confirmed evidence, for every person it goes to. */
function backed(m, at, { bad, cites, byId }) {
  const text = plain(m.text);
  const claims = (m.claims || []).map((c) => ({ ...c, at: plain(c.words || '') }));
  for (const c of claims) {
    if (!c.at || !text.includes(c.at)) { bad(at, `lists a claim that is not in its text: "${c.words}"`); continue; }
    cites(at, c.evidence);
    const solid = (c.evidence || []).map((id) => byId.get(id)).filter((e) => e && e.check === 'confirmed' && e.level !== 'guess');
    if (!solid.length) bad(at, `says "${c.words}" with no confirmed evidence. Prove it or cut it`);
    else if (c.about === 'them') for (const to of m.to || []) {
      const who = plain(to).split(/[\s,(]+/)[0];
      if (!solid.some((e) => plain(`${e.customer || ''} ${e.says} ${e.source}`).includes(who))) bad(at, `says "${c.words}" to ${to}, but none of its evidence is about them. Prove it or send them a different message`);
    }
  }
  for (const s of sentences(m.text)) {
    const past = PAST.test(s);
    if (!past && !PAPERS.test(s)) continue;
    const line = plain(s), mine = claims.filter((c) => c.at && (line.includes(c.at) || c.at.includes(line)));
    if (!mine.length) bad(at, `states a fact that is not in "claims": "${s}"`);
    else if (past && SHARED.test(s) && !mine.some((c) => c.about === 'them')) bad(at, `talks about shared history: "${s}" Mark that claim "about": "them", with evidence for each person`);
  }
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
  const known = targets.filter((t) => t.known).length;
  if (p.route === 'accounts' && known * 2 > targets.length) bad('targets', `${known} of ${targets.length} already know the company, so replies would show goodwill, not demand. At least half must be new`);
  if (new Set(targets.map((t) => String(t.name).toLowerCase())).size !== targets.length) bad('targets', 'the same name appears twice');
  const yes = targets.filter((t) => t.firstYes).length;
  if (targets.length && yes !== 1) bad('targets', `mark exactly one as "firstYes" (found ${yes})`);

  const messages = p.messages || [];
  if (messages.length < LIMITS.messagesMin) bad('messages', `write at least ${LIMITS.messagesMin}`);
  messages.forEach((m, i) => {
    const at = `message ${i + 1}`;
    need(at, m, ['day', 'channel', 'text', 'to']);
    for (const to of m.to || []) if (!targets.some((t) => t.name === to)) bad(at, `is addressed to "${to}", which is not one of the targets`);
    if (!Array.isArray(m.claims)) bad(at, '"claims" is missing. List each fact it states, or use an empty list');
    backed(m, at, { bad, cites, byId });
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
  const provenWorth = r.chosen?.parts.find((x) => x.id === 'worth').evidence.some((e) => e.level === 'record' && e.check === 'confirmed');
  const outreachDays = tasks.filter((t) => t.outreach).map((t) => t.day);
  if (!provenWorth && !tasks.some((t) => t.asks && t.day <= Math.min(...outreachDays))) bad('tasks', 'nobody at the company has said whether this group pays. Add a task with "asks": true to find out before outreach starts');
  const minutes = tasks.reduce((n, t) => n + (Number(t.minutes) || 0), 0);
  const room = (Number(p.hoursPerWeek) || 0) * 120;
  if (minutes > room) bad('tasks', `add up to ${minutes} minutes, but two weeks at ${p.hoursPerWeek} hours a week is ${room}`);

  const rule = p.rule || {};
  need('rule', rule, ['tries', 'goodSign', 'ifQuiet', 'thenGroup']);
  if (rule.thenGroup) {
    if (rule.thenGroup === b.decision?.pick || !(b.groups || []).some((g) => g.id === rule.thenGroup)) bad('rule', '"thenGroup" must name a different group from the list');
    else if ((b.decision?.notChasing || []).some((n) => n.group === rule.thenGroup)) bad('rule', `"${rule.thenGroup}" is on the "notChasing" list, so it cannot also be the next group`);
    else if (r.groups.find((g) => g.id === rule.thenGroup).poor && !r.runnerUp?.poor) bad('rule', `the company says "${rule.thenGroup}" pays poorly, so it cannot be the next group`);
    else if (r.closeCall && r.runnerUp && r.runnerUp.score - r.groups.find((g) => g.id === rule.thenGroup).score >= CLOSE_CALL) bad('rule', `this was a close call, so "thenGroup" should be the runner-up, "${r.runnerUp.id}"`);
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
    const promise = String(f.after || '').match(PROMISE);
    if (promise) {
      cites(at, f.evidence);
      if (!(f.evidence || []).some((id) => byId.get(id)?.check === 'confirmed' && byId.get(id).level !== 'guess')) bad(at, `promises "${promise[0]}" on the company's behalf. Cite where the company says so in "evidence", or cut it`);
    }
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
  if (!['customer', 'draft', 'full'].includes(stage)) { console.error('--stage must be customer, draft or full'); process.exit(2); }
  let brief;
  try { brief = JSON.parse(readFileSync(join(dir, 'brief.json'), 'utf8')); }
  catch (e) { console.error(`Cannot read ${join(dir, 'brief.json')}: ${e.message}`); process.exit(2); }
  const out = check(brief, stage, loadChallenge(dir));
  if (args.includes('--json')) console.log(JSON.stringify(out, null, 2));
  else {
    const r = out.rank;
    r.groups.forEach((g) => console.log(`${String(g.score).padStart(3)}  ${g.name}`));
    if (r.winner) console.log(`\nConfidence: ${r.confidence}. Lead: ${r.gap} points.${r.closeCall ? ' Close call.' : ''}`);
    r.groups.filter((g) => g.poor).forEach((g) => console.log(`note  The company says "${g.id}" pays poorly, so it ranks below the others.`));
    out.notes.forEach((n) => console.log(`note  ${n}`));
    out.problems.forEach((p) => console.log(`FIX   ${p.where}: ${p.msg}`));
    console.log(out.pass ? `\nPASS  ${out.words} words` : `\nFAIL  ${out.problems.length} to fix`);
  }
  process.exit(out.pass ? 0 : 1);
}
