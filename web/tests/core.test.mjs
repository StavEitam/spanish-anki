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
  assert.deepEqual(core.adaptationAdvice(s, deck), { type: "slow", to: 6 });
});

test("fsrs schedules a Good answer into the future", () => {
  const f = core.scheduler(0.9); const now = new Date();
  const r = f.next(core.newCard(now), now, core.Rating.Good);
  assert.ok(r.card.due > now);
});
