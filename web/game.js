// Motivation layer: XP and a daily goal, streak freezes, daily quests with a
// surprise chest, and badges. Pure functions on the progress state (tested in
// tests/game.test.mjs); app.js draws them.
import { today, streak } from "./core.js";

// ---------------------------------------------------------------- XP
export const GOALS = [[50, "קליל"], [100, "רגיל"], [200, "רציני"], [300, "מטורף"]];
export const goal = (state) => state.settings?.dailyXp || 100;

// XP for one answer. A combo adds +1 for every 5 in a row (up to +5).
export function xpFor(kind, rating, combo = 0) {
  const bonus = Math.min(5, Math.floor(combo / 5));
  if (kind === "new") return rating === "known" ? 2 : 10;
  if (kind === "quiz") return rating === "ok" ? 5 + bonus : 1;
  if (kind === "song") return rating === "verse" ? 20 : rating === "ok" ? 5 : 1;   // a verse learned / a song question
  return { again: 1, good: 5, easy: 6 }[rating] + (rating === "again" ? 0 : bonus);
}

function day(state, now) {
  const t = today(now);
  if (state.daily?.date !== t) state.daily = { date: t, new: 0, reviews: 0, combo: 0, quiz: 0 };
  return state.daily;
}

// Record one answer: XP, today's counters for quests. Returns what just happened
// so the screen can celebrate it: { xp, goalReached, quests: [newly completed] }.
export function award(state, { kind, rating, combo = 0 }, now = new Date()) {
  const t = today(now);
  const before = xpToday(state, now);
  const doneBefore = new Set(quests(state, now).filter((q) => q.done).map((q) => q.id));
  const xp = xpFor(kind, rating, combo);
  state.xp = { ...state.xp, [t]: before + xp };
  const d = day(state, now);
  if (kind === "new" && rating !== "known") d.new++;
  if (kind !== "new" && kind !== "quiz") d.reviews++;
  if (kind === "quiz") d.quiz = Math.max(d.quiz, 1);
  d.combo = Math.max(d.combo, combo);
  return {
    xp,
    goalReached: before < goal(state) && before + xp >= goal(state),
    quests: quests(state, now).filter((q) => q.done && !doneBefore.has(q.id)),
  };
}

export const xpToday = (state, now = new Date()) => state.xp?.[today(now)] || 0;
export const xpTotal = (state) => Object.values(state.xp || {}).reduce((a, b) => a + b, 0);

// Last 7 days for the week strip, oldest first: { date, xp, studied, frozen, isToday }.
export function week(state, now = new Date()) {
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(now); d.setDate(d.getDate() - (6 - i));
    const t = today(d);
    return { date: t, dow: d.getDay(), xp: state.xp?.[t] || 0, studied: !!state.days?.[t], frozen: !!state.frozen?.[t], isToday: i === 6 };
  });
}

// ---------------------------------------------------------------- streak freezes
export const MAX_FREEZES = 2;

// Call on opening the app: fill missed days since the last study day with
// freezes, if there are enough. Returns the number of freezes used (0 = none).
export function applyFreezes(state, now = new Date()) {
  const have = state.freezes || 0;
  if (!have) return 0;
  const d = new Date(now); d.setDate(d.getDate() - 1);   // today can still be studied
  const missing = [];
  for (let i = 0; i < 60; i++) {
    const t = today(d);
    if (state.days?.[t]) break;
    if (!state.frozen?.[t]) missing.push(t);
    d.setDate(d.getDate() - 1);
    if (i === 59) return 0;                              // no study day found at all
  }
  if (!missing.length || missing.length > have) return 0;
  if (!state.days || !Object.keys(state.days).length) return 0;
  state.frozen = { ...state.frozen };
  for (const t of missing) state.frozen[t] = true;
  state.freezes = have - missing.length;
  return missing.length;
}

// Call after recording a study day: every 7 days of streak earns a freeze.
export function earnFreeze(state, now = new Date()) {
  const st = streak(state, now), t = today(now);
  if (!st || st % 7 || state.freezeDay === t || !state.days?.[t]) return false;
  state.freezeDay = t;
  if ((state.freezes || 0) >= MAX_FREEZES) return false;
  state.freezes = (state.freezes || 0) + 1;
  return true;
}

// ---------------------------------------------------------------- daily quests
const POOL = [
  { id: "new5", metric: "new", target: 5, text: "ללמוד 5 מילים חדשות", icon: "✨" },
  { id: "rev20", metric: "reviews", target: 20, text: "לענות על 20 כרטיסי חזרה", icon: "🧠" },
  { id: "rev40", metric: "reviews", target: 40, text: "לענות על 40 כרטיסי חזרה", icon: "🧠" },
  { id: "combo10", metric: "combo", target: 10, text: "10 תשובות נכונות ברצף", icon: "🔥" },
  { id: "combo20", metric: "combo", target: 20, text: "20 תשובות נכונות ברצף", icon: "🔥" },
  { id: "goal", metric: "xp", target: null, text: "להשלים את היעד היומי", icon: "🎯" },
  { id: "goal2", metric: "xp", target: -2, text: "פי 2 מהיעד היומי", icon: "🚀" },
  { id: "quiz", metric: "quiz", target: 1, text: "לעשות תרגול או מבחן אחד", icon: "📚" },
];

const hash = (s) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);

// Three quests a day, the same all day, each on a different metric.
export function quests(state, now = new Date()) {
  const t = today(now);
  const d = state.daily?.date === t ? state.daily : { new: 0, reviews: 0, combo: 0, quiz: 0 };
  const xp = xpToday(state, now);
  const order = [...POOL].sort((a, b) => hash(t + a.id) - hash(t + b.id));
  const picked = [];
  for (const q of order) if (picked.length < 3 && !picked.some((p) => p.metric === q.metric)) picked.push(q);
  const claimed = state.claims?.[t] || {};
  return picked.map((q) => {
    const target = q.target === null ? goal(state) : q.target < 0 ? -q.target * goal(state) : q.target;
    const value = q.metric === "xp" ? xp : d[q.metric] || 0;
    return { ...q, target, value: Math.min(value, target), done: value >= target, claimed: !!claimed[q.id] };
  });
}

// Open the chest of a finished quest: a surprise of 10–30 XP (rng for tests).
export function claim(state, id, now = new Date(), rng = Math.random) {
  const q = quests(state, now).find((x) => x.id === id);
  if (!q || !q.done || q.claimed) return 0;
  const t = today(now);
  const prize = 10 + Math.floor(rng() * 5) * 5;          // 10, 15, 20, 25 or 30
  state.claims = { ...state.claims, [t]: { ...state.claims?.[t], [id]: prize } };
  state.xp = { ...state.xp, [t]: xpToday(state, now) + prize };
  return prize;
}

// ---------------------------------------------------------------- badges
const tiers = (kind, list, icon, text) => list.map((n) => ({ id: `${kind}${n}`, kind, n, icon, text: text(n) }));
export const BADGES = [
  ...tiers("words", [10, 50, 100, 250, 500, 1000, 2000, 3000], "📗", (n) => `${n.toLocaleString("he")} מילים`),
  ...tiers("streak", [3, 7, 14, 30, 60, 100, 365], "🔥", (n) => `${n} ימים ברצף`),
  ...tiers("xp", [500, 1000, 2500, 5000, 10000, 25000], "⚡", (n) => `${n.toLocaleString("he")} XP`),
  ...["A1", "A2", "B1", "B2"].map((c, i) => ({ id: `cefr${c}`, kind: "cefr", n: i + 1, icon: "🎓", text: `רמה ${c}` })),
];
const CEFR_ORDER = ["Pre-A1", "A1", "A2", "B1", "B2", "C1+"];

// stats: { words, cefr } from core.progress. Returns badges earned just now.
export function newBadges(state, stats, now = new Date()) {
  const have = state.badges || {};
  const value = { words: stats.words, streak: streak(state, now), xp: xpTotal(state), cefr: CEFR_ORDER.indexOf(stats.cefr) };
  const fresh = BADGES.filter((b) => !have[b.id] && value[b.kind] >= b.n);
  if (fresh.length) {
    state.badges = { ...have };
    for (const b of fresh) state.badges[b.id] = now.getTime();
  }
  return fresh;
}
