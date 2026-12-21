/**
 * How aiCRO ranks customer groups. The model proposes scores; this file decides
 * what they are allowed to be worth, so the ranking cannot outrun its evidence.
 */
export const CRITERIA = [
  { id: 'buys',  weight: 3, label: 'Already buys', ask: 'Do people like this already buy from the company?' },
  { id: 'need',  weight: 2, label: 'Pressing need', ask: 'Is something making them look now?' },
  { id: 'worth', weight: 2, label: 'Worth winning', ask: 'Is one of these customers worth the effort?' },
  { id: 'reach', weight: 2, label: 'Reachable', ask: 'Can the company get in front of them with the hours it has?' },
  { id: 'win',   weight: 2, label: 'Winnable', ask: 'Would they pick this company over what they use today?' },
];

/** Evidence levels, strongest first. `cap` is the highest score (0-3) each can support. */
export const LEVELS = {
  record: { cap: 3, label: 'Company record', means: 'jobs, invoices, quotes or lost deals from the company itself' },
  bought: { cap: 3, label: 'Seen buying', means: 'a review, case study, portfolio piece or named customer' },
  asking: { cap: 3, label: 'Seen asking', means: 'a job post, tender, forum question or inquiry' },
  market: { cap: 2, label: 'Market fact', means: 'a published price, directory, competitor page or benchmark' },
  guess:  { cap: 1, label: 'Guess', means: 'reasoning with nothing to point at' },
};

export const MAX_POINTS = CRITERIA.reduce((n, c) => n + c.weight * 3, 0);
export const CLOSE_CALL = 8; // points out of 100

/** Unchecked evidence is worth no more than a guess; evidence found to be wrong is worth nothing. */
export function capFor(criterion, evidence) {
  let cap = 1;
  for (const e of evidence) {
    if (e.check === 'wrong') continue;
    let c = e.check === 'confirmed' ? LEVELS[e.level]?.cap ?? 1 : 1;
    // Only the company's own numbers can prove that a customer is worth the most.
    if (criterion === 'worth' && e.level !== 'record') c = Math.min(c, 2);
    cap = Math.max(cap, c);
  }
  return cap;
}

const pct = (n, max) => Math.round((n / max) * 100);

export function rank(brief) {
  const byId = new Map((brief.evidence || []).map((e) => [e.id, e]));
  const groups = (brief.groups || []).map((g) => {
    const parts = CRITERIA.map((c) => {
      const s = g.scores?.[c.id] || {};
      const evidence = (s.evidence || []).map((id) => byId.get(id)).filter(Boolean);
      const cap = capFor(c.id, evidence);
      const asked = Number(s.score) || 0;
      return { ...c, asked, cap, score: Math.max(0, Math.min(asked, cap)), why: s.why || '', evidence };
    });
    const points = parts.reduce((n, p) => n + p.score * p.weight, 0);
    return { id: g.id, name: g.name, who: g.who, parts, points, score: pct(points, MAX_POINTS) };
  }).sort((a, b) => b.points - a.points);

  const [first, second] = groups;
  if (!first) return { groups, winner: null };

  // Does the answer survive if any one question is ignored?
  const flips = CRITERIA.filter((c) => {
    const without = groups
      .map((g) => ({ id: g.id, points: g.points - g.parts.find((p) => p.id === c.id).score * c.weight }))
      .sort((a, b) => b.points - a.points);
    const firstNow = without.find((g) => g.id === first.id).points;
    return without.some((g) => g.id !== first.id && g.points >= firstNow);
  }).map((c) => c.id);

  const gap = second ? first.score - second.score : 100;
  const part = (id) => first.parts.find((p) => p.id === id);
  const cited = (id, levels) => part(id).evidence.filter((e) => e.check === 'confirmed' && levels.includes(e.level));
  const sources = new Set(cited('buys', ['bought', 'asking', 'record']).map((e) => e.source));

  let confidence = 'guess';
  if (cited('buys', ['record']).length && cited('worth', ['record']).length) confidence = 'records';
  else if (sources.size >= 2) confidence = 'public';

  return { groups, winner: first, runnerUp: second || null, gap, flips, closeCall: gap < CLOSE_CALL || flips.length > 0, confidence };
}

export const CONFIDENCE = {
  records: { label: 'Backed by company records', note: 'The company’s own sales show this group buys and is worth it.' },
  public:  { label: 'Backed by public evidence', note: 'At least two public sources show this group buying. What they are worth is still an estimate.' },
  guess:   { label: 'A guess to test', note: 'Too little proof that this group buys. The two-week plan is the test.' },
};
