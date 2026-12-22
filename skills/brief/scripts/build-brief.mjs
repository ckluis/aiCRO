#!/usr/bin/env node
/**
 * Turns a checked brief.json into one file anyone can open, print or email.
 *
 *   node build-brief.mjs <folder>        writes <folder>/brief.html
 *   node build-brief.mjs <folder> --unchecked   if no fact checker could run. The page says so.
 *
 * Refuses to build a brief that does not pass check-brief.mjs.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { check } from './check-brief.mjs';
import { loadChallenge } from './challenge.mjs';
import { LEVELS } from './score.mjs';
import { TOKENS, bars, confidence, esc, shortlist } from './parts.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2), unchecked = args.includes('--unchecked');
const dir = resolve(args.find((a) => !a.startsWith('--')) || '.');
const b = JSON.parse(readFileSync(join(dir, 'brief.json'), 'utf8'));
const result = check(b, unchecked ? 'draft' : 'full', loadChallenge(dir));
if (!result.pass) {
  console.error(`Not built. ${result.problems.length} to fix first:`);
  result.problems.forEach((p) => console.error(`  ${p.where}: ${p.msg}`));
  process.exit(1);
}
const r = result.rank, p = b.plan, d = b.decision;
const pick = r.groups.find((g) => g.id === d.pick);
const name = (id) => b.groups.find((g) => g.id === id)?.name || id;
const conf = d.override ? { label: 'Chosen by a person', note: `${d.override.by} overruled the ranking: ${d.override.why}` }
  : d.wanted ? { ...confidence(r), note: `The company asked for this kind of work. ${d.wanted.why}` } : confidence(r);
const against = result.challenged?.pick?.against;
const askFirst = p.tasks.some((t) => t.asks) && d.wouldChange.length;
const font = readFileSync(join(here, '../assets/archivo.woff2')).toString('base64');
const date = new Date(`${b.company.date}T12:00:00`).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });

// In a fictional example the sources do not exist, so they are shown but not linked.
const bare = (u) => u.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '');
const link = (u, text = bare(u)) => /^https?:/.test(u) && !b.fictional ? `<a href="${esc(u)}" rel="noopener">${esc(text)}</a>` : esc(text);
const refs = (ids) => (ids || []).map((id) => `<a class="ref" href="#${esc(id)}">${esc(id)}</a>`).join(' ');
const firstContact = Math.min(...p.tasks.filter((t) => t.outreach).map((t) => t.day));
const verdict = { right: 'The website is already aimed at the right people', partly: 'The website is only partly aimed at the right people', wrong: 'The website is aimed at the wrong people', unclear: 'The website does not say who it is for' }[b.currentTarget.verdict];
const lookFor = { accounts: 'Accounts to contact', partners: 'People and places that lead to them', places: 'Places to find them' }[p.route];

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${esc(b.company.name)} customer brief</title>
<style>
@font-face{font-family:"Archivo";src:url(data:font/woff2;base64,${font}) format("woff2");font-weight:100 900;font-stretch:62% 125%;font-display:swap}
${TOKENS}
.cover{background:var(--yellow)}.cover .in{display:grid;gap:clamp(32px,5vw,72px);grid-template-columns:minmax(0,1.05fr) minmax(0,1fr);align-items:end}
.cover h1{margin:18px 0 20px}.cover p{font-size:19px}.cover .sure{font-size:16px;margin-top:18px;padding-top:16px;border-top:2px solid var(--ink)}.sample{font-weight:700;border:2px solid var(--ink);padding:8px 12px;display:inline-block;margin-bottom:22px;font-size:15px}
h2{margin-bottom:18px}.lead{font-size:20px;margin-bottom:36px}section h3{margin:36px 0 12px}
.two{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:clamp(28px,5vw,72px)}.two h3:first-child{margin-top:0}.two+.two{margin-top:48px}
.why li{padding:14px 0;border-top:1px solid var(--line)}.why b{display:block}
.ref{font-size:13px;font-weight:700;color:var(--soft);text-decoration:none;white-space:nowrap}.ref:hover{text-decoration:underline}
dl.plan{display:grid;grid-template-columns:minmax(120px,200px) minmax(0,1fr);border-bottom:1px solid var(--line)}dl.plan>*{padding:16px 0;border-top:1px solid var(--line)}dt{font-weight:700;padding-right:20px}
.offer{background:var(--ink);color:#fff;padding:clamp(24px,3.5vw,44px);margin:36px 0}.offer p{font-size:clamp(21px,2.4vw,30px);line-height:1.28;font-weight:600;font-stretch:94%;max-width:none}.offer .small{font-size:15px;font-weight:400;font-stretch:100%;margin-bottom:12px}
table{border-collapse:collapse;width:100%}th,td{text-align:left;vertical-align:top;padding:12px 18px 12px 0;border-top:1px solid var(--line)}thead th{border-top:0;font-size:15px;color:var(--soft);font-weight:600}td:last-child,th:last-child{padding-right:0}
.yes td{background:var(--yellow);border-color:var(--yellow)}.yes td:first-child{padding-left:12px}.yes td:last-child{padding-right:12px}
.msgs{display:grid;gap:18px;grid-template-columns:repeat(auto-fit,minmax(min(100%,290px),1fr))}.msgs li{background:var(--wash);padding:22px;display:flex;flex-direction:column;gap:12px}.msgs .t{white-space:pre-line}
button{font:600 15px var(--sans);background:var(--ink);color:#fff;border:0;min-height:44px;padding:0 16px;cursor:pointer;align-self:start;margin-top:auto}
label{display:flex;gap:12px;align-items:flex-start;cursor:pointer}input[type=checkbox]{width:22px;height:22px;margin:2px 0 0;accent-color:var(--ink);flex:none}
.rule{background:var(--yellow);padding:clamp(22px,3vw,36px);margin-top:44px}.rule h3{margin-top:0}.rule li{padding:8px 0}
.fix{border-top:2px solid var(--ink);padding:26px 0 34px;display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.5fr);gap:18px 48px}.fix h3{margin:0 0 6px}
.swap{display:grid;gap:12px}.swap div{padding:16px 18px;background:#fff}.swap .new{background:#e4f2e9}.swap b{display:block;font-size:14px;margin-bottom:4px}.swap .old b{color:var(--red)}.swap .new b{color:var(--green)}
.src li{padding:14px 0;border-top:1px solid var(--line);display:grid;grid-template-columns:52px minmax(0,1fr);gap:4px 12px;overflow-wrap:anywhere}.src li:target{background:var(--yellow)}
.wash{background:var(--wash)}.band+.band:not(.wash):not(.cover){padding-top:0}.wash+.band{padding-top:clamp(48px,7vw,104px)!important}
@media(max-width:820px){.cover .in,.two,.fix{grid-template-columns:minmax(0,1fr)}}
@media(max-width:620px){dl.plan{grid-template-columns:minmax(0,1fr)}dt{padding-bottom:0!important}dd{border-top:0!important;padding-top:4px!important}
.stack thead{display:none}.stack tr{display:block;padding:14px 0;border-top:1px solid var(--line)}.stack td{display:block;border:0;padding:2px 0}.stack .yes{padding:14px 12px;background:var(--yellow)}.stack .yes td{padding-inline:0}.stack td[data-l=Who],.stack td[data-l=Minutes]{display:inline-block;margin-right:20px}.stack td[data-l]::before{content:attr(data-l) ": ";font-weight:600}}
@media print{body{font-size:10.5pt}.band{padding:22px 0}button{display:none}.fix,.msgs li,tr,.src li,.rule,.offer{break-inside:avoid}h2,h3{break-after:avoid}.cover{padding:28px}@page{margin:14mm}}
</style>
</head>
<body>
<header class="band cover"><div class="in">
  <div>
    ${b.fictional ? '<p class="sample">Fictional example. The company, people and sources are invented.</p>' : ''}
    <p>${esc(b.company.name)}, ${esc(date)}</p>
    <h1>Go after ${esc(pick.name.charAt(0).toLowerCase() === pick.name.charAt(0) || /^[A-Z]{2}/.test(pick.name) ? pick.name : pick.name.charAt(0).toLowerCase() + pick.name.slice(1))}</h1>
    <p>${esc(d.why)}</p>
    <p class="sure"><b>${esc(conf.label)}.</b> ${esc(conf.note)}${askFirst ? ` <b>Ask before you contact anyone:</b> ${esc(d.wouldChange[0].ask)}` : ''}${unchecked ? ' <b>Nobody has checked this independently.</b> Check each fact before you send a message.' : ''}</p>
  </div>
  ${shortlist(b, r)}
</div></header>
<main>
<section class="band" id="customer"><div class="in">
  <h2>${esc(verdict)}</h2>
  <p class="lead">Today it speaks to ${esc(b.currentTarget.who.charAt(0).toLowerCase() + b.currentTarget.who.slice(1))}. ${esc(b.currentTarget.why)} ${refs(b.currentTarget.evidence)}</p>
  <div class="two">
    <div>
      <h3>How the groups compare</h3>
      ${bars(r)}
      <h3>How sure this is</h3>
      <p>${esc(conf.label)}.${r.closeCall && r.runnerUp ? ` It was a close call: ${esc(r.runnerUp.name.charAt(0).toLowerCase() + r.runnerUp.name.slice(1))} ${r.gap ? `came ${Math.abs(r.gap)} point${Math.abs(r.gap) === 1 ? '' : 's'} ${r.gap > 0 ? 'behind' : 'ahead'}` : 'came level'}.` : ''}${d.confirmedBy ? ` Confirmed by ${esc(d.confirmedBy)}.` : ''}</p>
      ${against ? `<h3>The case against</h3>
      <p>${esc(against)}</p>` : ''}
    </div>
    <div>
      <h3>Why ${esc(pick.name.charAt(0).toLowerCase() + pick.name.slice(1))}</h3>
      <ul class="why">${pick.parts.map((x) => `<li><b>${esc(x.label)}: ${x.score} of 3</b>${esc(x.why)} ${refs(x.evidence.map((e) => e.id))}</li>`).join('')}</ul>
    </div>
  </div>
  <div class="two">
    ${d.notChasing.length ? `<div><h3>Who to stop chasing</h3><ul class="why">${d.notChasing.map((n) => `<li><b>${esc(name(n.group))}</b>${esc(n.why)}</li>`).join('')}</ul></div>` : ''}
    <div><h3>What could change this answer</h3><ul class="why">${d.wouldChange.map((q) => `<li><b>${esc(q.ask)}</b>${esc(q.flips)}</li>`).join('')}</ul></div>
  </div>
</div></section>

<section class="band wash" id="plan"><div class="in">
  <h2>How to win them</h2>
  <dl class="plan"><dt>What starts the search</dt><dd>${esc(p.trigger)}</dd><dt>What they use today</dt><dd>${esc(p.today)}</dd><dt>Why they would switch</dt><dd>${esc(p.switch)}</dd></dl>
  <div class="offer"><p class="small">The offer</p><p>${esc(p.offer)}</p></div>
  <div class="two">
    <div><h3>Proof you can use now</h3><ul class="why">${p.proof.map((x) => `<li>${esc(x.claim)} ${refs(x.evidence)}</li>`).join('')}</ul></div>
    ${p.proofGaps?.length ? `<div><h3>Proof you still need</h3><ul class="why">${p.proofGaps.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}
  </div>
</div></section>

<section class="band" id="targets"><div class="in">
  <h2>${esc(lookFor)}</h2>
  <p class="lead">Start with the marked one, because it is the easiest yes. Check that each is still current before you write.</p>
  <table class="stack"><thead><tr><th>Name</th><th>Why them</th><th>First step</th></tr></thead><tbody>
  ${p.targets.map((t) => `<tr${t.firstYes ? ' class="yes"' : ''}><td><b>${link(t.source, t.name)}</b></td><td>${esc(t.why)}</td><td data-l="First step">${esc(t.first)}</td></tr>`).join('\n  ')}
  </tbody></table>
  <h3>What to send</h3>
  <ul class="msgs">${p.messages.map((m, i) => `<li><b>Day ${esc(m.day)}. ${esc(m.channel)}</b>${m.subject ? `<span>Subject: ${esc(m.subject)}</span>` : ''}<p class="t" id="m${i}">${esc(m.text)}</p><button type="button" data-copy="m${i}">Copy message</button></li>`).join('')}</ul>
  <h3>The next two weeks, at ${esc(p.hoursPerWeek)} hours a week</h3>
  <table class="stack"><thead><tr><th>Day</th><th>Task</th><th>Who</th><th>Minutes</th></tr></thead><tbody>
  ${p.tasks.map((t, i) => `<tr><td data-l="Day" class="num">${esc(t.day)}</td><td><label><input type="checkbox" id="t${i}"><span>${esc(t.what)}<br><span class="soft small">Done when: ${esc(t.done.charAt(0).toLowerCase() + t.done.slice(1))}</span></span></label></td><td data-l="Who">${esc(t.owner)}</td><td data-l="Minutes" class="num">${esc(t.minutes)}</td></tr>`).join('\n  ')}
  </tbody></table>
  <div class="rule"><h3>When to change course</h3><ul>
    <li>After ${esc(p.rule.tries)} contacts, ${esc(p.rule.goodSign)} or more conversations means keep going with the next ${esc(p.rule.tries)}.</li>
    <li>No conversations: ${esc(p.rule.ifQuiet.charAt(0).toLowerCase() + p.rule.ifQuiet.slice(1))}</li>
    <li>Still none after another ${esc(p.rule.tries)}: switch to ${esc(name(p.rule.thenGroup).charAt(0).toLowerCase() + name(p.rule.thenGroup).slice(1))}.</li>
  </ul></div>
</div></section>

<section class="band wash" id="fixes"><div class="in">
  <h2>${b.fixes.length ? 'What to fix on the website' : 'Leave the website alone for now'}</h2>
  <p class="lead">${b.fixes.length ? 'Only problems this customer would meet on the way to buying are here.' : 'Nothing on it blocks this customer.'}</p>
  ${b.fixes.map((f) => `<article class="fix"><div><h3>${f.harm === 'stops' ? 'Stops the sale' : 'Raises doubt'}</h3><p>${esc(f.why)}</p><p class="small soft" style="margin-top:12px">${link(f.page)}, about ${esc(f.minutes)} minutes. ${f.beforeOutreach ? `Do this before day ${firstContact}, when outreach starts.` : 'Can wait until outreach is running.'}</p></div>
  <div class="swap"><div class="old"><b>On the site now</b>${esc(f.seen)}</div><div class="new"><b>Change to</b>${esc(f.after)}</div></div></article>`).join('\n  ')}
  ${b.backlog?.length ? `<h3>Leave for later</h3><ul class="why">${b.backlog.map((x) => `<li><b>${esc(x.what)}</b>${esc(x.why)}</li>`).join('')}</ul>` : ''}
</div></section>

<section class="band" id="sources"><div class="in">
  <h2>What this is based on</h2>
  <ul class="src">${b.evidence.map((e) => `<li id="${esc(e.id)}"><b>${esc(e.id)}</b><div><span class="level">${esc(LEVELS[e.level].label)}${e.check === 'confirmed' ? '' : e.check === 'wrong' ? ', found to be wrong' : ', not confirmed'}.</span> ${esc(e.says)}${e.quote ? ` <span class="soft">“${esc(e.quote)}”</span>` : ''}<br><span class="small">${link(e.source)}</span></div></li>`).join('')}</ul>
</div></section>
</main>
<script>{
const key='aicro:'+${JSON.stringify(`${b.company.name}:${b.company.date}`).replace(/</g, '\\u003c')};
let done={};try{done=JSON.parse(localStorage.getItem(key))||{}}catch{}
for(const c of document.querySelectorAll('input[type=checkbox]')){c.checked=!!done[c.id];c.addEventListener('change',()=>{done[c.id]=c.checked;try{localStorage.setItem(key,JSON.stringify(done))}catch{}})}
for(const x of document.querySelectorAll('[data-copy]'))x.addEventListener('click',async()=>{const el=document.getElementById(x.dataset.copy);let ok=true;
try{await navigator.clipboard.writeText(el.textContent)}catch{const s=getSelection();s.selectAllChildren(el);ok=document.execCommand('copy');s.removeAllRanges()}
x.textContent=ok?'Copied':'Select the text to copy it';setTimeout(()=>x.textContent='Copy message',1800)})
}</script>
</body>
</html>
`;
writeFileSync(join(dir, 'brief.html'), html);
console.log(`Built ${join(dir, 'brief.html')}. ${result.words} words, confidence: ${r.confidence}.`);
