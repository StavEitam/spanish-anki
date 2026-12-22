// Learning a song: pure logic (no DOM), unit-tested.
//
// A song "pack" holds what Claude wrote for one song: line translations, a glossary
// for every word, key words per verse and a few questions about the song. The pack
// never holds the lyrics themselves: those come at run time from LRCLIB (free,
// open, line-timed lyrics), so this public repository carries no song text. A pack
// reaches the app as a pasted code and is kept in the learner's own progress.

import { inflateRaw } from "./inflate.js";

export const PACK_PREFIX = "PALABRAS-SONG1:";
export const LRCLIB = "https://lrclib.net/api/get/";

export const norm = (s) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
  .replace(/[^a-zñ0-9 ]/g, "").replace(/\s+/g, " ").trim();
// a word as the glossary keys it: lower case, accents kept, no punctuation
export const wordKey = (w) => w.toLowerCase().replace(/^[^\p{L}]+|[^\p{L}]+$/gu, "");

const MAX_LINE = 10;
// "[mm:ss.xx]text" lines -> [{ t, end, text }], blank lines dropped (they mark ends)
export function parseLrc(lrc, duration = 0) {
  const raw = [];
  for (const line of lrc.split("\n")) {
    const m = line.match(/^\[(\d+):(\d+(?:\.\d+)?)\](.*)$/);
    if (m) raw.push({ t: Number(m[1]) * 60 + Number(m[2]), text: m[3].trim() });
  }
  const out = [];
  raw.forEach((r, i) => {
    if (!r.text) return;
    const next = raw[i + 1];
    // a line never runs past 10 s: a long instrumental before the next line is not part of it
    out.push({ t: r.t, end: Math.min(next ? next.t : Math.max(r.t + 4, duration), r.t + MAX_LINE), text: r.text });
  });
  return out;
}

// Join the timed lyrics with the pack's translations. Each pack line carries a short
// key of its text, so a different edit of the lyrics is caught instead of shown wrong.
export function joinLines(lrcLines, pack) {
  const lines = lrcLines.map((l, i) => {
    const p = pack.lines[i] || {};
    return { ...l, i, he: p.he || "", en: p.en || p.he || "", ok: !!p.k && norm(l.text).startsWith(p.k) };
  });
  return { lines, matches: lines.every((l) => l.ok) && lines.length === pack.lines.length };
}

export const keyOf = (text) => norm(text).slice(0, 14);

export function versesOf(pack, lines) {
  return pack.verses.map((v, n) => {
    const ls = lines.slice(v.from, v.to + 1);
    return { n, title: v.title, words: v.words || [], lines: ls, start: ls[0].t, end: ls[ls.length - 1].end, review: !!v.review };
  });
}

// split a line into words and the bits between them, for tap-to-translate
export function tokens(text) {
  return text.split(/(\s+)/).filter((x) => x !== "").map((x) => /\s/.test(x) ? { space: x } : { w: x, key: wordKey(x) });
}

export function gloss(pack, word, lang = "he") {
  const g = pack.gloss[wordKey(word)];
  if (!g) return null;
  return { he: g[0], en: g[1] || g[0], note: g[2] || "", text: lang === "en" ? (g[1] || g[0]) : g[0] };
}

// ---------------------------------------------------------------- progress
export function songState(state, id) {
  state.songs ??= {};
  return (state.songs[id] ??= { done: {}, best: null, practiced: false, yt: "", offset: 0 });
}
export function nextVerse(ss, count) {
  for (let n = 0; n < count; n++) if (!ss.done[n]) return n;
  return count;
}
export const allDone = (ss, count) => nextVerse(ss, count) >= count;

// ---------------------------------------------------------------- practice & test
function shuffle(a, rng) {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
const STOP = new Set(["a", "al", "de", "del", "el", "la", "las", "lo", "los", "y", "que", "en", "me", "te", "se", "mi",
  "tu", "yo", "no", "si", "es", "pa", "por", "un", "una", "oh", "uh", "ah", "ey", "ao", "baby", "my", "you're", "bebé"]);
const content = (pack, t) => t.key && t.key.length >= 3 && !STOP.has(t.key) && pack.gloss[t.key];

// Lines worth asking about: Spanish, with a translation, not a repeat of one already taken.
function distinctLines(lines) {
  const seen = new Set();
  return lines.filter((l) => {
    const k = norm(l.text);
    if (!l.he || seen.has(k) || !/[a-zñáéíóú]{3}/i.test(l.text) || /^(oh|you're|baby|uh)\b/i.test(l.text) && k.split(" ").length < 4) return false;
    seen.add(k);
    return true;
  });
}

function clozeQ(pack, line, pool, rng) {
  const toks = tokens(line.text);
  const cands = toks.map((t, i) => [t, i]).filter(([t]) => content(pack, t));
  if (!cands.length) return null;
  const [t, i] = cands[Math.floor(rng() * cands.length)];
  const others = shuffle(pool.filter((w) => w !== t.key), rng).slice(0, 3);
  if (others.length < 3) return null;
  const strip = (w) => w.replace(/^[^\p{L}]+|[^\p{L}']+$/gu, "");
  const answer = strip(t.w);
  const text = toks.map((x, k) => x.space ?? (k === i ? x.w.replace(answer, "＿＿＿") : x.w)).join("");
  return { kind: "cloze", line: line.i, prompt: text, answer, hint: line.he, hintEn: line.en,
    options: shuffle([answer, ...others], rng) };
}

function lineQ(line, all, rng, lang) {
  const tr = (l) => lang === "en" ? l.en : l.he;
  const others = [...new Set(shuffle(all.filter((l) => tr(l) !== tr(line)), rng).map(tr))].slice(0, 3);
  return { kind: "line", line: line.i, prompt: line.text, answer: tr(line), options: shuffle([tr(line), ...others], rng) };
}

function wordQ(pack, key, keys, rng, lang) {
  const g = (k) => gloss(pack, k, lang).text;
  const others = shuffle(keys.filter((k) => k !== key && g(k) !== g(key)), rng);
  const opts = [];
  for (const k of others) if (opts.length < 3 && !opts.includes(g(k))) opts.push(g(k));
  return { kind: "word", prompt: key, answer: g(key), options: shuffle([g(key), ...opts], rng) };
}

const aboutQ = (q, rng) => ({ kind: "about", prompt: q.q, answer: q.a, options: shuffle([q.a, ...q.wrong.slice(0, 3)], rng) });

// Practice: about 20 questions over the whole song (lines as a cloze or a meaning
// question, key words, questions about the song); hints allowed.
// Test: 12 questions, no hints, scored.
export function buildPractice(pack, lines, { test = false, n = test ? 12 : 20, lang = "he", rng = Math.random } = {}) {
  const ls = distinctLines(lines);
  const pool = [...new Set(lines.flatMap((l) => tokens(l.text)).filter((t) => content(pack, t)).map((t) => t.key))];
  const keyWords = [...new Set(pack.verses.flatMap((v) => v.words || []).map(wordKey))].filter((k) => pack.gloss[k]);
  const qs = [];
  shuffle([...ls], rng).forEach((l, k) => {
    const q = k % 2 ? lineQ(l, ls, rng, lang) : clozeQ(pack, l, pool, rng) || lineQ(l, ls, rng, lang);
    qs.push(q);
  });
  for (const k of shuffle([...keyWords], rng).slice(0, test ? 3 : 6)) qs.push(wordQ(pack, k, keyWords.length >= 4 ? keyWords : pool, rng, lang));
  for (const q of pack.questions || []) qs.push(aboutQ(q, rng));
  const about = shuffle(qs.filter((q) => q.kind === "about"), rng), rest = shuffle(qs.filter((q) => q.kind !== "about"), rng);
  return shuffle([...about.slice(0, test ? 4 : 3), ...rest].slice(0, n), rng);
}

export const isRight = (q, given) => given === q.answer;

// ---------------------------------------------------------------- pack codes
function b64(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function unb64(s) {
  const t = s.replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(t + "=".repeat((4 - t.length % 4) % 4)), (c) => c.charCodeAt(0));
}

export async function encodePack(pack) {
  const data = new TextEncoder().encode(JSON.stringify(pack));
  const out = new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer());
  return PACK_PREFIX + b64(out);
}

export async function decodePack(code) {
  // iPhone "smart punctuation" turns -- into an em dash and - into an en dash; text
  // copied from a right-to-left message carries invisible direction marks. Keep only
  // the characters a code is made of.
  const s = code.replace(/\u2014/g, "--").replace(/[\u2013\u2010\u2011\u2212]/g, "-").replace(/[^A-Za-z0-9_:-]/g, "");
  const at = s.indexOf("SONG1:");
  if (at < 0) throw new Error("not a song code");
  return unpack(s.slice(at + "SONG1:".length));
}

// ---------------------------------------------------------------- song library
// Songs Claude adds ship in web/data/songs/, encrypted (AES-GCM, key from a short
// access word the learner types once), so the public repository carries no
// readable lyrics or translations.
const SALT = new TextEncoder().encode("palabras-songs-v1");
export const normKey = (k) => String(k || "").toLowerCase().replace(/[^a-z0-9]/g, "");
async function aesKey(word) {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(normKey(word)), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", salt: SALT, iterations: 100000, hash: "SHA-256" }, base,
    { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
export async function seal(pack, word) {
  const raw = new TextEncoder().encode(JSON.stringify(pack));
  const z = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer());
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await aesKey(word), z));
  const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12);
  return out;
}
export async function open(bytes, word) {
  let z;
  try { z = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.subarray(0, 12) }, await aesKey(word), bytes.subarray(12))); }
  catch { throw new Error("wrong key"); }
  return JSON.parse(new TextDecoder().decode(inflateRaw(z)));
}

function unpack(body) {
  const s = body;
  let step = "base64", pack;
  try {
    const bytes = unb64(s);
    step = "inflate";
    const raw = inflateRaw(bytes);
    step = "utf8";
    const text = new TextDecoder().decode(raw);
    step = "json";
    pack = JSON.parse(text);
  } catch (e) { throw new Error(`${step}: ${e.message}`); }
  if (!pack.id || !pack.lrclib || !Array.isArray(pack.lines) || !Array.isArray(pack.verses)) throw new Error("bad song code");
  return pack;
}

// YouTube link (watch, youtu.be, shorts, music, embed) -> video id
export function youtubeId(link) {
  const m = String(link).trim().match(/(?:youtu\.be\/|[?&]v=|\/shorts\/|\/embed\/|\/live\/)([\w-]{11})/) ||
    String(link).trim().match(/^([\w-]{11})$/);
  return m ? m[1] : "";
}
