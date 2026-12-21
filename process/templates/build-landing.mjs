#!/usr/bin/env node
/**
 * Builds index.html and assets/landing.css.
 *
 *   node process/templates/build-landing.mjs [repoRoot]
 *
 * Every score, quote and rejection on the page comes from running the real
 * scripts on demo/brief/brief.json, so the page cannot claim what the tool does
 * not do. Edit assets/landing.html or assets/landing.src.css, then run this.
 */
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { rank } from '../../skills/brief/scripts/score.mjs';
import { LIMITS, check } from '../../skills/brief/scripts/check-brief.mjs';
import { TOKENS, bars, confidence, esc, shortlist } from '../../skills/brief/scripts/parts.mjs';

const root = resolve(process.argv[2] || join(fileURLToPath(import.meta.url), '../../..'));
const read = (f) => readFileSync(join(root, f), 'utf8');
const brief = JSON.parse(read('demo/brief/brief.json'));
const result = check(brief);
if (!result.pass) { console.error('The example brief does not pass its own check.'); process.exit(1); }

/* the same company, with its own records added */
const withRecords = structuredClone(brief);
withRecords.evidence.push(...brief.ifRecords.evidence);
for (const g of withRecords.groups) Object.assign(g.scores, brief.ifRecords.scores[g.id]);
const after = rank(withRecords);
if (after.winner.id === result.rank.winner.id) { console.error('The page says the answer changes, but it does not.'); process.exit(1); }

/* the example, broken on purpose */
const broken = structuredClone(brief);
broken.groups[3].scores.worth.score = 3;
broken.plan.messages[2].text = 'Hi [First name], just checking in on the two openings near you.';
broken.plan.tasks[6].minutes = 300;
broken.plan.tasks[1].day = 9;
const failed = check(broken).problems;
if (failed.length !== 4) { console.error(`Expected 4 problems in the broken example, got ${failed.length}.`); process.exit(1); }

const pick = result.rank.winner;
const dots = (n) => `<span class="dots" role="img" aria-label="${n} of 3">${[1, 2, 3].map((i) => `<i${i <= n ? ' class="on"' : ''}></i>`).join('')}</span>`;
const m = brief.plan.messages[0], f = brief.fixes[2];
const values = {
  COMPANY: esc(brief.company.name),
  SHORTLIST: shortlist(brief, result.rank),
  WHY: `<ul class="crit">${pick.parts.map((p) => `<li><b>${esc(p.label)}</b>${dots(p.score)}<p>${esc(p.why)}</p></li>`).join('')}</ul>`,
  MESSAGE: `<b>Day ${m.day}. ${esc(m.channel)}</b><p class="bubble">${esc(m.text)}</p>`,
  FIX: `<div class="swap"><div class="old"><b>On the site now</b><span>${esc(f.seen)}</span></div><div class="new"><b>Change to</b>${esc(f.after)}</div></div>`,
  PUBLIC: bars(result.rank),
  PUBLIC_NOTE: `${esc(confidence(result.rank).label)}. A lead of ${result.rank.gap} points, so a close call.`,
  RECORDS: bars(after),
  RECORDS_NOTE: `${esc(confidence(after).label)}. A lead of ${after.gap} points.`,
  RECORDS_WHY: 'Rental hosts turned out to be nearly half of recent jobs, and each one left the company more money after travel.',
  WORDS: result.words.toLocaleString('en-US'),
  WORD_LIMIT: LIMITS.briefWords.toLocaleString('en-US'),
  REJECTED: failed.map((p) => `<mark>FIX</mark> ${esc(p.where)}: ${esc(p.msg)}`).join('\n\n') + `\n\n<mark>FAIL</mark> ${failed.length} to fix`,
  GOOD: brief.plan.rule.goodSign,
  TRIES: brief.plan.rule.tries,
};

const page = read('assets/landing.html').replace(/\{\{([A-Z_]+)\}\}/g, (all, k) => {
  if (!(k in values)) { console.error(`Nothing to put in ${all}`); process.exit(1); }
  return values[k];
});
mkdirSync(join(root, 'assets/fonts'), { recursive: true });
for (const file of ['archivo.woff2', 'archivo-LICENSE.txt']) copyFileSync(join(root, 'skills/brief/assets', file), join(root, 'assets/fonts', file));
writeFileSync(join(root, 'assets/landing.css'), read('assets/landing.src.css').replace('/* @TOKENS */', () => TOKENS.trim()));
writeFileSync(join(root, 'index.html'), page);
console.log(`Built index.html (${Math.round(page.length / 1024)} KB).`);
