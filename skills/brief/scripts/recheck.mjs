#!/usr/bin/env node
/**
 * Day 14 and day 30: what got fixed, what came back, and what to do next.
 *
 *   node recheck.mjs <folder> --contacted 10 --conversations 1 --won 0
 *
 * Give running totals since the last change of message or customer. Results are
 * added to results.json. The next step comes from the rule in the brief.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { plain, readPage } from './page-text.mjs';

export function next(brief, history) {
  const { rule } = brief.plan;
  const name = (id) => brief.groups.find((g) => g.id === id)?.name || id;
  const now = history.at(-1);
  if (now.won > 0) return { do: 'keep', say: `You won ${now.won}. Ask what made them say yes, put it in the message, and contact the next ${rule.tries}.` };
  if (now.conversations >= rule.goodSign) return { do: 'keep', say: `${now.conversations} conversations is a good sign. Keep the same customer and message, and contact the next ${rule.tries}.` };
  if (now.contacted < rule.tries) return { do: 'finish', say: `Too early to tell. Contact ${rule.tries - now.contacted} more before changing anything.` };
  if (now.conversations > 0) return { do: 'learn', say: 'Some interest, but not enough to call. Ask those people what nearly stopped them, then contact the next batch with the same message.' };
  const alreadyChanged = history.slice(0, -1).some((h) => h.next === 'change-message');
  return alreadyChanged
    ? { do: 'change-customer', say: `Two rounds and no conversations. Switch to ${name(rule.thenGroup)} and write a new plan.` }
    : { do: 'change-message', say: `No conversations from ${now.contacted}. ${rule.ifQuiet}` };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const dir = resolve(args[0] && !args[0].startsWith('--') ? args[0] : '.');
  const num = (k) => {
    const i = args.indexOf(`--${k}`);
    if (i < 0) return null;
    const n = Number(args[i + 1]);
    if (!Number.isInteger(n) || n < 0) { console.error(`--${k} needs a whole number`); process.exit(2); }
    return n;
  };
  const brief = JSON.parse(readFileSync(join(dir, 'brief.json'), 'utf8'));
  const file = join(dir, 'results.json');
  const history = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [];

  const fixes = [];
  for (const [i, f] of (brief.fixes || []).entries()) {
    const page = brief.fictional ? { ok: false, why: 'fictional example' } : await readPage(f.done.url);
    let state = 'unknown';
    if (page.ok) {
      const has = !f.done.has || page.text.includes(plain(f.done.has));
      const gone = !f.done.hasNot || !page.text.includes(plain(f.done.hasNot));
      state = has && gone ? 'fixed' : 'open';
    }
    fixes.push({ fix: i + 1, state });
    console.log(`${state.padEnd(8)} fix ${i + 1}  ${f.done.url}${page.ok ? '' : `  (${page.why})`}`);
  }

  const contacted = num('contacted');
  if (contacted === null) console.log('\nAdd --contacted, --conversations and --won to get the next step.');
  else {
    const entry = { date: new Date().toLocaleDateString('en-CA'), contacted, conversations: num('conversations') ?? 0, won: num('won') ?? 0, fixes };
    history.push(entry);
    const n = next(brief, history);
    entry.next = n.do;
    writeFileSync(file, JSON.stringify(history, null, 2) + '\n');
    console.log(`\nNext: ${n.say}`);
  }
}
