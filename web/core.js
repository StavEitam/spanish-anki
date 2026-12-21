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

// Local calendar day (the learner's midnight, not UTC's).
export function today(now = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
}

// Next thing to study: the most overdue card, else a new word (respecting the
// daily limit and the user's level), else null.
export const CHECK_GAP_MS = 45_000;

// Introduce a new word: counts toward today's new words; its first test comes later.
export function introduceWord(state, lemma, now = new Date()) {
  if (state.introduced.includes(lemma)) return;
  state.introduced.push(lemma);
  (state.seenAt ??= {})[lemma] = now.getTime();
  const t = today(now);
  state.newLog = state.newLog.date === t ? { date: t, count: state.newLog.count + 1 } : { date: t, count: 1 };
}

// "Super like": the learner is sure they know the word. Mark it known and drop all
// its cards, so it is never asked again.
export function superKnow(state, lemma) {
  state.known[lemma] = true;
  for (const k of Object.keys(state.cards)) if (k.startsWith(`${lemma}|`)) delete state.cards[k];
}

// Today's progress: cards done today and what is left (due now + checks + new words).
export function todayPlan(state, now = new Date()) {
  const done = state.days?.[today(now)] || 0;
  const due = Object.values(state.cards).filter((c) => new Date(c.due) <= now).length;
  const checks = state.introduced.filter((l) => !state.known[l] && !state.cards[`${l}|r`] && state.seenAt?.[l]).length;
  const newToday = state.newLog.date === today(now) ? state.newLog.count : 0;
  const fresh = Math.max(0, state.settings.newPerDay - newToday);
  // each new word is two steps today: the intro and its first check
  return { done, left: due + checks + 2 * fresh, due, checks, fresh };
}

export function nextItem(state, deck, now = new Date()) {
  const byLemma = new Map(deck.words.map((w) => [w.lemma, w]));
  let best = null;
  for (const [id, c] of Object.entries(state.cards)) {
    const due = new Date(c.due);
    if (due <= now && (!best || due < best.due)) best = { id, due };
  }
  // A new word is first introduced (shown with its meaning, no test). Its first
  // test ("check") comes a little later, after other cards, so it is a real recall.
  // Cards unlocked later (production, cloze) are due immediately.
  let check = null;
  for (const lemma of state.introduced) {
    const w = byLemma.get(lemma);
    if (!w || state.known[lemma]) continue;
    for (const id of unlockedCardIds(w, state.cards)) {
      if (state.cards[id]) continue;
      if (id.endsWith("|r")) {
        const t = state.seenAt?.[lemma];
        const item = { kind: "check", id, word: w };
        if (t && now - t < CHECK_GAP_MS) { if (!check || t < check.t) check = { ...item, t }; continue; }
        return item;
      }
      return { kind: "unlocked", id, word: w };
    }
  }
  const strip = (c) => c && { kind: c.kind, id: c.id, word: c.word };
  if (best) return { kind: "review", id: best.id, word: byLemma.get(best.id.split("|")[0]) };
  const newToday = state.newLog.date === today(now) ? state.newLog.count : 0;
  if (newToday >= state.settings.newPerDay) return strip(check) || { kind: "limit" };
  const w = nextNewWord(state, deck);
  if (!w) {
    if (check) return strip(check);
    const g = currentGate(state, deck);
    if (g && nextNewWord(state, deck, true)) return { kind: "gate", gate: g };
    return { kind: "end", coverage: Math.max(0, ...deck.coverage) };
  }
  return { kind: "new", id: `${w.lemma}|r`, word: w };
}

// New words come lesson by lesson (small themed groups, see units()), so the
// words you meet on one day belong together.
export function nextNewWord(state, deck, ignoreGate = false) {
  const seen = new Set(state.introduced);
  const gate = ignoreGate ? null : currentGate(state, deck);
  const st = gate ? stageMap(deck) : null;
  return studyOrder(deck).find((w) => w.rank >= state.level && !seen.has(w.lemma) && !state.known[w.lemma]
    && (!gate || st.get(w.lemma) <= gate.afterStage)) || null;
}

// ---------------------------------------------------------------- gates
// A threshold test closes every stage; a bigger summary test closes every
// SUMMARY_EVERY stages. Words of later stages stay locked until it is passed.
export const GATE_PASS = 0.8;
export const SUMMARY_EVERY = 5;
const MIN_GATE_WORDS = 5;

const _stageMap = new WeakMap();
function stageMap(deck) {
  if (!_stageMap.has(deck)) _stageMap.set(deck, new Map(units(deck).flatMap((u) => u.words.map((w) => [w.lemma, u.stage]))));
  return _stageMap.get(deck);
}

const _gates = new WeakMap();
export function gates(deck) {
  if (_gates.has(deck)) return _gates.get(deck);
  const out = [];
  const sts = stages(deck);
  sts.forEach((st, i) => {
    out.push({ id: `gate${st.stage}`, kind: "stage", afterStage: st.stage, stages: [st.stage],
               title: `מבחן סף · ${st.title}`, words: st.words, n: 20 });
    if ((i + 1) % SUMMARY_EVERY === 0) {
      const group = sts.slice(i + 1 - SUMMARY_EVERY, i + 1);
      out.push({ id: `summary${group[0].stage}-${st.stage}`, kind: "summary", afterStage: st.stage,
                 stages: group.map((g) => g.stage), title: `מבחן מסכם · שלבים ${group[0].stage}–${st.stage}`,
                 words: group.flatMap((g) => g.words), n: 30 });
    }
  });
  _gates.set(deck, out);
  return out;
}

// Words of a gate the learner actually studies (not below their level, not marked known).
function gateWords(state, g) {
  return g.words.filter((w) => w.rank >= (state.level ?? 0) && !state.known[w.lemma]);
}

export function gateInfo(state, g) {
  const rel = gateWords(state, g);
  const learned = rel.filter((w) => state.introduced.includes(w.lemma));
  const best = state.quizzes?.[g.id]?.best ?? null;
  const skip = rel.length - learned.length === 0 && learned.length < MIN_GATE_WORDS;  // too little to test
  return { total: rel.length, learned: learned.length, best, ready: learned.length === rel.length,
           passed: skip || (learned.length === rel.length && (best ?? 0) >= GATE_PASS), words: learned };
}

// The first gate not passed: it blocks every stage after its afterStage.
export function currentGate(state, deck) {
  for (const g of gates(deck)) if (!gateInfo(state, g).passed) return g;
  return null;
}

// The quiz for a gate: over the words learned; before they are learned, a
// "skip ahead" test over all of them (pass with 90% to mark them known).
export function gateQuiz(state, g) {
  const info = gateInfo(state, g);
  const words = info.ready ? info.words : gateWords(state, g);
  // a skip-ahead attempt is stored apart, so it can never count as the real pass
  return { id: info.ready ? g.id : `${g.id}-skip`, gateId: g.id, skip: !info.ready, title: g.title,
           stage: g.afterStage, words, n: Math.min(g.n, words.length) };
}

// The general final test: a sample of everything learned so far.
export function finalQuiz(state, deck) {
  const set = new Set(state.introduced);
  const words = deck.words.filter((w) => set.has(w.lemma));
  return { id: "final", title: "מבחן מסכם כללי", words, n: Math.min(30, words.length) };
}

const _order = new WeakMap();
export function studyOrder(deck) {
  if (!_order.has(deck)) _order.set(deck, units(deck).flatMap((u) => u.words));
  return _order.get(deck);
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
// Progress lives only in this browser. Remind to back up once a week of use, and
// warn when Safari may wipe storage (a site not on the Home Screen loses its data
// after 7 days without a visit).
export const BACKUP_DAYS = 7;
export function backupDue(state, now = new Date()) {
  if (!state.reviews) return false;
  if (!state.lastBackup) return true;
  return (now - new Date(state.lastBackup)) / 86400000 >= BACKUP_DAYS;
}

export function emptyState() {
  return {
    v: 1, level: null, placement: null, known: {}, introduced: [], cards: {},
    newLog: { date: "", count: 0 }, firstExposures: [], advice: null,
    settings: { newPerDay: 8, retention: 0.9, showEnglish: true }, reviews: 0,
    days: {},  // "YYYY-MM-DD" -> reviews done that day (streak + history)
  };
}

// ---------------------------------------------------------------- streak
export function recordStudy(state, now = new Date()) {
  state.days ??= {};
  const t = today(now);
  state.days[t] = (state.days[t] || 0) + 1;
}

// Consecutive days with at least one review, ending today (or yesterday, so the
// streak isn't shown as broken before today's session).
export function streak(state, now = new Date()) {
  const days = state.days || {}, frozen = state.frozen || {};
  const d = new Date(now);
  if (!days[today(d)]) d.setDate(d.getDate() - 1);
  let n = 0;
  // a frozen day (streak freeze) keeps the streak alive without adding to it
  for (;;) {
    const t = today(d);
    if (days[t]) n++; else if (!frozen[t]) break;
    d.setDate(d.getDate() - 1);
  }
  return n;
}

// ---------------------------------------------------------------- undo
// A snapshot of exactly what one rating changes, so it can be put back.
export function snapshot(state, id) {
  const lemma = id.split("|")[0];
  return JSON.parse(JSON.stringify({
    id, card: state.cards[id] ?? null, introduced: state.introduced.includes(lemma), lemma,
    known: !!state.known[lemma], newLog: state.newLog, fe: state.firstExposures.length,
    reviews: state.reviews, days: state.days || {}, seenAt: state.seenAt?.[lemma] ?? null,
  }));
}
export function restore(state, s) {
  if (s.card) state.cards[s.id] = s.card; else delete state.cards[s.id];
  if (!s.introduced) state.introduced = state.introduced.filter((l) => l !== s.lemma);
  if (!s.known) delete state.known[s.lemma];
  state.newLog = s.newLog;
  state.firstExposures = state.firstExposures.slice(0, s.fe);
  state.reviews = s.reviews;
  state.days = s.days;
  state.seenAt ??= {};
  if (s.seenAt == null) delete state.seenAt[s.lemma]; else state.seenAt[s.lemma] = s.seenAt;
}

// ---------------------------------------------------------------- dictionary
// Search Spanish (accents optional, conjugated forms too), Hebrew or English.
export function search(deck, query, conj = {}, limit = 30) {
  const q = normalize(query || "");
  if (!q) return [];
  const heb = /[\u0590-\u05FF]/.test(q);
  const scored = [];
  for (const w of deck.words) {
    let s = 0;
    if (heb) {
      const he = w.he.split(/[,;()]/).map((x) => x.trim());
      if (he.includes(q)) s = 3; else if (w.he.includes(q)) s = 2;
    } else {
      const l = normalize(w.lemma);
      if (l === q) s = 4;
      else if (l.startsWith(q)) s = 3;
      else if (Object.values(conj[w.lemma] || {}).flat().some((f) => f && normalize(f) === q)) s = 3;
      else if (w.fem && normalize(w.fem) === q) s = 3;
      else if (q.length > 2 && (w.en || "").toLowerCase().split(/[,;()]\s*|\s+/).includes(q)) s = 2;
      else if (q.length > 2 && l.includes(q)) s = 1;
    }
    if (s) scored.push([s, w]);
  }
  return scored.sort((a, b) => b[0] - a[0] || a[1].rank - b[1].rank).slice(0, limit).map((x) => x[1]);
}

export function wordStatus(state, lemma) {
  if (state.known[lemma]) return "known";
  const r = state.cards[`${lemma}|r`];
  if (!r) return state.introduced.includes(lemma) ? "learning" : "new";
  return r.state === State.Review ? "learned" : "learning";
}

// ---------------------------------------------------------------- utils
function sample(arr, n, rng) { return shuffle([...arr], rng).slice(0, n); }
function shuffle(a, rng) {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

// ---------------------------------------------------------------- progress
// Where the learner stands: words learned / in progress / known, an estimated
// vocabulary size, the share of everyday speech those words cover, and a rough
// CEFR band (vocabulary-size heuristics, not an official test).
export const CEFR = [[300, "Pre-A1"], [600, "A1"], [1200, "A2"], [2500, "B1"], [4500, "B2"], [Infinity, "C1+"]];

export function progress(state, deck, placement) {
  const byLemma = new Map(deck.words.map((w) => [w.lemma, w]));
  const rankOf = new Map(placement.lemmas.map((l, i) => [l, i + 1]));
  const learned = [], learning = [];
  for (const lemma of state.introduced) {
    const c = state.cards[`${lemma}|r`];
    (c && c.state === State.Review ? learned : learning).push(lemma);
  }
  const known = Object.keys(state.known);
  const assumed = Math.max(0, (state.level || 1) - 1);  // below the placement level
  const knownRanks = new Set();
  for (let r = 1; r <= assumed; r++) knownRanks.add(r);
  for (const l of [...learned, ...known]) {
    const r = byLemma.get(l)?.rank ?? rankOf.get(l);
    if (r) knownRanks.add(r);
  }
  let share = 0;
  for (const r of knownRanks) share += placement.share?.[r - 1] || 0;
  const size = knownRanks.size;
  const cefr = CEFR.find(([n]) => size < n)[1];
  return { learned: learned.length, learning: learning.length, known: known.length, assumed,
           vocabulary: size, coverage: share / 1e4, cefr };
}

// ---------------------------------------------------------------- lessons & quizzes
// deck.lessons (built by src/vocab/lessons.py): frequency stages of 100 words,
// each cut into themed lessons of ~8. Older decks without lessons fall back to
// plain units of 50 ranks.
export const UNIT_SIZE = 50;

export function units(deck) {
  const byLemma = new Map(deck.words.map((w) => [w.lemma, w]));
  if (deck.lessons?.length) {
    const out = deck.lessons.map((L, index) => ({ id: L.id, index, stage: L.stage, title: L.title,
      words: L.words.map((l) => byLemma.get(l)).filter(Boolean) })).filter((u) => u.words.length);
    const inLessons = new Set(out.flatMap((u) => u.words.map((w) => w.lemma)));
    const rest = deck.words.filter((w) => !inLessons.has(w.lemma)).sort((a, b) => a.rank - b.rank);
    if (rest.length) out.push({ id: "rest", index: out.length, stage: (out.at(-1)?.stage ?? 0) + 1,
                                title: "מילים נוספות", words: rest });
    return out;
  }
  const out = [];
  for (const w of [...deck.words].sort((a, b) => a.rank - b.rank)) {
    const i = Math.floor((w.rank - 1) / UNIT_SIZE);
    (out[i] ||= { id: `u${i}`, index: i, stage: i + 1, title: `מילים ${i * UNIT_SIZE + 1}–${(i + 1) * UNIT_SIZE}`,
                  words: [] }).words.push(w);
  }
  return out.filter(Boolean);
}

// Stages group lessons; each stage has its own summary quiz over all its words.
export function stages(deck) {
  const out = new Map();
  for (const u of units(deck)) {
    if (!out.has(u.stage)) out.set(u.stage, { id: `stage${u.stage}`, stage: u.stage, title: `שלב ${u.stage}`,
                                              lessons: [], words: [] });
    const st = out.get(u.stage);
    st.lessons.push(u); st.words.push(...u.words);
  }
  return [...out.values()];
}

export function unitStatus(unit, state) {
  const introduced = unit.words.filter((w) => state.introduced.includes(w.lemma) || state.known[w.lemma]).length;
  const best = state.quizzes?.[unit.id]?.best ?? null;
  return { introduced, total: unit.words.length, best, done: introduced === unit.words.length };
}

// The lesson new words are coming from, and the first finished lesson whose
// quiz has not been taken yet (the dashboard suggests it).
export function lessonFocus(state, deck) {
  const next = nextNewWord(state, deck);
  const us = units(deck);
  const current = next ? us.find((u) => u.words.includes(next)) : null;
  const quizDue = us.find((u) => {
    const st = unitStatus(u, state);
    return st.done && st.best == null && u.words.some((w) => state.introduced.includes(w.lemma));
  }) || null;
  return { current, currentStatus: current && unitStatus(current, state), quizDue };
}

const first = (he) => he.split(/[,;]/)[0].replace(/\s*\([^)]*\)/g, "").trim();
export const normalize = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

// Mixed quiz: ES→HE and HE→ES multiple choice, cloze multiple choice, typed answers.
export function buildQuiz(unit, deck, n = unit.n ?? Math.min(12, unit.words.length), rng = Math.random) {
  const pool = deck.words;
  const words = shuffle([...unit.words], rng).slice(0, n);
  const kinds = ["es2he", "he2es", "cloze", "type"];
  return words.map((w, i) => {
    let kind = kinds[i % kinds.length];
    if (kind === "cloze" && !w.clozes.length) kind = "es2he";
    const others = shuffle(pool.filter((o) => o.lemma !== w.lemma && first(o.he) !== first(w.he)), rng);
    const samePos = others.filter((o) => o.pos === w.pos);
    const distract = [...samePos, ...others].filter((o, k, a) => a.indexOf(o) === k).slice(0, 3);
    if (kind === "es2he") return { kind, lemma: w.lemma, prompt: w.lemma, answer: first(w.he),
      options: shuffle([first(w.he), ...distract.map((o) => first(o.he))], rng) };
    if (kind === "he2es") return { kind, lemma: w.lemma, prompt: w.he, answer: w.lemma,
      options: shuffle([w.lemma, ...distract.map((o) => o.lemma)], rng) };
    if (kind === "cloze") {
      const c = w.clozes[Math.floor(rng() * w.clozes.length)];
      const forms = distract.map((o) => o.clozes[0]?.answer || o.lemma);
      return { kind, lemma: w.lemma, prompt: c.text, hint: c.tr, answer: c.answer,
        options: shuffle([c.answer, ...forms.filter((f) => normalize(f) !== normalize(c.answer))].slice(0, 4), rng) };
    }
    return { kind: "type", lemma: w.lemma, prompt: w.he, answer: w.lemma, alts: synonyms(deck, w) };
  });
}

// Four choices for a fill-in-the-blank card: the right form and three other words of
// the same kind and a similar level, each with its Hebrew meaning. Words that mean
// the same (synonyms) are left out, since they could also be right.
export function clozeChoices(deck, word, cloze, rng = Math.random) {
  const syn = new Set(synonyms(deck, word));
  const ok = normalize(cloze.answer);
  const fits = (o) => o !== word && !syn.has(o.lemma) && first(o.he) !== first(word.he) && o.clozes.length
    && normalize(o.clozes[0].answer) !== ok;
  const near = (o) => Math.abs(o.rank - word.rank);
  const pool = deck.words.filter(fits);
  const same = shuffle(pool.filter((o) => o.pos === word.pos).sort((a, b) => near(a) - near(b)).slice(0, 12), rng);
  const rest = shuffle(pool.filter((o) => o.pos !== word.pos).sort((a, b) => near(a) - near(b)).slice(0, 12), rng);
  const picked = [];
  for (const o of [...same, ...rest]) {
    const f = normalize(o.clozes[0].answer);
    if (picked.length < 3 && !picked.some((p) => normalize(p.es) === f)) picked.push({ es: o.clozes[0].answer, he: first(o.he), ok: false });
  }
  // same capital letter as the answer (sentence start), so the case gives nothing away
  const up = cloze.answer[0] !== cloze.answer[0].toLowerCase();
  for (const p of picked) p.es = up ? p.es[0].toUpperCase() + p.es.slice(1) : p.es[0].toLowerCase() + p.es.slice(1);
  return shuffle([{ es: cloze.answer, he: first(word.he), ok: true }, ...picked], rng);
}

// "exact" | "accent" (right word, missing/wrong accent: counts as correct) | "wrong"
// "exact" | "accent" (right word, accent off) | "synonym" (another word with the
// same meaning: counts as right) | "wrong". A leading article is ignored.
export function check(q, given) {
  if (given === q.answer) return "exact";
  if (q.kind === "type" || q.kind === "he2es") {
    const g = given.trim().toLowerCase().replace(/^(el|la|los|las|un|una)\s+/, "");
    if (g === q.answer.toLowerCase()) return "exact";
    if (normalize(g) === normalize(q.answer)) return "accent";
    if ((q.alts || []).some((a) => normalize(a) === normalize(g))) return "synonym";
  }
  return "wrong";
}

// Other words of the deck whose main Hebrew meaning is the same (ir / andar / caminar).
// Words with the same Hebrew meaning ("ללכת" ir ~ "ללכת (ברגל)" caminar). When
// both carry a different note in parentheses, the note tells homographs apart
// ("שמן (נוזל)" aceite vs "שמן (גוף)" gordo), so those are not synonyms.
const paren = (he) => (he.split(/[,;]/)[0].match(/\(([^)]*)\)/) || [])[1] || "";
export function synonyms(deck, word) {
  const f = first(word.he), p = paren(word.he);
  return deck.words.filter((o) => o !== word && first(o.he) === f && !(p && paren(o.he) && paren(o.he) !== p)).map((o) => o.lemma);
}

// Record a finished quiz. Missed words that you are already studying come due
// now; a high score on a unit you have not studied yet offers to "test out".
export function finishQuiz(state, unit, results, now = new Date()) {
  const score = results.filter((r) => r.ok).length / Math.max(1, results.length);
  state.quizzes ||= {};
  const prev = state.quizzes[unit.id];
  state.quizzes[unit.id] = { best: Math.max(prev?.best ?? 0, score), last: score, at: now.toISOString(),
                                attempts: (prev?.attempts ?? 0) + 1 };
  const missed = results.filter((r) => !r.ok).map((r) => r.lemma);
  for (const lemma of missed) {
    for (const id of Object.keys(state.cards)) {
      if (id.startsWith(`${lemma}|`)) state.cards[id] = { ...state.cards[id], due: now.toISOString() };
    }
  }
  const fresh = unit.words.filter((w) => !state.introduced.includes(w.lemma) && !state.known[w.lemma]);
  return { score, missed, canTestOut: score >= 0.9 && fresh.length > 0, fresh: fresh.map((w) => w.lemma) };
}

export function testOut(state, lemmas, missed, unit = null, score = 0) {
  for (const l of lemmas) if (!missed.includes(l)) state.known[l] = true;
  // skipping a whole stage by test: the missed words still have to be learned, then the real gate test
  if (unit?.skip && !missed.length) state.quizzes[unit.gateId] = { best: score, last: score, at: new Date().toISOString(), attempts: 1 };
}

// ---------------------------------------------------------------- cloud sync merge
// Combine two progress states (this phone and the cloud) without losing work:
// every card keeps its most recent review, sets are unioned, counters take the max.
// Fields with no history (level, settings...) come from the state saved last.
const cardTime = (c) => (c?.last_review ? new Date(c.last_review).getTime() : 0);
export function mergeStates(a, b) {
  if (!a) return b; if (!b) return a;
  const [newer, older] = (b.updatedAt || 0) > (a.updatedAt || 0) ? [b, a] : [a, b];
  const out = { ...older, ...newer };
  const cards = { ...older.cards };
  for (const [id, c] of Object.entries(newer.cards || {})) {
    const o = cards[id];
    if (!o || cardTime(c) > cardTime(o) || (cardTime(c) === cardTime(o) && (c.reps || 0) >= (o.reps || 0))) cards[id] = c;
  }
  out.known = { ...older.known, ...newer.known };
  for (const id of Object.keys(cards)) if (out.known[id.split("|")[0]]) delete cards[id];   // super-liked elsewhere
  out.cards = cards;
  out.introduced = [...new Set([...(newer.introduced || []), ...(older.introduced || [])])];
  out.tips = { ...older.tips, ...newer.tips };
  const maxMap = (x = {}, y = {}) => { const m = { ...x }; for (const [k, v] of Object.entries(y)) m[k] = Math.max(m[k] ?? -Infinity, v); return m; };
  out.days = maxMap(older.days, newer.days);
  out.seenAt = maxMap(older.seenAt, newer.seenAt);
  out.quizzes = { ...older.quizzes };
  for (const [id, q] of Object.entries(newer.quizzes || {})) {
    const o = out.quizzes[id];
    out.quizzes[id] = !o ? q : { ...o, ...q, best: Math.max(o.best ?? 0, q.best ?? 0) };
  }
  out.reviews = Math.max(older.reviews || 0, newer.reviews || 0);
  out.xp = maxMap(older.xp, newer.xp);
  out.frozen = { ...older.frozen, ...newer.frozen };
  out.badges = { ...older.badges, ...newer.badges };
  out.claims = { ...older.claims };
  for (const [t, c] of Object.entries(newer.claims || {})) out.claims[t] = { ...out.claims[t], ...c };
  if (older.daily && newer.daily && older.daily.date === newer.daily.date) out.daily = { ...maxMap(older.daily, newer.daily), date: newer.daily.date };
  else out.daily = [older.daily, newer.daily].filter(Boolean).sort((x, y) => (y.date || "").localeCompare(x.date || ""))[0];
  if ((older.firstExposures || []).length > (newer.firstExposures || []).length) out.firstExposures = older.firstExposures;
  const nl = [newer.newLog, older.newLog].filter(Boolean).sort((x, y) => (y.date || "").localeCompare(x.date || "") || (y.count || 0) - (x.count || 0));
  if (nl.length) out.newLog = nl[0];
  out.songPacks = { ...older.songPacks, ...newer.songPacks };
  out.songs = { ...older.songs };
  for (const [id, n] of Object.entries(newer.songs || {})) {
    const o = out.songs[id];
    out.songs[id] = !o ? n : { ...o, ...n, done: { ...o.done, ...n.done }, practiced: !!(o.practiced || n.practiced),
      best: o.best == null ? n.best : n.best == null ? o.best : Math.max(o.best, n.best), yt: n.yt || o.yt };
  }
  out.level = newer.level ?? older.level;
  out.updatedAt = Math.max(older.updatedAt || 0, newer.updatedAt || 0);
  return out;
}
