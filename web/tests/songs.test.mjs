import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as songs from "../songs-core.js";

const read = (f) => JSON.parse(readFileSync(new URL(`../data/${f}`, import.meta.url)));
const deck = read("deck.json"), index = songs.wordIndex(deck, read("conj.json"));
// our own lines, written for the tests
const TEXT = `[Verso 1]
Camino por la calle buscando tu mirada
La noche está muy fría y no tengo nada

[Coro]
Canta conmigo, amigo, hasta mañana
Abre la puerta y también la ventana

Quiero volver pa' la casa de mi hermana

(Coro)
Canta conmigo, amigo, hasta mañana
Abre la puerta y también la ventana`;

test("video id from the usual links", () => {
  for (const u of ["https://youtu.be/abcdefghijk?si=x", "https://www.youtube.com/watch?v=abcdefghijk&t=3",
                   "https://m.youtube.com/watch?app=x&v=abcdefghijk", "https://www.youtube.com/shorts/abcdefghijk", "abcdefghijk"])
    assert.equal(songs.videoId(u), "abcdefghijk");
  assert.equal(songs.videoId("https://open.spotify.com/track/3h5T5JypYU7huFiVYhv1dr"), null);
  assert.equal(songs.videoId("https://evil.example/?v=abcdefghijk"), null);
});

test("verses: headers split, a repeated chorus is learned once, translations line up", () => {
  const s = songs.buildSong(TEXT, "1. א | A\n2. ב | B\n3. ג | C\n4. ד\n5. ה | E");
  assert.deepEqual(s.verses.map((v) => v.length), [2, 2, 1]);
  assert.equal(s.lineCount, 5);
  assert.ok(s.aligned);
  assert.deepEqual([s.verses[1][0].he, s.verses[1][0].en, s.verses[1][1].en], ["ג", "C", ""]);
  assert.ok(!songs.buildSong(TEXT, "א | A").aligned);
  assert.ok(songs.buildSong(TEXT).aligned);
});

test("a long block is cut into short verses", () => {
  assert.deepEqual(songs.parseLyrics(Array(18).fill("la la").join("\n")).map((v) => v.length), [6, 6, 6]);
});

test("lookup: conjugated, plural, feminine, attached pronouns and spoken forms", () => {
  const l = (w) => songs.lookup(index, w).map((x) => x.lemma);
  assert.equal(l("tengo")[0], "tener");
  assert.equal(l("noches")[0], "noche");
  assert.equal(l("fría")[0], "frío");
  assert.equal(l("pa'")[0], "para");
  assert.equal(l("besarte")[0], "besar");
  assert.deepEqual(l("xyzzy"), []);
});

test("tokens keep the line intact", () => {
  const line = "¿Dónde está, mi amor? pa' ti";
  assert.equal(songs.tokens(line).map((t) => t.s).join(""), line);
});

test("practice and test open only after every verse", () => {
  const s = songs.buildSong(TEXT);
  let p = songs.emptyProgress();
  for (let i = 0; i < 8; i++) { p = songs.nextStep(p, s); assert.ok(!songs.learnedAll(p, s)); }
  p = songs.nextStep(p, s);
  assert.ok(songs.learnedAll(p, s));
});

test("questions: one right answer among four different choices, the blank hides it", () => {
  const s = songs.buildSong(TEXT), qs = songs.questions(s, index, deck, 10);
  assert.ok(qs.length >= 5);
  assert.equal(new Set(qs.map((q) => q.word.lemma)).size, qs.length);
  for (const q of qs) {
    assert.equal(q.options.length, 4);
    assert.equal(new Set(q.options.map((o) => o.es)).size, 4);
    assert.equal(q.options.filter((o) => o.ok).length, 1);
    assert.equal(q.text.replace(songs.BLANK, q.answer), q.line.es);
  }
});
