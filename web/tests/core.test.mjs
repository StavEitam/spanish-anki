import test from "node:test";
import assert from "node:assert/strict";
import * as core from "../core.js";

const lemmas = Array.from({ length: 6000 }, (_, i) => `w${i + 1}`);
const pseudo = ["fakeA", "fakeB", "fakeC", "fakeD"];
let seed = 1;
const rng = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

// simulated learner who knows exactly the `k` most frequent words
function runPlacement(k, overclaim = false) {
  const p = core.newPlacement();
  while (!p.done) {
    const items = core.roundWords(p, lemmas, pseudo, rng);
    const known = new Set(items.filter((i) => (i.real ? Number(i.w.slice(1)) <= k : overclaim)).map((i) => i.w));
    core.answerRound(p, items, known);
  }
  return p;
}

test("placement finds the band below a learner's true vocabulary", () => {
  for (const [k, expectLo, expectHi] of [[0, 1, 1], [60, 25, 50], [700, 200, 400], [2500, 800, 1500], [9000, 5000, 5000]]) {
    const lvl = core.placementLevel(runPlacement(k));
    assert.ok(lvl >= expectLo && lvl <= expectHi, `k=${k} -> level ${lvl}`);
  }
});

test("placement takes at most 4 rounds", () => {
  assert.ok(runPlacement(700).rounds.length <= 4);
});

test("claiming pseudo-words cancels the score", () => {
  const p = runPlacement(0, true);  // claims everything incl. fake words, knows nothing real...
  assert.equal(core.placementLevel(p), 1);
  assert.ok(core.overclaimed(p));
});

const deck = { coverage: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
  words: Array.from({ length: 12 }, (_, i) => ({ lemma: `l${i + 1}`, rank: i + 1, clozes: [{ id: 100 + i }] })) };

test("new words start at the user's level and respect the daily limit", () => {
  const s = core.emptyState(); s.level = 5; s.settings.newPerDay = 2;
  const now = new Date("2026-01-01T10:00:00Z");
  let it = core.nextItem(s, deck, now);
  assert.equal(it.kind, "new"); assert.equal(it.word.rank, 5);
  s.introduced.push("l5", "l6"); s.newLog = { date: "2026-01-01", count: 2 };
  s.cards["l5|r"] = { ...core.newCard(now), due: new Date("2026-01-02T00:00:00Z").toISOString(), state: core.State.Learning };
  s.cards["l6|r"] = { ...core.newCard(now), due: new Date("2026-01-02T00:00:00Z").toISOString(), state: core.State.Learning };
  assert.equal(core.nextItem(s, deck, now).kind, "limit");
});

test("production and cloze cards unlock after recognition graduates", () => {
  const w = deck.words[0];
  assert.deepEqual(core.unlockedCardIds(w, {}), ["l1|r"]);
  assert.deepEqual(core.unlockedCardIds(w, { "l1|r": { state: core.State.Review } }), ["l1|r", "l1|p", "l1|c100"]);
});

test("known words are skipped and many 'known' answers suggest a jump", () => {
  const s = core.emptyState(); s.level = 1;
  for (let i = 1; i <= 8; i++) { s.known[`l${i}`] = true; core.recordFirstExposure(s, `l${i}`, "known"); }
  assert.equal(core.nextNewWord(s, deck).lemma, "l9");
  const a = core.adaptationAdvice(s, deck);
  assert.equal(a.type, "jump"); assert.ok(a.to > 9);
  core.applyAdvice(s, a);
  assert.equal(s.level, a.to);
  assert.equal(core.adaptationAdvice(s, deck), null);  // not asked again immediately
});

test("many failures suggest fewer new words", () => {
  const s = core.emptyState(); s.level = 1;
  for (let i = 1; i <= 8; i++) core.recordFirstExposure(s, `l${i}`, i <= 5 ? "again" : "good");
  assert.deepEqual(core.adaptationAdvice(s, deck), { type: "slow", to: 5 });
});

test("fsrs schedules a Good answer into the future", () => {
  const f = core.scheduler(0.9); const now = new Date();
  const r = f.next(core.newCard(now), now, core.Rating.Good);
  assert.ok(r.card.due > now);
});

const placement = { lemmas: deck.words.map((w) => w.lemma), share: deck.words.map(() => 10000) };

test("progress counts learned, known and coverage", () => {
  const s = core.emptyState(); s.level = 4;            // ranks 1-3 assumed known
  s.introduced = ["l4", "l5"]; s.cards["l4|r"] = { state: core.State.Review }; s.known.l9 = true;
  const p = core.progress(s, deck, placement);
  assert.equal(p.learned, 1); assert.equal(p.learning, 1); assert.equal(p.known, 1);
  assert.equal(p.vocabulary, 5);                       // 3 assumed + l4 + l9
  assert.equal(p.coverage, 5);                         // 5 x 1% each
  assert.equal(p.cefr, "Pre-A1");
});

const bigDeck = { coverage: [], words: Array.from({ length: 60 }, (_, i) => ({ lemma: `w${i + 1}`, rank: i + 1,
  pos: i % 2 ? "noun" : "verb", he: `מילה${i + 1}`, clozes: [{ id: i, text: "x ＿＿＿ y", answer: `f${i + 1}`, tr: "t" }] })) };

test("units split by 50 ranks and quizzes are well-formed", () => {
  const us = core.units(bigDeck);
  assert.equal(us.length, 2); assert.equal(us[0].words.length, 50); assert.equal(us[1].title, "מילים 51–100");
  const q = core.buildQuiz(us[0], bigDeck, 12, rng);
  assert.equal(q.length, 12);
  assert.deepEqual(new Set(q.map((x) => x.kind)), new Set(["es2he", "he2es", "cloze", "type"]));
  for (const x of q.filter((x) => x.options)) {
    assert.equal(x.options.length, 4); assert.ok(x.options.includes(x.answer));
    assert.equal(new Set(x.options).size, 4);
  }
});

test("typed answers forgive missing accents", () => {
  const q = { kind: "type", answer: "aquí" };
  assert.equal(core.check(q, "aquí"), "exact");
  assert.equal(core.check(q, "aqui"), "accent");
  assert.equal(core.check(q, "aca"), "wrong");
});

test("finishing a quiz: missed words come due, high score offers test-out", () => {
  const us = core.units(bigDeck); const s = core.emptyState(); s.level = 1;
  s.introduced = ["w1"]; s.cards["w1|r"] = { due: "2030-01-01T00:00:00Z", state: core.State.Review };
  const now = new Date("2026-01-01T00:00:00Z");
  const res = [{ lemma: "w1", ok: false }, ...Array.from({ length: 19 }, (_, i) => ({ lemma: `w${i + 2}`, ok: true }))];
  const r = core.finishQuiz(s, us[0], res, now);
  assert.equal(s.cards["w1|r"].due, now.toISOString());
  assert.equal(r.score, 0.95); assert.ok(r.canTestOut);
  core.testOut(s, r.fresh, r.missed);
  assert.ok(s.known.w2 && !s.known.w1);
  assert.equal(s.quizzes.u0.best, 0.95);
});

test("lessons: study order follows lessons, stages group them, quiz fits a lesson", () => {
  const deck = { ...bigDeck, lessons: [
    { id: "s01l01", stage: 1, title: "זמן", words: ["w3", "w1", "w5", "w7", "w9"] },
    { id: "s01l02", stage: 1, title: "בית", words: ["w2", "w4", "w6", "w8", "w10"] },
    { id: "s02l01", stage: 2, title: "אנשים", words: ["w11", "w12"] }] };
  const us = core.units(deck);
  assert.equal(us[0].title, "זמן");
  assert.equal(us.at(-1).id, "rest");                       // words not in any lesson still appear
  assert.equal(us.at(-1).words.length, 60 - 12);
  const st = core.stages(deck);
  assert.equal(st[0].lessons.length, 2); assert.equal(st[0].words.length, 10);
  const s = core.emptyState(); s.level = 1;
  assert.equal(core.nextNewWord(s, deck).lemma, "w3");      // lesson order, not rank order
  s.introduced = ["w3", "w1", "w5", "w7", "w9"];
  assert.equal(core.nextNewWord(s, deck).lemma, "w2");
  const f = core.lessonFocus(s, deck);
  assert.equal(f.current.id, "s01l02"); assert.equal(f.quizDue.id, "s01l01");
  const q = core.buildQuiz(us[0], deck, undefined, rng);
  assert.equal(q.length, 5);
  core.finishQuiz(s, us[0], q.map((x) => ({ lemma: x.lemma, ok: true })));
  assert.equal(core.lessonFocus(s, deck).quizDue, null);
});

test("backup reminder: after first reviews, then weekly", () => {
  const s = core.emptyState(); const now = new Date("2026-12-20T00:00:00Z");
  assert.equal(core.backupDue(s, now), false);
  s.reviews = 3; assert.equal(core.backupDue(s, now), true);
  s.lastBackup = "2026-12-15T00:00:00Z"; assert.equal(core.backupDue(s, now), false);
  s.lastBackup = "2026-12-12T00:00:00Z"; assert.equal(core.backupDue(s, now), true);
});

test("streak counts consecutive local days, tolerating a not-yet-studied today", () => {
  const s = core.emptyState();
  const d = (y, m, day) => new Date(y, m - 1, day, 12);
  core.recordStudy(s, d(2026, 3, 1));
  core.recordStudy(s, d(2026, 3, 2));
  core.recordStudy(s, d(2026, 3, 3));
  assert.equal(core.streak(s, d(2026, 3, 3)), 3);
  assert.equal(core.streak(s, d(2026, 3, 4)), 3);   // today not studied yet
  assert.equal(core.streak(s, d(2026, 3, 5)), 0);   // a day was missed
});

test("undo snapshot restores card, introduction and counters", () => {
  const s = core.emptyState();
  s.newLog = { date: core.today(), count: 2 };
  const snap = core.snapshot(s, "casa|r");
  s.cards["casa|r"] = { due: new Date().toISOString() };
  s.introduced.push("casa");
  s.newLog = { date: core.today(), count: 3 };
  core.recordFirstExposure(s, "casa", "good");
  core.recordStudy(s);
  s.reviews++;
  core.restore(s, snap);
  assert.equal(s.cards["casa|r"], undefined);
  assert.deepEqual(s.introduced, []);
  assert.equal(s.newLog.count, 2);
  assert.equal(s.firstExposures.length, 0);
  assert.equal(s.reviews, 0);
  assert.deepEqual(s.days, {});
});

test("search finds lemmas without accents, by conjugated form, Hebrew and English", () => {
  const deck = { words: [
    { lemma: "árbol", rank: 900, he: "עץ", en: "tree" },
    { lemma: "tener", rank: 20, he: "יש ל-, להחזיק", en: "to have" },
    { lemma: "blanco", rank: 500, he: "לבן", en: "white", fem: "blanca" },
  ] };
  const conj = { tener: { pres: ["tengo", "tienes", "tiene", "tenemos", "tenéis", "tienen"] } };
  assert.equal(core.search(deck, "arbol")[0].lemma, "árbol");
  assert.equal(core.search(deck, "tienes", conj)[0].lemma, "tener");
  assert.equal(core.search(deck, "עץ")[0].lemma, "árbol");
  assert.equal(core.search(deck, "להחזיק")[0].lemma, "tener");
  assert.equal(core.search(deck, "white")[0].lemma, "blanco");
  assert.equal(core.search(deck, "blanca")[0].lemma, "blanco");
  assert.deepEqual(core.search(deck, ""), []);
});

test("introduced word is checked after a gap, sooner when nothing else is left", () => {
  const deck = { words: [
    { lemma: "a", rank: 10, he: "א", clozes: [], pos: "noun" },
    { lemma: "b", rank: 11, he: "ב", clozes: [], pos: "noun" },
  ], coverage: [10, 11], lessons: [] };
  const s = core.emptyState(); s.level = 1;
  const t0 = new Date(2026, 0, 1, 10, 0, 0);
  const first = core.nextItem(s, deck, t0);
  assert.equal(first.kind, "new");
  core.introduceWord(s, first.word.lemma, t0);
  const second = core.nextItem(s, deck, new Date(t0.getTime() + 5000));
  assert.equal(second.kind, "new");                     // check waits; next new word first
  assert.notEqual(second.word.lemma, first.word.lemma);
  core.introduceWord(s, second.word.lemma, new Date(t0.getTime() + 5000));
  const third = core.nextItem(s, deck, new Date(t0.getTime() + 10000));
  assert.equal(third.kind, "check");                    // nothing else left: check now
  assert.equal(third.word.lemma, first.word.lemma);     // oldest first
  const later = core.nextItem(s, deck, new Date(t0.getTime() + core.CHECK_GAP_MS + 1));
  assert.equal(later.kind, "check");
  const plan = core.todayPlan(s, t0);
  assert.equal(plan.checks, 2);
});

test("stage gates lock later stages until passed; summary every 5 stages", () => {
  const words = Array.from({ length: 60 }, (_, i) => ({ lemma: `w${i}`, rank: i + 1, he: `ע${i}`, pos: "noun", clozes: [] }));
  // 6 stages of 10 words, one lesson each
  const lessons = Array.from({ length: 6 }, (_, k) => ({ id: `L${k}`, stage: k + 1, title: `L${k}`, words: words.slice(k * 10, k * 10 + 10).map((w) => w.lemma) }));
  const deck = { words, lessons, coverage: words.map((w) => w.rank) };
  const g = core.gates(deck);
  assert.deepEqual(g.map((x) => x.kind), ["stage", "stage", "stage", "stage", "stage", "summary", "stage"]);
  const s = core.emptyState(); s.level = 1; s.settings.newPerDay = 100;
  for (let i = 0; i < 10; i++) core.introduceWord(s, core.nextNewWord(s, deck).lemma);
  assert.equal(core.nextNewWord(s, deck), null);                    // stage 2 locked
  assert.equal(core.currentGate(s, deck).id, "gate1");
  for (const l of s.introduced) s.cards[`${l}|r`] = { due: new Date(Date.now() + 864e5).toISOString(), state: 1 };
  assert.equal(core.nextItem(s, deck).kind, "gate");
  const q = core.gateQuiz(s, g[0]);
  assert.equal(q.id, "gate1"); assert.equal(q.words.length, 10);
  core.finishQuiz(s, q, q.words.map((w, i) => ({ lemma: w.lemma, ok: i < 7 })));   // 70%: fail
  assert.equal(core.currentGate(s, deck).id, "gate1");
  core.finishQuiz(s, q, q.words.map((w, i) => ({ lemma: w.lemma, ok: i < 8 })));   // 80%: pass
  assert.equal(core.currentGate(s, deck).id, "gate2");
  assert.equal(core.nextNewWord(s, deck).lemma, "w10");             // stage 2 open
  // a skip-ahead attempt on stage 2 does not pass the gate by itself
  const sk = core.gateQuiz(s, g[1]);
  assert.equal(sk.skip, true);
  core.finishQuiz(s, sk, sk.words.map((w) => ({ lemma: w.lemma, ok: true })));
  assert.equal(core.currentGate(s, deck).id, "gate2");
  core.testOut(s, sk.words.map((w) => w.lemma), [], sk, 1);
  assert.equal(core.currentGate(s, deck).id, "gate3");
});

test("placement level skips gates of stages below it", () => {
  const words = Array.from({ length: 30 }, (_, i) => ({ lemma: `w${i}`, rank: i + 1, he: `ע${i}`, pos: "noun", clozes: [] }));
  const lessons = [0, 1, 2].map((k) => ({ id: `L${k}`, stage: k + 1, title: `L${k}`, words: words.slice(k * 10, k * 10 + 10).map((w) => w.lemma) }));
  const deck = { words, lessons, coverage: [] };
  const s = core.emptyState(); s.level = 21;
  assert.equal(core.currentGate(s, deck).id, "gate3");
  assert.equal(core.nextNewWord(s, deck).lemma, "w20");
});

test("typed answers accept a leading article and same-meaning words", () => {
  const deck = { words: [
    { lemma: "ir", rank: 5, he: "ללכת; לנסוע", pos: "verb", clozes: [] },
    { lemma: "caminar", rank: 300, he: "ללכת (ברגל)", pos: "verb", clozes: [] },
    { lemma: "casa", rank: 50, he: "בית", pos: "noun", clozes: [] },
  ] };
  assert.deepEqual(core.synonyms(deck, deck.words[0]), ["caminar"]);
  const q = { kind: "type", answer: "ir", alts: core.synonyms(deck, deck.words[0]) };
  assert.equal(core.check(q, "caminar"), "synonym");
  assert.equal(core.check({ kind: "type", answer: "casa" }, "la casa"), "exact");
  assert.equal(core.check({ kind: "type", answer: "casa" }, "cosa"), "wrong");
});
