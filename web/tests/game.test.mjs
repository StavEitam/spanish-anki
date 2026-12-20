import test from "node:test";
import assert from "node:assert/strict";
import * as core from "../core.js";
import * as game from "../game.js";

const at = (y, m, d, h = 12) => new Date(y, m - 1, d, h);

test("XP: answers give XP, combos add a bonus, goal reached once", () => {
  const s = core.emptyState(); s.settings.dailyXp = 20;
  const now = at(2026, 12, 20);
  assert.equal(game.xpFor("new", "learn"), 10);
  assert.equal(game.xpFor("review", "good", 12), 7);    // +2 for 10 in a row
  assert.equal(game.xpFor("review", "again", 12), 1);
  let r = game.award(s, { kind: "new", rating: "learn" }, now);
  assert.equal(r.xp, 10); assert.equal(r.goalReached, false);
  r = game.award(s, { kind: "new", rating: "learn" }, now);
  assert.equal(r.goalReached, true);
  r = game.award(s, { kind: "review", rating: "good" }, now);
  assert.equal(r.goalReached, false);
  assert.equal(game.xpToday(s, now), 25);
  assert.equal(s.daily.new, 2); assert.equal(s.daily.reviews, 1);
});

test("quests: three a day on different metrics; chest gives a prize once", () => {
  const s = core.emptyState();
  const now = at(2026, 12, 20);
  const qs = game.quests(s, now);
  assert.equal(qs.length, 3);
  assert.equal(new Set(qs.map((q) => q.metric)).size, 3);
  assert.deepEqual(game.quests(s, now).map((q) => q.id), qs.map((q) => q.id));   // stable all day
  for (let i = 0; i < 60; i++) game.award(s, { kind: "review", rating: "good", combo: i }, now);
  for (let i = 0; i < 6; i++) game.award(s, { kind: "new", rating: "learn" }, now);
  game.award(s, { kind: "quiz", rating: "ok" }, now);
  const done = game.quests(s, now).filter((q) => q.done);
  assert.equal(done.length, 3);
  const prize = game.claim(s, done[0].id, now, () => 0.99);
  assert.equal(prize, 30);
  assert.equal(game.claim(s, done[0].id, now), 0);
  assert.ok(game.quests(s, now).find((q) => q.id === done[0].id).claimed);
});

test("freezes: earned every 7 days, they save a missed day", () => {
  const s = core.emptyState();
  for (let d = 1; d <= 7; d++) { s.days[core.today(at(2026, 12, d))] = 3; assert.equal(game.earnFreeze(s, at(2026, 12, d)), d === 7); }
  assert.equal(s.freezes, 1);
  // Dec 8 missed; opening the app on Dec 9 uses the freeze
  assert.equal(core.streak(s, at(2026, 12, 9)), 0);
  assert.equal(game.applyFreezes(s, at(2026, 12, 9)), 1);
  assert.equal(s.freezes, 0);
  assert.equal(core.streak(s, at(2026, 12, 9)), 7);
  s.days[core.today(at(2026, 12, 9))] = 1;
  assert.equal(core.streak(s, at(2026, 12, 9)), 8);
  // two missed days and no freeze left: the streak is lost
  assert.equal(game.applyFreezes(s, at(2026, 12, 12)), 0);
  assert.equal(core.streak(s, at(2026, 12, 12)), 0);
});

test("badges: earned once when a threshold is crossed", () => {
  const s = core.emptyState();
  assert.deepEqual(game.newBadges(s, { words: 5, cefr: "Pre-A1" }).map((b) => b.id), []);
  assert.deepEqual(game.newBadges(s, { words: 55, cefr: "Pre-A1" }).map((b) => b.id), ["words10", "words50"]);
  assert.deepEqual(game.newBadges(s, { words: 55, cefr: "Pre-A1" }), []);
  assert.ok(game.newBadges(s, { words: 700, cefr: "A1" }).some((b) => b.id === "cefrA1"));
});

test("merge keeps XP, freezes, badges and chest claims from both phones", () => {
  const a = { ...core.emptyState(), updatedAt: 2, xp: { d1: 30 }, badges: { words10: 1 }, claims: { d1: { quiz: 10 } }, daily: { date: "d1", new: 3, reviews: 1, combo: 4, quiz: 0 } };
  const b = { ...core.emptyState(), updatedAt: 1, xp: { d1: 50, d0: 20 }, frozen: { d0: true }, claims: { d1: { new5: 20 } }, daily: { date: "d1", new: 1, reviews: 9, combo: 2, quiz: 1 } };
  const m = core.mergeStates(a, b);
  assert.deepEqual(m.xp, { d1: 50, d0: 20 });
  assert.deepEqual(m.frozen, { d0: true });
  assert.deepEqual(m.claims.d1, { quiz: 10, new5: 20 });
  assert.deepEqual(m.daily, { date: "d1", new: 3, reviews: 9, combo: 4, quiz: 1 });
});

test("super like: word known, its cards gone, not asked again, stays gone after merge", () => {
  const s = { cards: { "ir|r": { due: new Date(0).toISOString() }, "ir|p": { due: new Date(0).toISOString() }, "ser|r": { due: new Date(4e12).toISOString() } },
    introduced: ["ir", "ser"], known: {}, seenAt: { ir: 1 }, settings: { newPerDay: 0 }, newLog: {} };
  const cloud = structuredClone(s);
  core.superKnow(s, "ir");
  assert.ok(s.known.ir);
  assert.deepEqual(Object.keys(s.cards), ["ser|r"]);
  assert.equal(core.todayPlan(s).checks, 0);
  s.updatedAt = 2; cloud.updatedAt = 1;
  const m = core.mergeStates(cloud, s);
  assert.deepEqual(Object.keys(m.cards), ["ser|r"]);
});

test("fill-in-the-blank choices: four different forms, one right, no synonyms", () => {
  const W = (lemma, he, pos, rank, ans) => ({ lemma, he, pos, rank, clozes: [{ id: rank, text: "x ＿＿＿", answer: ans }] });
  const deck = { words: [W("volver", "לחזור", "verb", 1, "vuelve"), W("regresar", "לחזור", "verb", 2, "regresa"),
    W("comer", "לאכול", "verb", 3, "come"), W("beber", "לשתות", "verb", 4, "bebe"), W("dormir", "לישון", "verb", 5, "duerme"),
    W("casa", "בית", "noun", 6, "casa"), W("salir", "לצאת", "verb", 7, "vuelve")] };
  const w = deck.words[0];
  for (let i = 0; i < 20; i++) {
    const ch = core.clozeChoices(deck, w, w.clozes[0]);
    assert.equal(ch.length, 4);
    assert.equal(ch.filter((c) => c.ok).length, 1);
    assert.equal(new Set(ch.map((c) => c.es)).size, 4);
    assert.ok(!ch.some((c) => c.es === "regresa"));
    assert.ok(ch.find((c) => c.ok).he === "לחזור");
  }
});
