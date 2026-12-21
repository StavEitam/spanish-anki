// Pure logic for learning a song (no DOM), unit-tested with `node --test web/tests`.
// A song is learned verse by verse; practice and the test come after the last verse.
import { normalize } from "./core.js";

export const BLANK = "＿＿＿";
export const TEST_PASS = 0.8;

// ---------------------------------------------------------------- input
// The video id in any usual YouTube link (or a bare id), else null.
export function videoId(url) {
  const s = String(url || "").trim();
  if (/^[\w-]{11}$/.test(s)) return s;
  const m = s.match(/(?:youtu\.be\/|[?&]v=|\/(?:embed|shorts|live)\/)([\w-]{11})(?![\w-])/);
  return m && /(?:youtube(?:-nocookie)?\.com|youtu\.be)\//.test(s) ? m[1] : null;
}

const isHeader = (l) => /^\[.*\]$/.test(l) || /^\((?:coro|verso|estribillo|puente|intro|outro)[^)]*\)$/i.test(l);

// Lyrics text -> verses of lines. An empty line or a [Coro] header starts a new verse;
// a long block is cut into parts of at most `max` lines.
export function parseLyrics(text, max = 8) {
  const verses = [[]];
  for (const raw of String(text || "").split(/\r?\n/)) {
    const l = raw.trim();
    if (!l || isHeader(l)) { if (verses.at(-1).length) verses.push([]); continue; }
    verses.at(-1).push(l);
  }
  const out = [];
  for (const v of verses) {
    const parts = Math.ceil(v.length / max), size = Math.ceil(v.length / (parts || 1));
    for (let i = 0; i < v.length; i += size) out.push(v.slice(i, i + size));
  }
  return out;
}

// Translations: one row for each different line of the song, in order: "Hebrew | English".
// Repeated lines (a chorus) are translated once.
export function uniqueLines(verses) {
  const seen = new Map();
  for (const l of verses.flat()) if (!seen.has(normalize(l))) seen.set(normalize(l), l);
  return [...seen.values()];
}

export function parseTranslations(text) {
  return String(text || "").split(/\r?\n/).map((l) => l.trim().replace(/^\d+[.)]\s*/, "")).filter(Boolean)
    .map((l) => { const [he, en] = l.split("|").map((x) => x.trim()); return { he: he || "", en: en || "" }; });
}

// Verses ready for study. A verse that repeats an earlier one is learned only once.
export function buildSong(lyrics, translations = "") {
  const parsed = parseLyrics(lyrics), lines = uniqueLines(parsed), tr = parseTranslations(translations);
  const byLine = new Map(lines.map((l, i) => [normalize(l), tr[i]]));
  const verses = [], seen = new Set();
  for (const v of parsed) {
    const key = v.map(normalize).join("\n");
    if (seen.has(key)) continue;
    seen.add(key);
    verses.push(v.map((es) => ({ es, he: byLine.get(normalize(es))?.he || "", en: byLine.get(normalize(es))?.en || "" })));
  }
  return { verses, lineCount: lines.length, trCount: tr.length, aligned: !tr.length || tr.length === lines.length };
}

// ---------------------------------------------------------------- words
const SPOKEN = { "pa": "para", "pal": "para", "to": "todo", "toa": "todo", "na": "nada", "toy": "estar", "ta": "estar", "tas": "estar" };
const bare = (w) => w.toLowerCase().replace(/[’']/g, "");

// Every form we can recognise -> deck words. Exact spelling is kept apart from the
// accent-less one, so "té" and "te" do not mix when the song spells them right.
export function wordIndex(deck, conj = {}) {
  const exact = new Map(), loose = new Map(), byLemma = new Map(deck.words.map((w) => [w.lemma, w]));
  const put = (m, k, w) => { const a = m.get(k); if (!a) m.set(k, [w]); else if (!a.includes(w)) a.push(w); };
  const add = (form, w) => { if (!form || / /.test(form)) return; put(exact, form.toLowerCase(), w); put(loose, normalize(form), w); };
  const flat = (v) => (typeof v === "string" ? [v] : Object.values(v || {}).flatMap(flat));
  for (const w of deck.words) add(w.lemma, w);
  for (const w of deck.words) {
    add(w.fem, w);
    for (const f of flat(conj[w.lemma])) add(f, w);
    for (const c of w.clozes || []) add(c.answer, w);
  }
  return { exact, loose, byLemma };
}

// Deck words a token of the lyrics may be (best first, at most two).
export function lookup(index, token) {
  const t = bare(token), n = normalize(t);
  const get = (k) => index.exact.get(k) || index.loose.get(normalize(k));
  if (/[’']/.test(token) && SPOKEN[n]) { const w = index.byLemma.get(SPOKEN[n]); if (w) return [w]; }
  let hit = get(t);
  const tries = [];
  if (n.endsWith("ces")) tries.push(t.slice(0, -3) + "z");
  if (n.endsWith("es")) tries.push(t.slice(0, -2));
  if (n.endsWith("s")) tries.push(t.slice(0, -1));
  if (/as?$/.test(n)) tries.push(t.replace(/as?$/, "o"), t.replace(/as?$/, ""));
  tries.push(t.replace(/(?:me|te|se|nos|lo|la|le|los|las|les){1,2}$/, ""));
  for (const k of tries) { if (hit) break; if (k.length > 1) hit = get(k); }
  if (!hit && SPOKEN[n]) hit = [index.byLemma.get(SPOKEN[n])].filter(Boolean);
  // a word that is itself a headword comes before one that only has it as a form
  return [...(hit || [])].sort((a, b) => (normalize(b.lemma) === n) - (normalize(a.lemma) === n)).slice(0, 2);
}

// A line cut into words and the text between them.
export function tokens(line) {
  return (line.match(/[\p{L}\p{M}]+[’']?|[^\p{L}\p{M}]+/gu) || []).map((s) => ({ s, word: /^\p{L}/u.test(s) }));
}

const he1 = (w) => w.he.split(/[,;]/)[0].replace(/\s*\([^)]*\)/g, "").trim();
const en1 = (w) => (w.en || "").split(/[,;]/)[0].replace(/\s*\([^)]*\)/g, "").trim();
export const gloss = (w, lang) => (lang === "en" && en1(w)) || he1(w);

// The words worth meeting before a verse: the rarest ones the learner has not met yet.
export function newWords(verse, index, met = () => false, n = 5) {
  const out = new Map();
  for (const l of verse) for (const t of tokens(l.es)) {
    const w = t.word && lookup(index, t.s)[0];
    if (w && w.rank > 100 && !met(w) && !out.has(w.lemma)) out.set(w.lemma, { form: t.s, word: w });
  }
  return [...out.values()].sort((a, b) => b.word.rank - a.word.rank).slice(0, n);
}

// ---------------------------------------------------------------- progress
export const emptyProgress = () => ({ verse: 0, step: "listen", practiced: false, best: null });
const STEPS = ["listen", "lines", "sing"];

export function nextStep(p, song) {
  const i = STEPS.indexOf(p.step);
  if (i < STEPS.length - 1) return { ...p, step: STEPS[i + 1] };
  return { ...p, verse: Math.min(p.verse + 1, song.verses.length), step: "listen" };
}
// Practice and the test open only after every verse was learned.
export const learnedAll = (p, song) => p.verse >= song.verses.length;

// ---------------------------------------------------------------- practice & test
function shuffle(a, rng) {
  const r = [...a];
  for (let i = r.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [r[i], r[j]] = [r[j], r[i]]; }
  return r;
}

// Fill-in-the-blank questions over the whole song, one for each different word.
// The wrong choices come from the song first, then from the deck.
export function questions(song, index, deck, n = 10, rng = Math.random) {
  const all = [], words = new Map();
  song.verses.forEach((v, vi) => v.forEach((l) => {
    const ts = tokens(l.es);
    if (ts.filter((t) => t.word).length < 3) return;
    ts.forEach((t, i) => {
      const w = t.word && t.s.length > 2 && lookup(index, t.s)[0];
      if (!w) return;
      if (!words.has(w.lemma)) words.set(w.lemma, t.s);
      if (w.rank <= 60) return;
      all.push({ verse: vi, line: l, word: w, answer: t.s, text: ts.map((x, k) => (k === i ? BLANK : x.s)).join("") });
    });
  }));
  const used = new Set(), picked = [];
  for (const q of shuffle(all, rng)) {
    if (picked.length >= n || used.has(q.word.lemma)) continue;
    used.add(q.word.lemma); picked.push(q);
  }
  const extra = shuffle(deck.words.filter((w) => w.rank > 60 && w.rank < 1200 && !/ /.test(w.lemma)), rng).slice(0, 60);
  return picked.sort((a, b) => a.verse - b.verse).map((q) => {
    const pool = [...shuffle([...words].map(([l, form]) => ({ es: form, w: index.byLemma.get(l) })), rng),
                  ...extra.map((w) => ({ es: w.lemma, w }))];
    const opts = [{ es: q.answer.toLowerCase(), w: q.word, ok: true }];
    const rank = (o) => (o.w.pos === q.word.pos ? 0 : 1);
    for (const o of pool.sort((a, b) => rank(a) - rank(b))) {
      if (opts.length === 4) break;
      const es = o.es.toLowerCase();
      if (opts.some((x) => normalize(x.es) === normalize(es) || he1(x.w) === he1(o.w))) continue;
      opts.push({ es, w: o.w, ok: false });
    }
    return { ...q, options: shuffle(opts, rng) };
  });
}
