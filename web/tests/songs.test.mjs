import test from "node:test";
import assert from "node:assert/strict";
import * as S from "../songs.js";
import * as core from "../core.js";

// a made-up song, so the repo carries no real lyrics
const LRC = `[00:01.00]Hola luna, hola mar
[00:04.50]Quiero bailar contigo
[00:08.00]Oh-uh-ah
[00:10.00]La noche es larga y bonita
[00:14.00]Quiero bailar contigo
[00:18.00]Vamos a cantar mañana
[00:22.00]`;
const words = { hola: ["שלום", "hello"], luna: ["ירח", "moon"], mar: ["ים", "sea"], quiero: ["אני רוצה", "I want"],
  bailar: ["לרקוד", "to dance"], contigo: ["איתך", "with you"], "oh-uh-ah": ["(שירה)", "(vocalizing)"], la: ["ה־", "the"],
  noche: ["לילה", "night"], es: ["היא", "is"], larga: ["ארוכה", "long"], y: ["ו־", "and"], bonita: ["יפה", "pretty"],
  vamos: ["בוא נ־", "let's"], a: ["ל־", "to"], cantar: ["לשיר", "to sing"], "mañana": ["מחר", "tomorrow"] };
const TR = ["שלום ירח, שלום ים", "אני רוצה לרקוד איתך", "(שירה)", "הלילה ארוך ויפה", "אני רוצה לרקוד איתך", "בוא נשיר מחר"];
const lrcLines = S.parseLrc(LRC, 30);
const pack = { id: "test", title: "Luna", artist: "Nadie", lrclib: 1, duration: 30,
  lines: lrcLines.map((l, i) => ({ k: S.keyOf(l.text), he: TR[i], en: TR[i] })),
  verses: [{ title: "בית", from: 0, to: 2, words: ["luna", "bailar"] }, { title: "סוף", from: 3, to: 5, words: ["noche", "cantar"] }],
  gloss: words, questions: [{ q: "מה הוא רוצה?", a: "לרקוד", wrong: ["לישון", "לאכול", "לרוץ"] }] };

test("lyrics: timed lines, blank line ends the last one, join with translations", () => {
  assert.equal(lrcLines.length, 6);
  assert.deepEqual([lrcLines[0].t, lrcLines[0].end, lrcLines[5].end], [1, 4.5, 22]);
  const { lines, matches } = S.joinLines(lrcLines, pack);
  assert.ok(matches);
  assert.equal(lines[1].he, "אני רוצה לרקוד איתך");
  const other = S.joinLines(S.parseLrc(LRC.replace("Hola luna", "Adiós sol"), 30), pack);
  assert.equal(other.matches, false);
  const vs = S.versesOf(pack, lines);
  assert.deepEqual(vs.map((v) => [v.start, v.end, v.lines.length]), [[1, 10, 3], [10, 22, 3]]);
});

test("tap a word: glossary by word, punctuation and case ignored", () => {
  assert.equal(S.gloss(pack, "¿Hola,").he, "שלום");
  assert.equal(S.gloss(pack, "Mañana", "en").text, "tomorrow");
  assert.equal(S.gloss(pack, "nada"), null);
  assert.deepEqual(S.tokens("Hola luna").map((t) => t.w ?? t.space), ["Hola", " ", "luna"]);
});

test("practice and test: four distinct options with the answer, test has no more than 12", () => {
  const { lines } = S.joinLines(lrcLines, pack);
  for (let r = 0; r < 30; r++) {
    for (const test of [false, true]) {
      const qs = S.buildPractice(pack, lines, { test });
      assert.ok(qs.length > 0 && qs.length <= (test ? 12 : 20));
      for (const q of qs) {
        assert.equal(new Set(q.options).size, q.options.length, JSON.stringify(q));
        assert.ok(q.options.includes(q.answer));
        if (q.kind === "cloze") assert.ok(q.prompt.includes("＿＿＿"));
      }
      assert.ok(!qs.some((q) => q.kind === "line" && q.prompt === "Oh-uh-ah"));
    }
  }
});

test("song code: round trip, and anything else is refused", async () => {
  const code = await S.encodePack(pack);
  assert.ok(code.startsWith(S.PACK_PREFIX));
  assert.deepEqual(await S.decodePack(code.slice(0, 40) + "\n" + code.slice(40)), pack);
  await assert.rejects(S.decodePack("hello"));
});

test("youtube links", () => {
  for (const l of ["https://youtu.be/AbCdEfGhIjK?si=1", "https://www.youtube.com/watch?v=AbCdEfGhIjK&t=2", "https://m.youtube.com/shorts/AbCdEfGhIjK", "AbCdEfGhIjK"])
    assert.equal(S.youtubeId(l), "AbCdEfGhIjK");
  assert.equal(S.youtubeId("https://example.com"), "");
});

test("progress: next verse, all done, merge across devices", () => {
  const st = {};
  const ss = S.songState(st, "test");
  assert.equal(S.nextVerse(ss, 2), 0);
  ss.done[0] = true;
  assert.equal(S.nextVerse(ss, 2), 1);
  const a = { updatedAt: 1, cards: {}, songs: { test: { done: { 0: true }, best: 70, practiced: true, yt: "x", offset: 0 } }, songPacks: { test: pack } };
  const b = { updatedAt: 2, cards: {}, songs: { test: { done: { 1: true }, best: null, practiced: false, yt: "", offset: 1 } } };
  const m = core.mergeStates(a, b);
  assert.deepEqual(m.songs.test.done, { 0: true, 1: true });
  assert.equal(m.songs.test.best, 70);
  assert.equal(m.songs.test.practiced, true);
  assert.equal(m.songs.test.yt, "x");
  assert.ok(m.songPacks.test);
});

test("song code survives iPhone smart dashes", async () => {
  let code = await S.encodePack({ ...pack, title: "x".repeat(300) + "--" });
  for (let i = 0; i < 50 && !code.includes("--"); i++) code = await S.encodePack({ ...pack, title: "y".repeat(i) });
  const mangled = code.replace(/--/g, "\u2014");
  assert.ok((await S.decodePack(mangled)).id === "test");
});

test("own inflate matches zlib (stored, fixed and dynamic blocks)", async () => {
  const zlib = await import("node:zlib");
  const { inflateRaw } = await import("../inflate.js");
  for (const n of [0, 1, 100, 5000, 70000]) {
    const b = Buffer.alloc(n);
    for (let k = 0; k < n; k++) b[k] = k % 3 ? 97 + (k % 11) : (k * 7919) & 255;
    for (const level of [0, 1, 9]) assert.deepEqual(Buffer.from(inflateRaw(new Uint8Array(zlib.deflateRawSync(b, { level })))), b);
  }
});

test("song library: sealed with the access word, any case or spacing; wrong word refused", async () => {
  const bytes = await S.seal(pack, "LunaRoja");
  assert.deepEqual(await S.open(bytes, " luna roja "), pack);
  await assert.rejects(S.open(bytes, "solazul"), /wrong key/);
});

test("pasted code with invisible direction marks still opens", async () => {
  const code = await S.encodePack(pack);
  assert.equal((await S.decodePack("\u200f\u202b" + code + "\u200e")).id, "test");
});

test("a line stops after 10 s even before a long instrumental", () => {
  const ls = S.parseLrc("[00:10.00]Uno dos\n[01:00.00]Tres", 70);
  assert.deepEqual(ls.map((l) => l.end), [20, 70]);
});
