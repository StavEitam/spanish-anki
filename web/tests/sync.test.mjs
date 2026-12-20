import test from "node:test";
import assert from "node:assert/strict";
import * as core from "../core.js";

const card = (iso, reps) => ({ due: iso, last_review: iso, reps, state: 2 });

test("merge keeps the most recent review of every card and unions the rest", () => {
  const phone = { ...core.emptyState(), updatedAt: 200, level: 400,
    cards: { "a|r": card("2026-12-10T10:00:00Z", 3), "b|r": card("2026-12-01T10:00:00Z", 1) },
    introduced: ["a", "b"], known: { x: true }, days: { "2026-12-10": 5 }, reviews: 10 };
  const cloud = { ...core.emptyState(), updatedAt: 100, level: 200,
    cards: { "a|r": card("2026-12-05T10:00:00Z", 2), "b|r": card("2026-12-08T10:00:00Z", 2), "c|r": card("2026-12-02T10:00:00Z", 1) },
    introduced: ["c", "a"], known: { y: true }, days: { "2026-12-10": 7, "2026-12-09": 3 }, reviews: 8,
    quizzes: { g1: { best: 0.9 } } };
  const m = core.mergeStates(phone, cloud);
  assert.equal(m.cards["a|r"].reps, 3);           // phone is newer for a
  assert.equal(m.cards["b|r"].reps, 2);           // cloud is newer for b
  assert.ok(m.cards["c|r"]);                      // only in cloud
  assert.deepEqual(new Set(m.introduced), new Set(["a", "b", "c"]));
  assert.deepEqual(m.known, { x: true, y: true });
  assert.deepEqual(m.days, { "2026-12-10": 7, "2026-12-09": 3 });
  assert.equal(m.reviews, 10);
  assert.equal(m.level, 400);                     // from the state saved last
  assert.equal(m.quizzes.g1.best, 0.9);
  assert.equal(m.updatedAt, 200);
});

test("merge is symmetric for card history and handles a missing side", () => {
  const a = { ...core.emptyState(), updatedAt: 1, cards: { "a|r": card("2026-12-10T10:00:00Z", 3) } };
  const b = { ...core.emptyState(), updatedAt: 2, cards: { "a|r": card("2026-12-01T10:00:00Z", 1) } };
  assert.equal(core.mergeStates(a, b).cards["a|r"].reps, 3);
  assert.equal(core.mergeStates(b, a).cards["a|r"].reps, 3);
  assert.equal(core.mergeStates(a, null), a);
  assert.equal(core.mergeStates(null, b), b);
});

test("sync: sign up, push, pull and sign out against a fake server", async () => {
  const mem = {};
  globalThis.localStorage = { getItem: (k) => mem[k] ?? null, setItem: (k, v) => { mem[k] = String(v); }, removeItem: (k) => { delete mem[k]; } };
  let row = null; const calls = [];
  globalThis.fetch = async (url, opt) => {
    const u = new URL(url); calls.push([opt.method, u.pathname, opt.headers.Authorization]);
    const ok = (d, status = 200) => ({ ok: status < 300, status, text: async () => (d == null ? "" : JSON.stringify(d)) });
    if (u.pathname === "/auth/v1/signup") {
      const { email } = JSON.parse(opt.body);
      return ok({ access_token: "t1", refresh_token: "r1", expires_in: 3600, user: { id: "u1", email } });
    }
    if (u.pathname === "/auth/v1/token") return ok({ error_code: "invalid_credentials", msg: "Invalid login credentials" }, 400);
    if (u.pathname === "/rest/v1/progress" && opt.method === "POST") { row = JSON.parse(opt.body); return ok(null, 201); }
    if (u.pathname === "/rest/v1/progress") return ok(row ? [{ data: row.data }] : []);
    if (u.pathname === "/auth/v1/logout") return ok(null, 204);
    return ok({}, 404);
  };
  const sync = await import("../sync.js");
  assert.equal(sync.user(), null);
  await sync.signUp("me@example.com", "secret123");
  assert.equal(sync.user().email, "me@example.com");
  assert.equal(await sync.pull(), null);
  await sync.push({ level: 100 });
  assert.equal(row.user_id, "u1");
  assert.deepEqual(await sync.pull(), { level: 100 });
  assert.ok(calls.filter(([, p]) => p.startsWith("/rest")).every(([, , a]) => a === "Bearer t1"));
  await assert.rejects(sync.signIn("me@example.com", "wrong"), (e) => e.code === "invalid_credentials" && /שגויים/.test(e.he));
  await sync.signOut();
  assert.equal(sync.user(), null);
  assert.equal(mem["palabras:auth"], undefined);
});
