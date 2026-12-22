#!/usr/bin/env node
/** node skills/brief/scripts/test.mjs */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { capFor, rank } from './score.mjs';
import { check } from './check-brief.mjs';
import { next } from './recheck.mjs';
import { items, record, review } from './challenge.mjs';
import { plain, readPage, textOf } from './page-text.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const example = JSON.parse(readFileSync(join(here, '../../../demo/brief/brief.json'), 'utf8'));
const fresh = () => structuredClone(example);
const group = (b, id) => b.groups.find((g) => g.id === id);
/** Change the example and expect a problem that mentions `text`. */
const rejects = (text, change, stage) => {
  const b = fresh();
  change(b);
  const { pass, problems } = check(b, stage);
  assert.equal(pass, false, 'should not pass');
  assert.ok(problems.some((p) => `${p.where}: ${p.msg}`.includes(text)), `expected "${text}" in:\n${problems.map((p) => `${p.where}: ${p.msg}`).join('\n')}`);
};

test('the example passes', () => assert.deepEqual(check(fresh()).problems, []));

test('evidence limits the score', () => {
  const e = (level, c = 'confirmed', kind = 'host') => [{ level, check: c, kind }];
  assert.equal(capFor('buys', []), 1);
  assert.equal(capFor('buys', e('guess')), 1);
  assert.equal(capFor('need', e('market')), 2);
  assert.equal(capFor('buys', e('market')), 1, 'what a company says is not a sale');
  assert.equal(capFor('buys', e('together')), 1, 'a partnership is not a sale');
  assert.equal(capFor('buys', e('asking')), 1, 'asking is not buying');
  assert.equal(capFor('buys', e('bought', 'confirmed', null)), 1, 'an unknown kind of customer proves nothing about a group');
  assert.equal(capFor('buys', e('bought')), 3);
  assert.equal(capFor('buys', e('bought', 'unconfirmed')), 1);
  assert.equal(capFor('worth', e('bought')), 2, 'only company records prove worth');
  assert.equal(capFor('worth', e('record')), 3);
});
test('an inflated score is reported and never counted', () => {
  rejects('its evidence supports 1 at most', (b) => { group(b, 'renovation').scores.worth.score = 3; });
  const b = fresh();
  const before = rank(b).groups.find((g) => g.id === 'renovation').points;
  group(b, 'renovation').scores.worth.score = 3;
  assert.equal(rank(b).groups.find((g) => g.id === 'renovation').points, before);
});
test('company records can change the answer', () => {
  const b = fresh();
  b.evidence.push(...b.ifRecords.evidence);
  for (const g of b.groups) Object.assign(g.scores, b.ifRecords.scores[g.id]);
  assert.equal(rank(b).winner.id, 'hosts');
  assert.equal(rank(b).confidence, 'records');
  assert.equal(rank(fresh()).confidence, 'public');
});
test('one customer is not enough to be sure, however many pages repeat it', () => {
  const b = fresh();
  const [e1, e7] = ['E1', 'E7'].map((id) => b.evidence.find((e) => e.id === id));
  assert.notEqual(e1.source, e7.source);
  e7.customer = e1.customer.toUpperCase();
  assert.equal(rank(b).confidence, 'guess');
});
test('a tie is a close call', () => {
  const b = fresh();
  group(b, 'hosts').scores = structuredClone(group(b, 'households').scores);
  assert.equal(rank(b).closeCall, true);
});

test('a group the company says pays poorly cannot win or come next', () => {
  const b = fresh();
  b.evidence.push({ id: 'R9', level: 'record', says: 'Households lose money.', source: 'The owner', check: 'confirmed' });
  group(b, 'households').scores.worth = { score: 1, why: 'The owner says so.', evidence: ['R9'] };
  assert.equal(rank(b).winner.id, 'hosts');
  assert.ok(rank(b).groups.at(-1).poor);
  assert.notEqual(rank(b).runnerUp.id, 'households');
  b.decision.pick = 'hosts'; b.decision.wouldChange.forEach((q) => { q.to = 'agents'; });
  b.plan.rule.thenGroup = 'households';
  assert.ok(check(b).problems.some((p) => p.msg.includes('pays poorly')));
  b.evidence.at(-1).check = 'unconfirmed';
  assert.equal(rank(b).groups.some((g) => g.poor), false, 'only a confirmed record settles it');
});
test('an overruled ranking is judged on the group that was picked', () => {
  const b = fresh(); b.decision.pick = 'agents'; b.decision.override = { by: 'Renata', why: 'Two agents have signed.' };
  const r = rank(b);
  assert.equal(r.chosen.id, 'agents');
  assert.equal(r.runnerUp.id, 'households');
  assert.ok(r.gap < 0 && r.closeCall);
  assert.equal(r.confidence, 'guess', 'one agent is not two');
});
test('what the company asked for can lead, but only on its own words', () => {
  const b = fresh();
  b.decision.pick = 'hosts'; b.decision.wouldChange.forEach((q) => { q.to = 'agents'; });
  b.plan.rule.thenGroup = 'households';
  b.decision.wanted = { evidence: ['E2'], why: 'Renata wants more rentals.' };
  assert.ok(check(b).problems.some((p) => p.msg.includes('confirmed company record')));
  b.evidence.push({ id: 'R9', level: 'record', says: 'Renata wants more rentals.', source: 'Renata', check: 'confirmed' });
  b.decision.wanted.evidence = ['R9'];
  assert.deepEqual(check(b).problems, []);
  assert.equal(rank(b).chosen.id, 'hosts');
  b.decision.override = { by: 'Renata', why: 'x' };
  assert.ok(check(b).problems.some((p) => p.msg.includes('has both')));
});
test('a group that may be next is never written off', () => {
  rejects('cannot also be the next group', (b) => { b.decision.notChasing[0].group = 'hosts'; b.decision.wouldChange.forEach((q) => { delete q.to; }); });
  rejects('cannot be on the "notChasing" list', (b) => { b.decision.wouldChange[0].to = 'onetime'; }, 'customer');
  rejects('at least one question', (b) => { b.decision.wouldChange.forEach((q) => { delete q.to; }); }, 'customer');
  const b = fresh(); b.decision.notChasing = [];
  assert.equal(check(b).pass, true, 'nobody to stop chasing is a valid answer');
});
test('someone finds out whether the group pays before outreach', () => {
  const ask = (b) => b.plan.tasks.find((t) => t.asks);
  rejects('whether this group pays', (b) => { delete ask(b).asks; });
  rejects('whether this group pays', (b) => { ask(b).day = 9; });
});
test('facts in messages need proof, for everyone who gets them', () => {
  const say = (text, claims = [], to) => (b) => { Object.assign(b.plan.messages[0], { text, claims }, to && { to }); };
  const flown = { words: 'We worked on your house', about: 'them' };
  rejects('not in "claims"', say('We built a stair last year.'));
  rejects('not in "claims"', say('I can send insurance details.'));
  rejects('no confirmed evidence', say('We built a stair.', [{ words: 'We built a stair', evidence: [] }]));
  rejects('not in its text', say('Hello.', [{ words: 'We built a stair', evidence: ['E1'] }]));
  rejects('shared history', say('We worked on your house.', [{ words: flown.words, evidence: ['E1'] }]));
  rejects('none of its evidence is about them', say('We worked on your house.', [{ ...flown, evidence: ['E1'] }]));
  rejects('not one of the targets', say('Hello.', [], ['Nobody']));
  const b = fresh(); b.evidence[0].customer = 'Jordan M.';
  say('We worked on your house.', [{ ...flown, evidence: ['E1'] }], ['Jordan M., Trinity Park'])(b);
  assert.deepEqual(check(b).problems, []);
});
test('new website wording cannot make promises for the company', () => {
  rejects('on the company\'s behalf', (b) => { b.fixes[0].after = 'Email us and we will reply within one business day.'; });
  const b = fresh(); b.fixes[0].after = 'We reply the same day.'; b.fixes[0].evidence = ['E9'];
  assert.equal(check(b).pass, true);
});
test('business outreach is mostly to strangers', () => rejects('goodwill, not demand', (b) => {
  b.plan.route = 'accounts'; b.plan.targets.slice(0, 6).forEach((t) => { t.known = true; });
}));

test('customer stage does not need a plan', () => {
  const b = fresh(); delete b.plan; delete b.fixes;
  assert.equal(check(b, 'customer').pass, true);
  assert.equal(check(b).pass, false);
});
test('the pick follows the ranking unless a person overrules it', () => {
  rejects('scores highest', (b) => { b.decision.pick = 'agents'; }, 'customer');
  const b = fresh(); b.decision.pick = 'agents'; b.decision.override = { by: 'Renata', why: 'Two agents have signed.' };
  assert.equal(check(b, 'customer').pass, true);
});
test('public evidence needs a page and a quote', () => {
  rejects('needs a web address', (b) => { b.evidence[0].source = 'a review'; });
  rejects('exact words', (b) => { b.evidence[0].quote = ''; });
  rejects('not in the evidence list', (b) => { group(b, 'hosts').scores.buys.evidence = ['E99']; });
});
test('proof cannot rest on a guess', () => rejects('rests on guesses', (b) => { b.evidence.find((e) => e.id === 'E10').check = 'unconfirmed'; }));
test('targets are real, distinct, and have one first yes', () => {
  rejects('shows it exists', (b) => { b.plan.targets[1].source = 'somewhere'; });
  rejects('appears twice', (b) => { b.plan.targets[1].name = b.plan.targets[0].name; });
  rejects('exactly one', (b) => { b.plan.targets[1].firstYes = true; });
  rejects('name 5 to 10', (b) => { b.plan.targets.length = 3; });
});
test('messages can be sent as they are', () => {
  rejects('blank to fill in', (b) => { b.plan.messages[0].text += ' [insert offer]'; });
  rejects('stock phrase', (b) => { b.plan.messages[0].text = 'Just checking in.'; });
  rejects('Keep it to 120', (b) => { b.plan.messages[0].text = 'word '.repeat(121); });
  rejects('later day', (b) => { b.plan.messages[1].day = 1; });
});
test('the work fits the hours', () => rejects('two weeks at 1 hours a week is 120', (b) => { b.plan.hoursPerWeek = 1; }));
test('a close call falls back to the runner-up', () => rejects('should be the runner-up, "hosts"', (b) => { b.plan.rule.thenGroup = 'agents'; }));
test('fixes are few, checkable, and done before outreach', () => {
  rejects('list 5 at most', (b) => { b.fixes.push(b.fixes[3], b.fixes[3]); });
  rejects('"done" needs', (b) => { b.fixes[0].done = { url: 'https://a.example' }; });
  rejects('after outreach starts', (b) => { b.plan.tasks[1].day = 6; });
  rejects('no task does it', (b) => { delete b.plan.tasks[1].fix; });
  const b = fresh(); b.fixes = []; b.plan.tasks.forEach((t) => delete t.fix);
  assert.equal(check(b).pass, true, 'no fixes is a valid answer');
});
test('the brief stays brief', () => rejects('Keep it to 2500', (b) => { b.plan.trigger = 'word '.repeat(2500); }));

const real = () => { const b = fresh(); delete b.fictional; return b; };
const allHold = (b, change = {}) => items(b).map(({ id }) => ({ id, verdict: 'holds', why: 'Seen.', ...(id === 'pick' ? { against: 'Hosts may pay better.' } : {}), ...change[id] }));
const judged = (b, change) => record(b, null, allHold(b, change)).challenge;
test('a real brief needs a fact check by someone else', () => {
  const b = real();
  assert.equal(check(b, 'draft').pass, true);
  assert.ok(check(b).problems.some((p) => p.where === 'fact check'));
  assert.deepEqual(check(b, 'full', judged(b)).problems, []);
});
test('whatever does not hold has to be fixed', () => {
  const b = real();
  const { problems } = check(b, 'full', judged(b, { 'message 2': { verdict: 'unsupported', why: 'Nobody said so.' } }));
  assert.equal(problems.length, 1);
  assert.ok(problems[0].msg.includes('Nobody said so.'));
});
test('changing the words or the evidence under them reopens the check', () => {
  const b = real(), seen = judged(b);
  b.plan.messages[0].text += ' Thank you.';
  assert.deepEqual(review(b, seen).open.map((x) => x.id), ['message 1']);
  const c = real();
  c.evidence.find((e) => e.id === 'E10').says = 'Something else.';
  const open = review(c, seen).open.map((x) => x.id);
  assert.ok(open.includes('evidence E10') && open.includes('proof 2') && open.includes('message 2'));
  assert.ok(!open.includes('message 1') && !open.includes('evidence E1'));
});
test('the case against the pick is redone when the targets change', () => {
  const b = real(), seen = judged(b);
  b.plan.targets.pop();
  assert.ok(review(b, seen).open.some((x) => x.id === 'pick'));
});
test('a doubtful pick is allowed, but never called sure', () => {
  const b = real();
  assert.equal(check(b, 'full', judged(b)).rank.confidence, 'public');
  const doubt = check(b, 'full', judged(b, { pick: { verdict: 'doubtful' } }));
  assert.equal(doubt.pass, true);
  assert.equal(doubt.rank.confidence, 'guess');
  assert.equal(check(b, 'full', judged(b, { pick: { verdict: 'wrong' } })).pass, false);
});
test('verdicts are complete and well formed', () => {
  const b = real();
  assert.ok(record(b, null, [{ id: 'evidence E99', verdict: 'holds', why: 'x' }]).problems.length);
  assert.ok(record(b, null, [{ id: 'evidence E1', verdict: 'fine', why: 'x' }]).problems.length);
  assert.ok(record(b, null, [{ id: 'evidence E1', verdict: 'holds' }]).problems.length);
  assert.ok(record(b, null, [{ id: 'pick', verdict: 'holds', why: 'x' }]).problems.length, 'the case against is always written');
  assert.ok(record(b, null, []).problems.length);
});

test('results lead to the next step', () => {
  const r = (contacted, conversations, won = 0, n) => ({ contacted, conversations, won, next: n });
  assert.equal(next(example, [r(4, 0)]).do, 'finish');
  assert.equal(next(example, [r(10, 3)]).do, 'keep');
  assert.equal(next(example, [r(10, 1)]).do, 'learn');
  assert.equal(next(example, [r(3, 1, 1)]).do, 'keep');
  assert.equal(next(example, [r(10, 0)]).do, 'change-message');
  const last = next(example, [r(10, 0, 0, 'change-message'), r(10, 0)]);
  assert.equal(last.do, 'change-customer');
  assert.match(last.say, /Short-term rental hosts/);
});

test('page text matches quotes despite markup', () => {
  const t = textOf('<title>A &amp; B</title><style>x{}</style><p>We <b>don&rsquo;t</b>\n clean&nbsp;roofs</p><script>no()</script>');
  assert.equal(t, "a & b we don't clean roofs");
  assert.ok(t.includes(plain('We don’t clean roofs')));
});
test('private addresses are never opened', async () => {
  for (const u of ['http://localhost:3000', 'http://169.254.169.254/x', 'http://192.168.1.1', 'http://[::1]/', 'http://printer.local/', 'http://app.localhost/', 'file:///etc/passwd']) assert.equal((await readPage(u)).ok, false, u);
  const real = globalThis.fetch;
  globalThis.fetch = async () => new Response('<p>Hello</p>');
  try { assert.equal((await readPage('https://www.localnews.example/story')).ok, true, 'a public name that starts with "local" is fine'); }
  finally { globalThis.fetch = real; }
});
test('a dropped connection gets one more try', async () => {
  const real = globalThis.fetch;
  let tries = 0;
  globalThis.fetch = async () => { if (!tries++) throw new Error('dropped'); return new Response('<p>Hello</p>'); };
  try { assert.equal((await readPage('https://a.example')).text, 'hello'); assert.equal(tries, 2); }
  finally { globalThis.fetch = real; }
});

test('the built brief is self-contained and escapes what it is given', () => {
  const dir = mkdtempSync(join(tmpdir(), 'aicro-'));
  try {
    const b = fresh();
    b.company.name = '</script><img src=x onerror=alert(1)>';
    b.evidence[0].quote = '<script>alert(1)</script>';
    writeFileSync(join(dir, 'brief.json'), JSON.stringify(b));
    const run = () => spawnSync(process.execPath, [join(here, 'build-brief.mjs'), dir], { encoding: 'utf8' });
    const ok = run();
    assert.equal(ok.status, 0, ok.stderr);
    const html = readFileSync(join(dir, 'brief.html'), 'utf8');
    assert.ok(!html.includes('<img src=x') && !html.includes('<script>alert'));
    assert.equal(html.match(/<\/script>/g).length, 1);
    assert.ok(!/(?:src|href)="https?:/.test(html), 'nothing loads or links out in a fictional brief');
    delete b.plan; writeFileSync(join(dir, 'brief.json'), JSON.stringify(b));
    assert.equal(run().status, 1, 'refuses a brief that does not pass');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
