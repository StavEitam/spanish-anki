// Pure logic for the web app (no DOM), unit-tested with `node --test web/tests`.
import { fsrs, createEmptyCard, Rating, State } from "./vendor/ts-fsrs.mjs";

export { Rating, State };

// ---------------------------------------------------------------- placement
// Adaptive Yes/No test (Meara-style). Each round shows real words from one
// frequency band plus pseudo-words; the user taps the ones they know.
// A binary search over bands finds the highest band the user still knows.
export const BANDS = [10, 25, 50, 100, 200, 400, 800, 1500, 3000, 5000];
export const REAL_PER_ROUND = 8;
export const PSEUDO_PER_ROUND = 2;
export const PASS = 0.75;

export function newPlacement() {
  return { lo: 0, hi: BANDS.length - 1, best: -1, rounds: [], done: false };
}

export function currentBand(p) {
  return Math.floor((p.lo + p.hi) / 2);
}

// Pick words around a band rank: [0.7x, 1.4x] of the band.
export function roundWords(p, lemmas, pseudo, rng = Math.random) {
  const rank = BANDS[currentBand(p)];
  const from = Math.max(0, Math.floor(rank * 0.7) - 1);
  const to = Math.min(lemmas.length, Math.ceil(rank * 1.4));
  const pool = lemmas.slice(from, to);
  const real = sample(pool, REAL_PER_ROUND, rng).map((w) => ({ w, real: true }));
  const fake = sample(pseudo, PSEUDO_PER_ROUND, rng).map((w) => ({ w, real: false }));
  return shuffle([...real, ...fake], rng);
}

// Correct for guessing: (hits - falseAlarms) / (1 - falseAlarms).
export function score(items, knownSet) {
  const real = items.filter((i) => i.real), fake = items.filter((i) => !i.real);
  const h = real.filter((i) => knownSet.has(i.w)).length / Math.max(1, real.length);
  const f = fake.filter((i) => knownSet.has(i.w)).length / Math.max(1, fake.length);
  return { hits: h, falseAlarms: f, adjusted: f >= 1 ? 0 : Math.max(0, (h - f) / (1 - f)) };
}

export function answerRound(p, items, knownSet) {
  const band = currentBand(p);
  const s = score(items, knownSet);
  p.rounds.push({ band: BANDS[band], ...s, known: items.filter((i) => i.real && knownSet.has(i.w)).map((i) => i.w) });
  if (s.adjusted >= PASS) { p.best = Math.max(p.best, band); p.lo = band + 1; }
  else p.hi = band - 1;
  p.done = p.lo > p.hi;
  return p;
}

// Start learning at the passed band (words below are assumed known).
export function placementLevel(p) {
  return p.best < 0 ? 1 : BANDS[p.best];
}

export function overclaimed(p) {
  const fa = p.rounds.map((r) => r.falseAlarms);
  return fa.length > 0 && fa.reduce((a, b) => a + b, 0) / fa.length >= 0.5;
}

// ---------------------------------------------------------------- scheduling
export function scheduler(retention = 0.9) {
  return fsrs({ request_retention: retention, enable_fuzz: true });
}

export function newCard(now) { return createEmptyCard(now); }

export function reviveCard(c) {
  return { ...c, due: new Date(c.due), last_review: c.last_review ? new Date(c.last_review) : undefined };
}

// Card ids: "<lemma>|r" recognition (ES→HE), "<lemma>|p" production (HE→ES),
// "<lemma>|c<sentenceId>" cloze. A word starts with recognition only; production
// and clozes unlock once recognition has graduated to Review.
export function unlockedCardIds(word, cards) {
  const ids = [`${word.lemma}|r`];
  const r = cards[`${word.lemma}|r`];
  if (r && r.state === State.Review) {
    ids.push(`${word.lemma}|p`);
    for (const c of word.clozes) ids.push(`${word.lemma}|c${c.id}`);
  }
  return ids;
}

export function today(now = new Date()) {
  return now.toISOString().slice(0, 10);
}

// Next thing to study: the most overdue card, else a new word (respecting the
// daily limit and the user's level), else null.
export function nextItem(state, deck, now = new Date()) {
  const byLemma = new Map(deck.words.map((w) => [w.lemma, w]));
  let best = null;
  for (const [id, c] of Object.entries(state.cards)) {
    const due = new Date(c.due);
    if (due <= now && (!best || due < best.due)) best = { id, due };
  }
  // newly unlocked cards of introduced words are due immediately
  for (const lemma of state.introduced) {
    const w = byLemma.get(lemma);
    if (!w) continue;
    for (const id of unlockedCardIds(w, state.cards)) {
      if (!state.cards[id]) return { kind: "unlocked", id, word: w };
    }
  }
  if (best) return { kind: "review", id: best.id, word: byLemma.get(best.id.split("|")[0]) };
  const newToday = state.newLog.date === today(now) ? state.newLog.count : 0;
  if (newToday >= state.settings.newPerDay) return { kind: "limit" };
  const w = nextNewWord(state, deck);
  if (!w) return { kind: "end", coverage: Math.max(0, ...deck.coverage) };
  return { kind: "new", id: `${w.lemma}|r`, word: w };
}

export function nextNewWord(state, deck) {
  const seen = new Set(state.introduced);
  return deck.words.find((w) => w.rank >= state.level && !seen.has(w.lemma) && !state.known[w.lemma]) || null;
}

// ---------------------------------------------------------------- adaptation
// "Learns the user": the first exposure of each new word is recorded as
// known / easy / good / hard / again. If most recent new words were already
// known, suggest jumping ahead; if most were failed, suggest slowing down.
export const WINDOW = 8;

export function recordFirstExposure(state, lemma, outcome) {
  state.firstExposures.push({ lemma, outcome });
  if (state.firstExposures.length > 50) state.firstExposures.shift();
}

export function adaptationAdvice(state, deck) {
  const recent = state.firstExposures.slice(-WINDOW);
  if (recent.length < WINDOW || state.advice?.lastAt === state.firstExposures.length) return null;
  const easy = recent.filter((r) => r.outcome === "known" || r.outcome === "easy").length;
  const hard = recent.filter((r) => r.outcome === "again").length;
  if (easy >= 6) {
    const next = nextNewWord(state, deck);
    const from = next ? next.rank : state.level;
    return { type: "jump", from, to: Math.round(from * 1.5 + 20) };
  }
  if (hard >= 5 && state.settings.newPerDay > 5) {
    return { type: "slow", to: Math.max(5, Math.round(state.settings.newPerDay * 0.6)) };
  }
  return null;
}

export function applyAdvice(state, advice) {
  if (advice.type === "jump") state.level = advice.to;
  if (advice.type === "slow") state.settings.newPerDay = advice.to;
  state.advice = { lastAt: state.firstExposures.length };
}

// ---------------------------------------------------------------- state
export function emptyState() {
  return {
    v: 1, level: null, placement: null, known: {}, introduced: [], cards: {},
    newLog: { date: "", count: 0 }, firstExposures: [], advice: null,
    settings: { newPerDay: 10, retention: 0.9, showEnglish: true }, reviews: 0,
  };
}

// ---------------------------------------------------------------- utils
function sample(arr, n, rng) { return shuffle([...arr], rng).slice(0, n); }
function shuffle(a, rng) {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
