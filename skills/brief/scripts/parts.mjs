/** Pieces shared by the brief and the project's landing page. */
import { CONFIDENCE } from './score.mjs';

export const esc = (s) => String(s ?? '').replace(/(?<=[\p{L}\d])'/gu, '’').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const TOKENS = `
:root{color-scheme:light;--yellow:#ffd51f;--ink:#141414;--soft:#54524c;--line:#d9d7d0;--paper:#fff;--wash:#f5f4f0;--red:#c8201a;--green:#0b6b3a;
--sans:"Archivo",system-ui,-apple-system,"Segoe UI",Helvetica,Arial,sans-serif}
*{box-sizing:border-box;min-width:0}
html{scroll-padding-top:24px}
body{margin:0;background:var(--paper);color:var(--ink);font:17px/1.55 var(--sans);overflow-x:clip;-webkit-text-size-adjust:100%}
h1,h2,h3,p,ul,ol,dl,dd,figure,blockquote{margin:0}ul,ol{padding:0;list-style:none}
h1,h2{font-weight:800;font-stretch:88%;line-height:1.04;letter-spacing:-.018em;text-wrap:balance}
h1{font-size:clamp(38px,5.4vw,70px)}h2{font-size:clamp(30px,3.7vw,48px)}h3{font-size:19px;line-height:1.3;font-weight:700}
p{max-width:66ch;text-wrap:pretty}a{color:inherit;text-underline-offset:.18em;text-decoration-thickness:.07em}
:focus-visible{outline:3px solid var(--ink);outline-offset:3px}
.band{padding:clamp(48px,7vw,104px) max(20px,5vw)}.in{max-width:1180px;margin-inline:auto}
.soft{color:var(--soft)}.small{font-size:15px;line-height:1.5}.num{font-variant-numeric:tabular-nums}
.short{display:grid}
.short li{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:20px;align-items:baseline;padding:13px 0;border-top:2px solid var(--ink);font-size:clamp(21px,2.3vw,29px);font-weight:700;font-stretch:90%;line-height:1.16}
.short li:last-child{border-bottom:2px solid var(--ink)}
.short small{display:block;font-size:15px;font-weight:500;font-stretch:100%;line-height:1.4;margin-top:3px}
.short s{text-decoration:line-through;text-decoration-color:var(--red);text-decoration-thickness:.12em;text-decoration-skip-ink:none}
.short .pick{position:relative;border-color:transparent;padding:32px 34px 32px}
.short .pick+li{border-top-color:transparent}
.short .pick svg{position:absolute;inset:0 -10px;width:calc(100% + 20px);height:100%;overflow:visible;pointer-events:none}
.short .pick path{fill:none;stroke:var(--red);stroke-width:5;stroke-linecap:round;vector-effect:non-scaling-stroke}
.bars{display:grid;gap:14px}.bars li{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:2px 14px;line-height:1.35}
.bars i{grid-column:1/-1;height:14px;background:color-mix(in srgb,var(--ink) 10%,transparent);display:block}
.bars i::before{content:"";display:block;height:100%;width:var(--w);background:var(--ink)}
.bars .top{font-weight:700}.bars .top i::before{background:var(--red)}
.level{font-weight:700}
@media print{*{print-color-adjust:exact;-webkit-print-color-adjust:exact}}
`;

const LOOP = '<svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path d="M70 5C34-3 1 8 1 48c0 40 30 50 60 48 30-2 39-20 38-50C98 12 70 2 38 6"/></svg>';

/** Every group in order: the choice is circled, the ones to stop chasing are struck out. */
export function shortlist(brief, r) {
  const stop = new Set(brief.decision.notChasing.map((n) => n.group));
  const next = brief.plan?.rule?.thenGroup;
  const groups = [...r.groups].sort((a, b) => (b.id === brief.decision.pick) - (a.id === brief.decision.pick));
  return `<ol class="short">${groups.map((g) => {
    const pick = g.id === brief.decision.pick;
    const note = pick ? 'Go after these first' : stop.has(g.id) ? 'Stop chasing' : g.id === next ? 'Next, if the first plan gets no answer' : 'Serve them, but do not go looking';
    return `<li${pick ? ' class="pick"' : ''}>${pick ? LOOP : ''}<span>${stop.has(g.id) ? `<s>${esc(g.name)}</s>` : esc(g.name)}<small>${note}</small></span><span class="num" aria-label="${g.score} out of 100">${g.score}</span></li>`;
  }).join('')}</ol>`;
}

export function bars(r) {
  return `<ol class="bars">${r.groups.map((g) => `<li${g === r.chosen ? ' class="top"' : ''}><span>${esc(g.name)}${g.poor ? ' <span class="soft small">The company says these pay poorly</span>' : ''}</span><span class="num">${g.score}</span><i style="--w:${g.score}%"></i></li>`).join('')}</ol>`;
}

export const confidence = (r) => CONFIDENCE[r.confidence];
