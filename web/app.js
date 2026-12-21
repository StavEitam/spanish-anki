import * as core from "./core.js";
import * as sync from "./sync.js";
import * as game from "./game.js";
import * as songs from "./songs-ui.js";
const { Rating, State } = core;

const KEY = "palabras:v1";
const $app = document.getElementById("app");
const $stats = document.getElementById("stats");
let deck, placementData, state, f, conjData = null;

// ---------------------------------------------------------------- storage
function load() {
  try { return { ...core.emptyState(), ...JSON.parse(localStorage.getItem(KEY)) }; }
  catch { return core.emptyState(); }
}
const APP_VERSION = 20;   // keep in step with the cache name in sw.js
function writeLocal() { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch {} }
function save() { state.updatedAt = Date.now(); writeLocal(); renderStats(); scheduleSync(); }

// ---------------------------------------------------------------- cloud sync
const LAST_SYNC = "palabras:lastSync";
let syncTimer = null, syncing = null, syncError = null;
function scheduleSync(ms = 4000) {
  if (!sync.user()) return;
  clearTimeout(syncTimer); syncTimer = setTimeout(() => syncNow(), ms);
}
// Pull the cloud copy, merge it into this phone's progress, push the result back.
function syncNow() {
  if (!sync.user()) return Promise.resolve(false);
  if (syncing) return syncing;
  clearTimeout(syncTimer);
  syncing = (async () => {
    try {
      const remote = await sync.pull();
      const before = JSON.stringify(state);
      if (remote) Object.assign(state, core.mergeStates(state, { ...core.emptyState(), ...remote }));
      writeLocal();
      await sync.push(state);
      syncError = null;
      try { localStorage.setItem(LAST_SYNC, String(Date.now())); } catch {}
      return JSON.stringify(state) !== before;
    } catch (e) { syncError = e; return false; }
    finally { syncing = null; renderStats(); }
  })();
  return syncing;
}
const lastSync = () => Number(localStorage.getItem(LAST_SYNC)) || 0;

// ---------------------------------------------------------------- helpers
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const h = (html) => { if (!html.includes("data-song-page")) songs.hide(); $app.innerHTML = html; window.scrollTo(0, 0); };
const POS_HE = { noun: "שם עצם", verb: "פועל", adj: "תואר", adv: "תואר הפועל", pron: "כינוי", prep: "מילת יחס",
  conj: "מילת חיבור", intj: "מילת קריאה", det: "מיידע / כמת", num: "מספר", contraction: "צירוף" };

// Pronunciation with the phone's own Spanish voice. iOS quirks handled here:
// voices load late, speech must first start from a tap, and cancel() right
// before speak() can swallow the new utterance.
let voices = [];
const loadVoices = () => { voices = speechSynthesis.getVoices(); };
if ("speechSynthesis" in window) {
  loadVoices();
  speechSynthesis.addEventListener?.("voiceschanged", loadVoices);
}
// iOS 17+: play sound even when the silent switch is on (like a video does)
try { if (navigator.audioSession) navigator.audioSession.type = "playback"; } catch {}
const esVoice = () => voices.find((v) => v.lang === "es-ES") || voices.find((v) => v.lang.startsWith("es"));
function speak(text) {
  if (!("speechSynthesis" in window)) return;
  const go = () => {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "es-ES"; u.rate = 0.9;
    // only the language, not a voice: the phone then uses the voice chosen in its
    // settings for Spanish (Spain); any Spanish voice when there is none for Spain
    if (!voices.some((v) => v.lang === "es-ES")) { const v = esVoice(); if (v) u.lang = v.lang; }
    let started = false;
    u.onstart = () => { started = true; };
    u.onerror = (e) => { if (e.error !== "interrupted" && e.error !== "canceled") toast(`🔇 ההשמעה נכשלה (${e.error})`); };
    speechSynthesis.speak(u);
    // a stuck speech queue on iOS: clear it so the next tap works, and say what to check
    setTimeout(() => {
      if (started) return;
      speechSynthesis.cancel();
      if (!voices.length) loadVoices();
      toast(voices.length && !esVoice() ? "🔇 אין קול ספרדי במכשיר: הגדרות ← נגישות ← תוכן מדובר ← קולות ← ספרדית"
        : "🔇 לא שומע? בדוק את מתג השקט בצד הטלפון ואת עוצמת הקול, ונסה שוב");
    }, 2500);
  };
  speechSynthesis.resume();
  if (speechSynthesis.speaking || speechSynthesis.pending) { speechSynthesis.cancel(); setTimeout(go, 120); } else go();
}

// Highlight the word in a sentence, irregular forms included (puedo, has, fue).
let conjMap = null;
const CLITIC = /^(me|te|se|lo|la|le|nos|os|los|las|les){1,2}$/;
function bold(sentence, lemma) {
  const n = core.normalize;
  const L = n(lemma);
  const forms = new Set([L, ...Object.values(conjMap?.[lemma] || {}).flat().filter(Boolean).map(n)]);
  const w = deck?.words.find((x) => x.lemma === lemma);
  if (w?.fem) forms.add(n(w.fem));
  for (const c of w?.clozes || []) forms.add(n(c.answer));
  const stem = L.slice(0, Math.max(2, L.length - 2));
  return esc(sentence).replace(/[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]+/g, (t) => {
    const x = n(t);
    const hit = forms.has(x) || [...forms].some((f) => f.length > 1 && x.startsWith(f) && CLITIC.test(x.slice(f.length)))  // dime, déjame
      || (L.length > 3 && x.startsWith(stem));
    return hit ? `<b>${t}</b>` : t;
  });
}

// "el agua", "la casa", "blanco / blanca"
function headword(word) {
  const art = word.art ? `<span class="art">${esc(word.art)}</span> ` : "";
  const fem = word.fem ? ` <span class="fem">/ ${esc(word.fem)}</span>` : "";
  return `<div class="es" dir="ltr">${art}${esc(word.lemma)}${fem}</div>`;
}

const GENDER_HE = { m: "זכר", f: "נקבה", "m or f": "זכר או נקבה", mf: "זכר או נקבה", "m pl": "זכר רבים", "f pl": "נקבה רבים" };
function posLine(word) {
  const g = word.gender ? ` · ${GENDER_HE[word.gender] || word.gender}` : "";
  return `<div class="pos">${POS_HE[word.pos] || esc(word.pos)}${g}</div>`;
}

function loadConj() {
  conjData ??= fetch("data/conj.json").then((r) => r.json()).then((c) => (conjMap = c)).catch(() => { conjData = null; return {}; });
  return conjData;
}

const TENSE_HE = [["pres", "הווה", "presente"], ["pret", "עבר (חד-פעמי)", "pretérito"], ["impf", "עבר (מתמשך / הרגל)", "imperfecto"],
  ["fut", "עתיד", "futuro"], ["cond", "תנאי (הייתי…)", "condicional"], ["subj", "סוביונקטיבו הווה", "subjuntivo"], ["imp", "ציווי", "imperativo"]];
const PERSONS = ["yo", "tú", "él", "nos.", "vos.", "ellos"];

function conjBox(word) {
  return word.pos === "verb" ? `<details class="conj" data-lemma="${esc(word.lemma)}"><summary>טבלת נטיות</summary><div class="conj-body muted">טוען…</div></details>` : "";
}

async function fillConj(box) {
  const t = (await loadConj())[box.dataset.lemma];
  const body = box.querySelector(".conj-body");
  if (!t) { body.textContent = "אין טבלה למילה הזאת."; return; }
  const extra = [t.ger && `גרונדיו (‎-ing): <b>${esc(t.ger)}</b>`, t.part && `בינוני פעול: <b>${esc(t.part)}</b>`].filter(Boolean).join(" · ");
  body.classList.remove("muted");
  body.innerHTML = (extra ? `<p dir="rtl">${extra}</p>` : "") + `<p class="muted small">él = הוא/היא/אתה (usted) · ellos = הם/הן/אתם (ustedes)</p><div class="tenses">` + TENSE_HE.filter(([k]) => t[k]).map(([k, he, es]) => `
    <div class="tense"><div class="tense-name">${he} <small dir="ltr">${es}</small></div>
    <table dir="ltr">${t[k].map((f, i) => f ? `<tr><td class="muted">${PERSONS[i]}</td><td><b>${esc(f)}</b></td></tr>` : "").join("")}</table></div>`).join("") + "</div>";
}

function moreExamples(word, skipId) {
  const list = word.clozes.filter((c) => c.id !== skipId && c.id !== word.example?.id);
  if (!list.length) return "";
  return `<details class="more"><summary>עוד דוגמאות (${list.length})</summary>${list.map((c) => {
    const es = c.text.replace("＿＿＿", c.answer);
    return `<div class="example"><div class="es-line">${bold(es, word.lemma)} <button class="speak mini" data-say="${esc(es)}">🔊</button></div>
      <div class="tr" lang="${c.lang === "en" ? "en" : "he"}">${esc(c.tr)}</div></div>`;
  }).join("")}</details>`;
}

// The full picture of a word (card back and dictionary page).
function wordInfo(word, skipClozeId) {
  const showEn = state.settings.showEnglish !== false;
  const ex = word.example ? `<div class="example">
      <div class="es-line">${bold(word.example.es, word.lemma)} <button class="speak mini" data-say="${esc(word.example.es)}">🔊</button></div>
      <div class="tr" lang="${word.example.lang === "en" ? "en" : "he"}">${esc(word.example.tr)}</div></div>` : "";
  const mn = word.mnemonics.length ? `<div class="mnemonics"><ol>${word.mnemonics.map((m) => `<li>${esc(m)}</li>`).join("")}</ol></div>` : "";
  const enGloss = showEn && word.en ? `<div class="en-gloss" lang="en">${esc(word.en)}</div>` : "";
  const mnEn = showEn && word.mnemonics_en?.length
    ? `<div class="mnemonics en" lang="en"><span class="flag">EN</span> ${word.mnemonics_en.map(esc).join(" · ")}</div>` : "";
  return `${headword(word)}${posLine(word)}<div class="he">${esc(word.he)}</div>${enGloss}
      <div class="note">${esc(word.note)}</div><button class="speak" data-say="${esc(word.lemma)}">🔊 השמע</button>${ex}${mn}${mnEn}
      ${conjBox(word)}${moreExamples(word, skipClozeId)}
      <div class="src">Wiktionary · ${word.example ? `Tatoeba #${word.example.id}` : ""}</div>`;
}

// wire 🔊 buttons and lazy conjugation tables inside the current screen
function wire() {
  $app.querySelectorAll("[data-say]").forEach((b) => b.onclick = () => speak(b.dataset.say));
  $app.querySelectorAll("details.conj").forEach((d) => d.addEventListener("toggle", () => d.open && fillConj(d), { once: true }));
}

function interval(card) {
  const ms = card.due - new Date();
  const m = Math.round(ms / 60000);
  if (m < 60) return `${Math.max(1, m)} דק׳`;
  const hrs = Math.round(m / 60);
  if (hrs < 24) return `${hrs} שע׳`;
  const d = Math.round(hrs / 24);
  if (d < 31) return `${d} ימים`;
  return `${(d / 30).toFixed(1)} חוד׳`;
}

function renderStats() {
  if (!deck || !state.level) { $stats.innerHTML = ""; return; }
  const st = core.streak(state), xp = game.xpToday(state), g = game.goal(state);
  const fr = state.freezes ? `<span class="lit ice" title="הקפאות רצף">❄️ <b>${state.freezes}</b></span>` : "";
  const cloud = sync.user() ? `<span class="cloud ${syncError ? "err" : "lit"}" title="גיבוי בענן">${syncError ? "☁️!" : "☁️"}</span>` : "";
  $stats.innerHTML = `<span class="${st ? "lit" : ""}">🔥 <b>${st}</b></span>${fr}<span class="${xp >= g ? "lit xpdone" : ""}">⚡ <b>${xp}</b>/${g}</span>${cloud}`;
}

// ---------------------------------------------------------------- placement
let placement, roundItems, picked;

function startPlacement() {
  placement = core.newPlacement();
  h(`<div class="card">
      <h1>בוא נמצא את הרמה שלך</h1>
      <p>נציג כמה סבבים קצרים של מילים בספרדית. סמן רק מילים שאתה <b>בטוח</b> שאתה יודע מה הן אומרות.</p>
      <p class="muted">חלק מהמילים מומצאות, כדי לבדוק שלא מנחשים. לוקח פחות מדקה.</p>
    </div>
    <div class="actions"><button class="btn primary" id="go">יאללה</button>
    <button class="btn ghost" id="zero">אני מתחיל מאפס</button></div>`);
  $("#go").onclick = placementRound;
  $("#zero").onclick = () => finishPlacement(1);
}

function placementRound() {
  roundItems = core.roundWords(placement, placementData.lemmas, placementData.pseudo);
  picked = new Set();
  const n = placement.rounds.length + 1;
  const total = Math.ceil(Math.log2(core.BANDS.length + 1));
  h(`<div class="progress"><div style="width:${Math.min(100, (n - 1) / total * 100)}%"></div></div>
    <div class="card"><div class="kind">סבב ${n}</div><h2>אילו מהמילים אתה מכיר?</h2>
      <div class="chips">${roundItems.map((i, k) => `<button class="chip" aria-pressed="false" data-k="${k}">${esc(i.w)}</button>`).join("")}</div>
    </div>
    <div class="actions"><button class="btn primary" id="next">המשך</button></div>`);
  $app.querySelectorAll(".chip").forEach((b) => b.onclick = () => {
    const w = roundItems[b.dataset.k].w;
    picked.has(w) ? picked.delete(w) : picked.add(w);
    b.setAttribute("aria-pressed", picked.has(w));
  });
  $("#next").onclick = () => {
    core.answerRound(placement, roundItems, picked);
    placement.done ? finishPlacement(core.placementLevel(placement)) : placementRound();
  };
}

function finishPlacement(level) {
  state.level = level;
  state.placement = placement ? { rounds: placement.rounds, level, at: Date.now() } : { level, at: Date.now() };
  save();
  const warn = placement && core.overclaimed(placement)
    ? `<p class="banner">שמנו לב שסימנת גם מילים מומצאות 🙂 אם הרמה נראית גבוהה מדי, אפשר לעשות את המבחן שוב בהגדרות.</p>` : "";
  const covered = Math.max(...deck.coverage);
  const beyond = level > covered
    ? `<p class="banner">כרגע יש תוכן עד דרגה ${covered}. נמשיך משם, ובכל עדכון יתווספו מילים.</p>` : "";
  if (level > covered) state.level = covered;
  save();
  h(`<div class="card center"><h1>${level <= 1 ? "מתחילים מההתחלה" : `הרמה שלך: ~${level}`}</h1>
      <p>${level <= 1 ? "נתחיל מהמילים הנפוצות ביותר." : `נראה שאתה מכיר את ${level} המילים הנפוצות. נתחיל מכאן.`}</p>
      <p class="muted">האפליקציה ממשיכה ללמוד אותך: אם מילים חדשות קלות לך, היא תציע לקפוץ קדימה.</p></div>
    ${warn}${beyond}
    <div class="actions"><button class="btn primary" id="go">להמשיך</button></div>`);
  $("#go").onclick = dashboard;
}

// ---------------------------------------------------------------- study (swipe cards)
// New word  → an intro card with its meaning: swipe right "ללמוד", left "כבר יודע".
// Any test  → tap to flip, then swipe right "זכרתי" (Good), left "שוב" (Again), ★ = Easy.
let current, session = null, lastUndo = null, revealed = false;

function newSession() {
  session = { done: 0, fresh: 0, again: 0, combo: 0, best: 0, start: Date.now(), xp0: game.xpToday(state), total: core.todayPlan(state).left };
  lastUndo = null;
}

function study() {
  if (!session) newSession();
  const advice = core.adaptationAdvice(state, deck);
  if (advice) return showAdvice(advice);
  current = core.nextItem(state, deck);
  renderStats();
  if (current.kind === "limit") return doneForToday();
  if (current.kind === "end") return endOfContent(current.coverage);
  if (current.kind === "gate") return gateScreen(current.gate);
  revealed = false;
  showCard();
}

function cardKind(id) { return id.endsWith("|r") ? "r" : id.endsWith("|p") ? "p" : "c"; }
const isIntro = () => current.kind === "new";
const clozeOf = (word, id) => word.clozes.find((c) => `${word.lemma}|c${c.id}` === id);

const KIND_TAG = { new: "✨ מילה חדשה", check: "🧠 בוא נראה אם זוכר", review: "חזרה", unlocked: "🔓 שלב חדש" };

function frontFace() {
  const { id, word } = current;
  const k = cardKind(id);
  if (k === "p") {
    const alts = core.synonyms(deck, word);
    const hint = alts.length ? `<div class="note">יש כמה מילים כאלה. רמז: מתחילה ב-<b dir="ltr">${esc(word.lemma[0])}…</b> (${word.lemma.length} אותיות)</div>` : "";
    return `<div class="he xl">${esc(word.he)}</div>${posLine(word)}${hint}<div class="ask">איך אומרים בספרדית?</div>`;
  }
  if (k === "c") {
    const c = clozeOf(word, id);
    const hint = current.hint ? `<div class="cloze-hint">💡 ${esc(word.he.split(/[,;]/)[0])}</div>` : "";
    const choices = current.choices ? `<div class="choices">${current.choices.map((o, k) =>
        `<button class="choice${current.picked != null ? (o.ok ? " right" : k === current.picked ? " wrong" : "") : ""}" data-choice="${k}"
          ${current.picked != null ? "disabled" : ""}><b dir="ltr">${esc(o.es)}</b><span>${esc(o.he)}</span></button>`).join("")}</div>` : "";
    const tools = current.choices ? "" : `<div class="cloze-tools">
        ${current.hint ? "" : `<button class="btn ghost small" id="hint">💡 רמז</button>`}
        <button class="btn ghost small" id="choose">🔤 4 אפשרויות</button></div>`;
    return `<div class="es-sentence">${esc(c.text)}</div><div class="ask">איזו מילה חסרה?</div>${hint}${tools}${choices}`;
  }
  return `${headword(word)}${posLine(word)}<button class="speak" data-say="${esc(word.lemma)}">🔊</button><div class="ask">מה זה אומר?</div>`;
}

// The essentials up front, the rest folded under "עוד על המילה".
function backFace(skipClozeId) {
  const { word } = current;
  const showEn = state.settings.showEnglish !== false;
  const ex = word.example ? `<div class="example">
      <div class="es-line">${bold(word.example.es, word.lemma)} <button class="speak mini" data-say="${esc(word.example.es)}">🔊</button></div>
      <div class="tr" lang="${word.example.lang === "en" ? "en" : "he"}">${esc(word.example.tr)}</div></div>` : "";
  const mn = word.mnemonics.length ? `<div class="mnemonics">💡 ${esc(word.mnemonics[0])}</div>` : "";
  const rest = [
    word.note && `<div class="note">${esc(word.note)}</div>`,
    showEn && word.en && `<div class="en-gloss" lang="en">${esc(word.en)}</div>`,
    word.mnemonics.length > 1 && `<div class="mnemonics"><ol>${word.mnemonics.slice(1).map((m) => `<li>${esc(m)}</li>`).join("")}</ol></div>`,
    showEn && word.mnemonics_en?.length && `<div class="mnemonics en" lang="en"><span class="flag">EN</span> ${word.mnemonics_en.map(esc).join(" · ")}</div>`,
    conjBox(word), moreExamples(word, skipClozeId),
  ].filter(Boolean).join("");
  const syn = core.synonyms(deck, word);
  const synLine = syn.length ? `<div class="note syn">מילה נרדפת: ${syn.map((l) => `<b dir="ltr">${esc(l)}</b>`).join(", ")}</div>` : "";
  return `${headword(word)}${posLine(word)}<div class="he xl">${esc(word.he)}</div>${synLine}
    <button class="speak" data-say="${esc(word.lemma)}">🔊</button>${ex}${mn}
    ${rest ? `<details class="more-info"><summary>עוד על המילה</summary>${rest}</details>` : ""}`;
}

function cardBody() {
  const { id, word } = current;
  if (isIntro()) return backFace();
  if (!revealed) return frontFace() + `<div class="tap">הקש כדי להפוך ↻</div>`;
  if (cardKind(id) === "c") {
    const c = clozeOf(word, id);
    const full = c.text.replace("＿＿＿", c.answer);
    const res = current.picked == null ? "" : current.choices[current.picked].ok
      ? `<div class="banner ok">נכון! ✓</div>` : `<div class="banner bad">בחרת <b dir="ltr">${esc(current.choices[current.picked].es)}</b> · התשובה: <b dir="ltr">${esc(c.answer)}</b></div>`;
    return `${res}<div class="es-sentence">${esc(c.text).replace("＿＿＿", `<span class="answer">${esc(c.answer)}</span>`)}
        <button class="speak mini" data-say="${esc(full)}">🔊</button></div>
      <div class="tr" lang="${c.lang === "en" ? "en" : "he"}">${esc(c.tr)}</div><hr>${backFace(c.id)}`;
  }
  return backFace();
}

function showCard() {
  const intro = isIntro();
  const canSwipe = intro || revealed;
  const [yes, no] = intro ? ["ללמוד ✓", "כבר יודע"] : ["זכרתי ✓", "שוב ✗"];
  const plan = core.todayPlan(state);
  session.total = Math.max(session.total || 0, session.done + plan.left);
  const total = session.total, doneN = session.done;
  const combo = session.combo >= 3 ? `<span class="combo">🔥 ${session.combo} ברצף</span>` : "";
  const buttons = current.forced
    ? `<button class="btn primary flipbtn" id="go-on">המשך · נחזור על זה בקרוב</button>`
    : canSwipe
    ? `<button class="round undo" id="undo" ${lastUndo ? "" : "disabled"} aria-label="בטל">↶</button>
       <button class="round nope" id="no" aria-label="${no}">✗</button>
       <button class="round star" id="easy" aria-label="יודע בטוח – לא לשאול שוב">★</button>
       <button class="round like" id="yes" aria-label="${yes}">✓</button>`
    : `<button class="round undo" id="undo" ${lastUndo ? "" : "disabled"} aria-label="בטל">↶</button>
       <button class="btn primary flipbtn" id="flip">הפוך</button>
       <button class="round star" id="easy" aria-label="יודע בטוח – לא לשאול שוב">★</button>`;
  const hint = current.forced ? "" : intro ? "ימינה = ללמוד · שמאלה = כבר יודע · ★ = יודע בטוח" : canSwipe ? "ימינה = זכרתי · שמאלה = שוב · ★ / למעלה = יודע בטוח, לא לשאול שוב" : "★ = יודע בטוח, לא צריך לשאול שוב";
  // first time only: a short coach line for each kind of card
  const tipKey = intro ? "intro" : canSwipe ? "rate" : "flip";
  const TIPS = {
    intro: "👋 זו מילה חדשה: קרא, הקשב ותסתכל על הדוגמה. אחר כך החלק <b>ימינה</b> כדי ללמוד אותה, או <b>שמאלה</b> אם אתה כבר מכיר אותה.",
    flip: "🧠 עכשיו נסה להיזכר מה זה אומר, ורק אז הקש על הכרטיס כדי לבדוק.",
    rate: "היית צודק? החלק <b>ימינה</b> אם זכרת, <b>שמאלה</b> אם לא (הוא יחזור בקרוב). ⭐ <b>סופר לייק</b> (★ או החלקה למעלה) = יודע בטוח, והמילה לא תחזור.",
  };
  const tip = !state.tips?.[tipKey] ? `<div class="coach">${TIPS[tipKey]}</div>` : "";
  h(`<div class="study">
      <div class="topline"><div class="progress"><div style="width:${total ? doneN / total * 100 : 0}%"></div></div>
        <span class="count">${doneN}/${total}</span>${combo}</div>
      ${tip}<div class="stack">
        <div class="swipe-card ghost-card"></div>
        <div class="swipe-card ${intro ? "intro" : ""}" id="sc">
          <div class="stamp like">${yes}</div><div class="stamp nope">${no}</div>
          <div class="tag">${KIND_TAG[current.kind] || ""}</div>
          <div class="face">${cardBody()}</div>
        </div>
      </div>
      <div class="hint">${hint}</div>
      <div class="roundbtns">${buttons}</div>
    </div>`);
  wire();
  const sc = $("#sc");
  if (!intro && !revealed && cardKind(current.id) === "r") speakAuto(current.word.lemma);
  if (intro) speakAuto(current.word.lemma);
  if (current.forced) { $("#go-on").onclick = () => fly(sc, current.forced); return; }
  $("#undo").onclick = undo;
  $("#easy").onclick = () => fly(sc, "up");
  if (!canSwipe) {
    const flip = () => { state.tips = { ...state.tips, flip: true }; revealed = true; sc.classList.add("flipping"); setTimeout(showCard, 160); };
    $("#flip").onclick = flip;
    const hintBtn = $("#hint"), chooseBtn = $("#choose");
    if (hintBtn) hintBtn.onclick = () => { current.hint = true; showCard(); };
    if (chooseBtn) chooseBtn.onclick = () => { current.choices = core.clozeChoices(deck, current.word, clozeOf(current.word, current.id)); showCard(); };
    $app.querySelectorAll("[data-choice]").forEach((b) => b.onclick = () => {
      current.picked = Number(b.dataset.choice);
      const ok = current.choices[current.picked].ok;
      sound(ok ? "good" : "again"); navigator.vibrate?.(ok ? 12 : [20, 40, 20]);
      showCard();
      // right: counts as "remembered" by itself; wrong: show the answer, then it counts as "again"
      if (ok) setTimeout(() => fly($("#sc"), "right"), 750);
      else setTimeout(() => { revealed = true; current.forced = "left"; showCard(); }, 900);
    });
    sc.addEventListener("click", (e) => { if (!e.target.closest("button,details,summary")) flip(); });
    return;
  }
  $("#yes").onclick = () => fly(sc, "right");
  $("#no").onclick = () => fly(sc, "left");
  dragToSwipe(sc);
}

function speakAuto(text) { if (state.settings.autoSpeak !== false) speak(text); }

function dragToSwipe(el) {
  let x0 = null, y0 = 0, dx = 0, dy = 0, id = null;
  const like = el.querySelector(".stamp.like"), nope = el.querySelector(".stamp.nope");
  el.addEventListener("pointerdown", (e) => {
    if (e.target.closest("summary,input,table")) return;
    x0 = e.clientX; y0 = e.clientY; dx = 0; dy = 0; id = e.pointerId;
    el.style.transition = "none";
  });
  el.addEventListener("pointermove", (e) => {
    if (x0 === null || e.pointerId !== id) return;
    dx = e.clientX - x0;
    dy = e.clientY - y0;
    if (Math.abs(dx) < 8 && Math.abs(dy) > 8) return;   // let vertical scroll be
    el.style.transform = `translateX(${dx}px) rotate(${dx / 18}deg)`;
    like.style.opacity = Math.max(0, Math.min(1, dx / 90));
    nope.style.opacity = Math.max(0, Math.min(1, -dx / 90));
  });
  const end = () => {
    if (x0 === null) return;
    x0 = null;
    if (dx > 90) return fly(el, "right");
    if (dx < -90) return fly(el, "left");
    if (dy < -110 && Math.abs(dx) < 60) return fly(el, "up");
    el.style.transition = "transform .25s cubic-bezier(.2,.8,.3,1.2)";
    el.style.transform = "";
    like.style.opacity = nope.style.opacity = 0;
  };
  el.addEventListener("pointerup", end);
  el.addEventListener("pointercancel", end);
}

function fly(el, dir) {
  if (el.dataset.gone) return;
  el.dataset.gone = "1";
  const w = window.innerWidth;
  const to = dir === "right" ? `translateX(${w}px) rotate(25deg)` : dir === "left" ? `translateX(${-w}px) rotate(-25deg)` : `translateY(-120vh) scale(.9)`;
  el.querySelector(dir === "left" ? ".stamp.nope" : ".stamp.like").style.opacity = 1;
  el.style.transition = "transform .3s ease-in";
  el.style.transform = to;
  navigator.vibrate?.(12);
  setTimeout(() => answer(dir), 220);
}

function getCard(id) {
  return state.cards[id] ? core.reviveCard(state.cards[id]) : core.newCard(new Date());
}

function remember() {
  lastUndo = { snap: core.snapshot(state, current.id), item: current, session: { ...session },
               game: JSON.stringify({ xp: state.xp, daily: state.daily, known: state.known, firstExposures: state.firstExposures,
                 cards: Object.fromEntries(Object.entries(state.cards).filter(([k]) => k.startsWith(`${current.word.lemma}|`))) }) };
}

function answer(dir) {
  const { id, word, kind } = current;
  state.tips = { ...state.tips, [kind === "new" ? "intro" : "rate"]: true };
  remember();
  session.done++;
  if (kind === "new") {
    if (dir === "left" || dir === "up") {               // already known: skip it for good
      state.known[word.lemma] = true;
      core.recordFirstExposure(state, word.lemma, "known");
    } else {
      core.introduceWord(state, word.lemma);
      session.fresh++;
    }
  } else {
    if (dir === "up") {                 // super like: sure I know it, never ask again
      core.superKnow(state, word.lemma);
      core.recordFirstExposure(state, word.lemma, "known");
      toast(`⭐ ${word.lemma} – יודע בטוח, לא נשאל שוב`);
    }
    const rating = dir === "left" ? Rating.Again : dir === "up" ? Rating.Easy : Rating.Good;
    if (dir !== "up") state.cards[id] = f.next(getCard(id), new Date(), rating).card;
    state.reviews++;
    if (kind === "check" && dir !== "up") core.recordFirstExposure(state, word.lemma, { [Rating.Again]: "again", [Rating.Good]: "good", [Rating.Easy]: "easy" }[rating]);
    if (rating === Rating.Again) { session.again++; session.combo = 0; }
    else { session.combo++; session.best = Math.max(session.best, session.combo); }
  }
  if (!(kind === "new" && dir !== "right")) { core.recordStudy(state); if (game.earnFreeze(state)) setTimeout(() => toast("❄️ הרווחת הקפאת רצף! יום שתפספס לא ישבור את הרצף", "big"), 1200); }
  const rated = kind === "new" ? (dir !== "right" ? "known" : "learn") : dir === "left" ? "again" : dir === "up" ? "easy" : "good";
  const res = game.award(state, { kind: kind === "new" ? "new" : "review", rating: rated, combo: session.combo });
  if (kind !== "new") sound(rated);
  save();
  celebrate(res);
  if (session.done % 10 === 0) toast(`${session.done} כרטיסים! 💪`);
  else if ([5, 10, 20].includes(session.combo) && dir !== "left") toast(`🔥 ${session.combo} ברצף!`);
  study();
}

function undo() {
  if (!lastUndo) return;
  core.restore(state, lastUndo.snap);
  const g = JSON.parse(lastUndo.game);
  Object.assign(state.cards, g.cards); delete g.cards;
  Object.assign(state, g);
  current = lastUndo.item;
  for (const k of ["hint", "choices", "picked", "forced"]) delete current[k];
  session = lastUndo.session;
  lastUndo = null;
  revealed = current.kind !== "new";
  save();
  showCard();
}

function toast(text, cls = "") {
  const t = document.createElement("div");
  t.className = `toast ${cls}`; t.textContent = text;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), cls ? 2600 : 1600);
}

// Short synthesized sounds (no files). Off in settings with "צלילים".
let actx = null;
function sound(kind) {
  if (state.settings.sounds === false) return;
  try {
    actx ??= new (window.AudioContext || window.webkitAudioContext)();
    const notes = { good: [660, 880], easy: [660, 880, 1100], again: [240], goal: [523, 659, 784, 1047], chest: [784, 988, 1175, 1568], badge: [880, 1175, 1568] }[kind];
    notes.forEach((f, i) => {
      const o = actx.createOscillator(), g = actx.createGain(), t = actx.currentTime + i * 0.09;
      o.type = kind === "again" ? "triangle" : "sine"; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.18, t + 0.015); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
      o.connect(g).connect(actx.destination); o.start(t); o.stop(t + 0.25);
    });
  } catch {}
}

function xpPop(n) {
  const el = document.createElement("div");
  el.className = "xp-pop"; el.textContent = `+${n} XP`;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 900);
}

// After an answer: XP, the daily goal, quests and badges.
function celebrate(res) {
  if (!res) return;
  xpPop(res.xp);
  if (res.goalReached) { sound("goal"); toast("🎯 השלמת את היעד היומי!", "big"); confetti(); }
  for (const q of res.quests) setTimeout(() => toast(`✅ משימה הושלמה: ${q.text} – יש תיבה בדף הבית 🎁`, "big"), 900);
  checkBadges();
}
function checkBadges() {
  const p = core.progress(state, deck, placementData);
  const fresh = game.newBadges(state, { words: state.introduced.length + Object.keys(state.known).length, cefr: p.cefr });
  fresh.forEach((b, i) => setTimeout(() => { sound("badge"); toast(`🏅 תג חדש: ${b.icon} ${b.text}`, "big"); }, 1400 + i * 1800));
  if (fresh.length) save();
}

// wordPage → "learn now"
function learnNow(word) {
  newSession();
  current = { kind: "new", id: `${word.lemma}|r`, word };
  showCard();
}

function gateScreen(g) {
  const info = core.gateInfo(state, g);
  const q = core.gateQuiz(state, g);
  const summary = g.kind === "summary";
  const best = info.best != null ? `<p class="muted">הניסיון הקודם: ${Math.round(info.best * 100)}%</p>` : "";
  h(`<div class="card center gate-card"><div class="emoji-big">${summary ? "🏆" : "🔒"}</div>
      <div class="kind">${summary ? "מבחן מסכם" : "מבחן סף"}</div>
      <h1>${esc(g.title)}</h1>
      <p>${summary ? `סיימת ${g.stages.length} שלבים! מבחן גדול על כל המילים שלהם` : `למדת את כל ${info.learned} המילים של השלב`}.
        כדי לפתוח את <b>שלב ${g.afterStage + 1}</b> צריך <b>${Math.round(core.GATE_PASS * 100)}%</b> ב-${q.n} שאלות.</p>${best}
    </div>
    <div class="actions"><button class="btn primary go" id="takegate">${summary ? "🏆" : "🔓"} למבחן</button>
      <button class="btn ghost" id="dash">אחר כך</button></div>`);
  $("#takegate").onclick = () => startQuiz(q);
  $("#dash").onclick = dashboard;
}

function showAdvice(a) {
  const text = a.type === "jump"
    ? `<h2>נראה שהמילים האלה קלות לך 😎</h2><p>רוב המילים החדשות האחרונות כבר היו מוכרות. לקפוץ קדימה מדרגה ${a.from} לדרגה ~${a.to}?</p>`
    : `<h2>בוא נוריד קצב</h2><p>הרבה מילים חדשות היו קשות לאחרונה. להוריד ל-${a.to} מילים חדשות ביום?</p>`;
  h(`<div class="card">${text}</div><div class="actions">
      <button class="btn primary" id="yes">כן</button><button class="btn ghost" id="no">לא, להמשיך כרגיל</button></div>`);
  $("#yes").onclick = () => { core.applyAdvice(state, a); save(); study(); };
  $("#no").onclick = () => { state.advice = { lastAt: state.firstExposures.length }; save(); study(); };
}

function sessionSummary() {
  if (!session || !session.done) return "";
  const min = Math.max(1, Math.round((Date.now() - session.start) / 60000));
  const tests = session.done - session.fresh;
  const acc = tests ? Math.round((1 - session.again / tests) * 100) : 100;
  const xp = Math.max(0, game.xpToday(state) - (session.xp0 || 0));
  return `<div class="xp-earned">+${xp} <small>XP</small></div>
    <div class="tiles four">${[[session.done, "כרטיסים"], [session.fresh, "מילים חדשות"], [`${acc}%`, "זכרת"], [session.best, "רצף שיא"]]
    .map(([n, l]) => `<div class="tile"><b>${n}</b><span>${l}</span></div>`).join("")}</div>
    <p class="muted">${min} דקות</p>`;
}

function confetti() {
  const box = document.createElement("div");
  box.className = "confetti";
  box.innerHTML = Array.from({ length: 24 }, (_, i) =>
    `<i style="left:${(i * 37) % 100}%;animation-delay:${(i % 6) * 0.12}s">${["🎉", "⭐", "🔥", "💪", "🇪🇸"][i % 5]}</i>`).join("");
  document.body.appendChild(box);
  setTimeout(() => box.remove(), 2600);
}

function doneForToday() {
  const st = core.streak(state);
  h(`<div class="card center done"><div class="emoji-big">${st > 1 ? "🔥" : "🎉"}</div>
      <h1>סיימת להיום!</h1>
      ${st ? `<p class="streak-line"><b>${st}</b> ${st === 1 ? "יום" : "ימים"} ברצף. נתראה מחר כדי לא לשבור אותו.</p>` : ""}
      ${sessionSummary()}</div>
    <div class="actions"><button class="btn primary" id="more">עוד 5 מילים חדשות</button><button class="btn" id="dash">לדף הבית</button></div>`);
  if (session?.done) confetti();
  session = null;
  $("#dash").onclick = dashboard;
  $("#more").onclick = () => { state.newLog.count -= 5; save(); study(); };
}

function endOfContent(covered) {
  h(`<div class="card center"><h1>עברת על כל התוכן</h1>
      <p>כרגע יש מילים עד דרגה ${covered}. חזרות ימשיכו להופיע בזמן, ומילים חדשות יתווספו בעדכון הבא.</p></div>`);
}

// ---------------------------------------------------------------- settings
function settings() {
  const s = state.settings;
  h(`${accountCard()}
    <div class="card" style="text-align:start">
      <h2>הגדרות</h2>
      <div class="row"><label for="npd">מילים חדשות ביום</label><input id="npd" type="number" min="1" max="100" value="${s.newPerDay}"></div>
      <div class="row"><label for="ret">כמה חזרות</label><select id="ret">
        ${[[0.8, "מעט (זוכר פחות)"], [0.85, "פחות"], [0.9, "רגיל"], [0.95, "הרבה (זוכר יותר)"]].map(([r, l]) => `<option value="${r}" ${r === s.retention ? "selected" : ""}>${l}</option>`).join("")}</select></div>
      <div class="row"><label for="en">להציג גם אנגלית</label><input id="en" type="checkbox" ${s.showEnglish !== false ? "checked" : ""}></div>
      <div class="row"><label for="goal">יעד יומי</label><select id="goal">
        ${game.GOALS.map(([n, l]) => `<option value="${n}" ${n === game.goal(state) ? "selected" : ""}>${l} · ${n} XP</option>`).join("")}</select></div>
      <div class="row"><label for="snd">צלילים</label><input id="snd" type="checkbox" ${s.sounds !== false ? "checked" : ""}></div>
      <div class="row"><label for="say">השמעה אוטומטית</label><input id="say" type="checkbox" ${s.autoSpeak !== false ? "checked" : ""}></div>
      <div class="row"><span>רמה נוכחית</span><b>${state.level ?? "-"}</b></div>
      <div class="row"><span>מילים שסימנת "כבר יודע"</span><b>${Object.keys(state.known).length}</b></div>
      <div class="row"><span>חזרות שבוצעו</span><b>${state.reviews}</b></div>
    </div>
    <div class="actions">
      <button class="btn" id="retake">לעשות מבחן רמה מחדש</button>
      <button class="btn" id="export">גיבוי התקדמות (קובץ)</button>
      <button class="btn" id="copy-backup">העתקת גיבוי (טקסט)</button>
      <label class="btn">שחזור מגיבוי<input id="import" type="file" accept="application/json" hidden></label>
      <details class="paste-restore"><summary class="btn ghost">שחזור מטקסט שהועתק</summary>
        <textarea id="paste-backup" rows="4" dir="ltr" placeholder="הדבק כאן את טקסט הגיבוי"></textarea>
        <button class="btn" id="paste-restore">שחזר</button>
      </details>
      <p class="muted center" id="backup-msg" role="status"></p>
      <button class="btn ghost" id="back">חזרה</button>
    </div>
    <p class="muted center" style="font-size:12px">גרסה ${APP_VERSION} · ${sync.user() ? "ההתקדמות מגובה בענן." : "ההתקדמות נשמרת רק במכשיר הזה (התחבר למעלה כדי לגבות)."} נתונים: FrequencyWords (OpenSubtitles), Tatoeba (CC-BY 2.0 FR), Wiktionary (CC-BY-SA). תזמון: ts-fsrs.</p>`);
  $("#npd").onchange = (e) => { s.newPerDay = Math.max(1, Number(e.target.value) || 10); save(); };
  $("#ret").onchange = (e) => { s.retention = Number(e.target.value); f = core.scheduler(s.retention); save(); };
  $("#en").onchange = (e) => { s.showEnglish = e.target.checked; save(); };
  $("#say").onchange = (e) => { s.autoSpeak = e.target.checked; save(); };
  $("#goal").onchange = (e) => { s.dailyXp = Number(e.target.value); save(); };
  $("#snd").onchange = (e) => { s.sounds = e.target.checked; save(); if (s.sounds) sound("good"); };
  $("#retake").onclick = startPlacement;
  $("#export").onclick = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(state)], { type: "application/json" }));
    a.download = `palabras-backup-${core.today()}.json`; a.click();
    state.lastBackup = new Date().toISOString(); save();
  };
  const msg = (t) => { $("#backup-msg").textContent = t; };
  const restore = (text) => {
    const data = JSON.parse(text);
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("bad backup");
    state = { ...core.emptyState(), ...data }; save(); study();
  };
  $("#copy-backup").onclick = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(state));
      state.lastBackup = new Date().toISOString(); save();
      msg("הגיבוי הועתק. הדבק אותו בפתקים כדי לשמור.");
    } catch { msg("ההעתקה נכשלה בדפדפן הזה."); }
  };
  $("#import").onchange = async (e) => {
    const file = e.target.files[0]; if (!file) return;
    try { restore(await file.text()); } catch { msg("הקובץ לא תקין"); }
  };
  $("#paste-restore").onclick = () => {
    try { restore($("#paste-backup").value.trim()); } catch { msg("הטקסט לא תקין – צריך להדביק את כל הגיבוי."); }
  };
  $("#back").onclick = home;
  bindAccount();
}

// ---------------------------------------------------------------- account
function accountCard() {
  const u = sync.user();
  if (u) {
    const t = lastSync();
    const when = t ? new Date(t).toLocaleString("he-IL", { dateStyle: "short", timeStyle: "short" }) : "עוד לא";
    return `<div class="card account" style="text-align:start">
      <h2>חשבון וגיבוי</h2>
      <p>מחובר בתור <b dir="ltr">${esc(u.email)}</b>. ההתקדמות נשמרת בענן אוטומטית.</p>
      <div class="row"><span>סנכרון אחרון</span><b>${esc(when)}</b></div>
      ${syncError ? `<p class="muted" role="alert">${esc(syncError.he || syncError.message)}</p>` : ""}
      <div class="actions"><button class="btn" id="syncnow">לסנכרן עכשיו</button>
        <button class="btn ghost" id="logout">התנתקות</button></div>
      <p class="muted" id="acct-msg" role="status"></p>
    </div>`;
  }
  return `<div class="card account" style="text-align:start">
    <h2>חשבון וגיבוי</h2>
    <p>התחבר כדי שההתקדמות תישמר בענן ותחזור בכל טלפון. ההתקדמות שכבר יש כאן תעלה לחשבון.</p>
    <form id="authform" class="authform">
      <label for="auth-email">מייל</label>
      <input id="auth-email" type="email" autocomplete="username" inputmode="email" dir="ltr" required>
      <label for="auth-pass">סיסמה</label>
      <input id="auth-pass" type="password" autocomplete="current-password" dir="ltr" minlength="6" required>
      <div class="actions"><button class="btn" id="login" type="submit">התחברות</button>
        <button class="btn ghost" id="signup" type="button">הרשמה – משתמש חדש</button></div>
    </form>
    <p class="muted" id="acct-msg" role="status"></p>
    <p class="muted" style="font-size:13px">שומרים רק את המייל ואת התקדמות הלימוד. שכחת סיסמה? אפשר לשחזר מגיבוי ידני, או לפנות למנהל האפליקציה.</p>
  </div>`;
}

function bindAccount() {
  const msg = (t) => { const m = $("#acct-msg"); if (m) m.textContent = t; };
  const form = $("#authform");
  if (form) {
    const go = async (mode) => {
      const email = $("#auth-email").value.trim(), pass = $("#auth-pass").value;
      if (!email || !pass) return msg("צריך מייל וסיסמה.");
      if (mode === "signup" && pass.length < 8) return msg("בחר סיסמה של 8 תווים לפחות.");
      msg(mode === "signup" ? "יוצר חשבון…" : "מתחבר…");
      form.querySelectorAll("button").forEach((b) => (b.disabled = true));
      try {
        await (mode === "signup" ? sync.signUp(email, pass) : sync.signIn(email, pass));
        await syncNow();
        f = core.scheduler(state.settings.retention);
        settings();
        $("#acct-msg").textContent = syncError ? syncError.he : "מחובר! ההתקדמות מגובה בענן.";
      } catch (e) {
        msg(e.he || e.message);
        form.querySelectorAll("button").forEach((b) => (b.disabled = false));
      }
    };
    form.addEventListener("submit", (e) => { e.preventDefault(); go("login"); });
    $("#signup").onclick = () => { $("#auth-pass").autocomplete = "new-password"; go("signup"); };
    return;
  }
  $("#syncnow").onclick = async () => { msg("מסנכרן…"); await syncNow(); settings(); $("#acct-msg").textContent = syncError ? syncError.he : "מסונכרן ✓"; };
  let armed = false;
  $("#logout").onclick = async () => {
    if (!armed) { armed = true; $("#logout").textContent = "בטוח? לחץ שוב"; msg("ההתקדמות תישמר בענן ותימחק מהטלפון הזה עד ההתחברות הבאה."); return; }
    msg("שומר ומתנתק…");
    await syncNow();
    if (syncError) { armed = false; $("#logout").textContent = "התנתקות"; return msg(`${syncError.he} – לא התנתקתי כדי לא לאבד התקדמות.`); }
    await sync.signOut();
    state = core.emptyState(); writeLocal();
    try { localStorage.removeItem(LAST_SYNC); } catch {}
    f = core.scheduler(state.settings.retention);
    home();
  };
}

function home() { state.level ? dashboard() : startPlacement(); }

// ---------------------------------------------------------------- storage safety
const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent);
const installed = () => navigator.standalone === true || matchMedia("(display-mode: standalone)").matches;

function storageBanner() {
  const hidden = state.bannerHiddenAt && Date.now() - state.bannerHiddenAt < 3 * 864e5;
  const parts = [];
  if (isIOS && !installed() && !hidden) parts.push(`📲 שתף ← <b>"הוסף למסך הבית"</b>, כדי שספארי לא ימחק את ההתקדמות.`);
  if (!sync.user() && core.backupDue(state)) parts.push(`💾 ${state.lastBackup ? "עבר שבוע מהגיבוי האחרון." : "ההתקדמות שמורה רק בטלפון הזה."} <button class="link" id="backupnow">להתחבר לגיבוי אוטומטי</button>`);
  if (!parts.length) return "";
  return `<div class="banner slim"><button class="x" id="closebanner" aria-label="סגור">✕</button>${parts.join("<br>")}</div>`;
}

// ---------------------------------------------------------------- dashboard
function dashboard() {
  renderStats();
  const p = core.progress(state, deck, placementData);
  const plan = core.todayPlan(state);
  const xp = game.xpToday(state), goal = game.goal(state);
  const pct = Math.min(100, Math.round(xp / goal * 100));
  const st = core.streak(state);
  const focus = core.lessonFocus(state, deck);
  const cur = focus.current, cs = focus.currentStatus;
  const studiedToday = (state.days?.[core.today()] || 0) > 0;
  const headline = xp >= goal ? "השלמת את היעד היומי 🎉" : studiedToday ? `עוד ${goal - xp} XP ליעד` : st ? `${st} ${st === 1 ? "יום" : "ימים"} ברצף. לא לשבור!` : "מוכן לסיבוב?";
  const rev = plan.due + plan.checks;
  const what = [rev && (rev === 1 ? "חזרה אחת" : `${rev} חזרות`), plan.fresh && (plan.fresh === 1 ? "מילה חדשה אחת" : `${plan.fresh} מילים חדשות`)].filter(Boolean).join(" + ");
  const gate = core.currentGate(state, deck);
  const gi = gate && core.gateInfo(state, gate);
  const gateBanner = gate && gi.ready ? `<div class="banner gate-banner">${gate.kind === "summary" ? "🏆" : "🔒"} <b>${esc(gate.title)}</b> מחכה לך. צריך 80% כדי לפתוח את שלב ${gate.afterStage + 1}.
      <div class="actions"><button class="btn primary" id="gatenow">למבחן</button></div></div>`
    : gate ? `<p class="muted small center">🔒 עוד ${gi.total - gi.learned} מילים עד ${esc(gate.title)}</p>` : "";
  h(`<div class="hero">
      <div class="ring ${xp >= goal ? "full" : ""}" style="--p:${pct}"><div><b>${xp}</b><span dir="ltr">/ ${goal} XP</span></div></div>
      <div class="hero-text"><h1>${headline}</h1>
        ${cur ? `<p class="muted">שיעור: <b>${esc(cur.title)}</b> · ${cs.introduced}/${cs.total} מילים</p>` : ""}
        <div class="streak ${st ? "lit" : ""}">🔥 ${st} ${st === 1 ? "יום" : "ימים"} ברצף${state.freezes ? ` · ❄️ ${state.freezes}` : ""}</div></div>
    </div>
    <button class="btn primary go" id="study">${plan.left ? `▶ להתחיל<small>${what}</small>` : "▶ עוד סיבוב<small>מילים נוספות</small>"}</button>
    ${gateBanner}${storageBanner()}
    ${questsCard()}
    ${weekStrip()}
    <div class="card stand">
      <div class="kind">איפה אתה עומד</div>
      <div class="big">${p.vocabulary.toLocaleString("he")} <small>מילים · ${p.cefr}</small></div>
      <div class="progress"><div style="width:${p.coverage}%"></div></div>
      <p class="muted small">מכסות כ-<b>${p.coverage.toFixed(0)}%</b> מהמילים בשיחה יומיומית</p>
      <div class="tiles">${[[p.learned, "נלמדו"], [p.learning, "בתהליך"], [p.known + p.assumed, "ידועות מראש"]]
        .map(([n, l]) => `<div class="tile"><b>${n}</b><span>${l}</span></div>`).join("")}</div>
    </div>
    <div class="actions two">
      <button class="btn" id="quizzes">📚 שיעורים ומבחנים</button>
      <button class="btn" id="dict">🔍 מילון</button>
    </div>
    <button class="btn songs-btn" id="songs">🎵 ללמוד שיר</button>
    <button class="btn ghost badges-btn" id="badges">🏅 התגים שלי · ${Object.keys(state.badges || {}).length}/${game.BADGES.length}</button>`);
  $app.querySelectorAll("[data-claim]").forEach((b) => b.onclick = () => openChest(b.dataset.claim));
  $("#badges").onclick = badgesPage;
  $("#study").onclick = () => { newSession(); plan.left ? study() : (state.newLog.count -= 5, save(), study()); };
  $("#dict").onclick = () => dictionary();
  $("#backupnow")?.addEventListener("click", settings);
  $("#closebanner")?.addEventListener("click", () => { state.bannerHiddenAt = Date.now(); save(); dashboard(); });
  $("#gatenow")?.addEventListener("click", () => startQuiz(core.gateQuiz(state, gate)));
  $("#quizzes").onclick = unitList;
  $("#songs").onclick = songs.list;
}

function questsCard() {
  const qs = game.quests(state);
  return `<div class="card quests"><div class="kind">משימות היום</div>
    ${qs.map((q) => `<div class="quest ${q.done ? "done" : ""}">
      <span class="qi">${q.icon}</span>
      <div class="qb"><div class="qt">${esc(q.text)}</div>
        <div class="progress"><div style="width:${q.value / q.target * 100}%"></div></div>
        <small class="muted">${q.value}/${q.target}</small></div>
      ${q.claimed ? `<span class="chest open" aria-label="נפתחה">✓ +${state.claims[core.today()][q.id]}</span>`
        : q.done ? `<button class="chest ready" data-claim="${q.id}" aria-label="לפתוח את התיבה">🎁</button>`
        : `<span class="chest locked" aria-hidden="true">🎁</span>`}
    </div>`).join("")}</div>`;
}

function openChest(id) {
  const prize = game.claim(state, id);
  if (!prize) return;
  save(); sound("chest"); confetti();
  const el = document.createElement("div");
  el.className = "chest-pop"; el.innerHTML = `<div>🎁</div><b>+${prize} XP</b><small>${prize >= 25 ? "בונוס ענק!" : prize >= 20 ? "יפה!" : "בונוס"}</small>`;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 1800);
  checkBadges();
  dashboard();
}

const DOW = ["א", "ב", "ג", "ד", "ה", "ו", "ש"];
function weekStrip() {
  const w = game.week(state);
  return `<div class="card week"><div class="kind">השבוע שלך</div><div class="days">
    ${w.map((d) => `<div class="day ${d.studied ? "on" : d.frozen ? "ice" : ""} ${d.isToday ? "today" : ""}">
      <span class="dot">${d.studied ? "🔥" : d.frozen ? "❄️" : ""}</span><small>${DOW[d.dow]}</small>${d.xp ? `<em>${d.xp}</em>` : ""}</div>`).join("")}
  </div><p class="muted small center">סה"כ ${game.xpTotal(state).toLocaleString("he")} XP · כל 7 ימים ברצף מקבלים הקפאה ❄️</p></div>`;
}

function badgesPage() {
  const have = state.badges || {};
  const groups = [["words", "מילים"], ["streak", "רצף"], ["xp", "XP"], ["cefr", "רמה"]];
  h(`<div class="card" style="text-align:start"><h2>🏅 התגים שלי</h2>
    ${groups.map(([k, title]) => `<div class="kind">${title}</div><div class="badges">
      ${game.BADGES.filter((b) => b.kind === k).map((b) => `<div class="badge ${have[b.id] ? "got" : ""}">
        <span>${have[b.id] ? b.icon : "🔒"}</span><small>${esc(b.text)}</small></div>`).join("")}</div>`).join("")}
    </div><div class="actions"><button class="btn ghost" id="back">חזרה</button></div>`);
  $("#back").onclick = dashboard;
}

function unitList() {
  const sts = core.stages(deck);
  const gs = core.gates(deck);
  const cur = core.currentGate(state, deck);
  const lessonRow = (u) => { const st = core.unitStatus(u, state);
    return `<div class="row lesson"><div><b>${esc(u.title)}</b>
      <div class="progress" style="margin-top:6px;width:140px"><div style="width:${st.introduced / st.total * 100}%"></div></div>
      <small class="muted">${st.introduced}/${st.total}${st.best != null ? ` · שיא ${Math.round(st.best * 100)}%` : ""}</small></div>
      <button class="btn small-btn" data-u="${u.id}">תרגול</button></div>`; };
  const gateRow = (g) => {
    const info = core.gateInfo(state, g);
    const isCur = cur && cur.id === g.id;
    const icon = info.passed ? "✅" : isCur ? (g.kind === "summary" ? "🏆" : "🔒") : "🔒";
    const sub = info.passed ? (info.best != null ? `עברת · ${Math.round(info.best * 100)}%` : "עברת")
      : isCur ? (info.ready ? "מוכן! צריך 80% כדי להמשיך" : `עוד ${info.total - info.learned} מילים עד המבחן`) : "נעול";
    const btn = isCur ? `<button class="btn ${info.ready ? "primary" : ""} small-btn" data-g="${g.id}">${info.ready ? "למבחן" : "לדלג במבחן"}</button>` : "";
    return `<div class="row gate ${g.kind} ${info.passed ? "passed" : isCur ? "current" : "locked"}">
      <div><b>${icon} ${esc(g.title)}</b><small class="muted">${sub}</small></div>${btn}</div>`;
  };
  const curStage = cur ? cur.afterStage : Infinity;
  const fin = core.finalQuiz(state, deck);
  h(`<div class="card" style="text-align:start"><h2>המסלול שלך</h2>
      <p class="muted small">כל שלב נגמר במבחן סף (80%), וכל ${core.SUMMARY_EVERY} שלבים במבחן מסכם. אפשר גם לדלג על שלב אם עוברים מבחן דילוג ב-90%.</p>
      ${fin.words.length >= 20 ? `<button class="btn" id="final">🏁 מבחן מסכם כללי · ${fin.n} שאלות על כל מה שלמדת</button>` : ""}
      ${sts.map((st) => {
        const locked = st.stage > curStage;
        const stageGates = gs.filter((g) => g.afterStage === st.stage);
        const passed = stageGates.every((g) => core.gateInfo(state, g).passed);
        return `<details class="stage ${locked ? "locked" : ""}" ${st.stage === curStage ? "open" : ""}>
          <summary><b>${locked ? "🔒" : passed ? "✅" : "📍"} ${st.title}</b> <span class="muted">· ${st.words.length} מילים</span></summary>
          ${locked ? `<p class="muted small">נפתח אחרי מבחן הסף של שלב ${st.stage - 1}.</p>` : st.lessons.map(lessonRow).join("")}
          ${stageGates.map(gateRow).join("")}
        </details>`; }).join("")}
    </div><div class="actions"><button class="btn ghost" id="back">חזרה</button></div>`);
  const lessons = sts.flatMap((x) => x.lessons);
  $app.querySelectorAll("[data-u]").forEach((b) => b.onclick = () => startQuiz(lessons.find((u) => u.id === b.dataset.u)));
  $app.querySelectorAll("[data-g]").forEach((b) => b.onclick = () => startQuiz(core.gateQuiz(state, gs.find((g) => g.id === b.dataset.g))));
  $("#final")?.addEventListener("click", () => startQuiz(fin));
  $("#back").onclick = dashboard;
}

// ---------------------------------------------------------------- quiz
let quiz;

function startQuiz(unit) {
  quiz = { unit, qs: core.buildQuiz(unit, deck), i: 0, results: [] };
  quizQuestion();
}

const KIND_LABEL = { es2he: "מה התרגום?", he2es: "איך אומרים בספרדית?", cloze: "השלם את המשפט", type: "הקלד בספרדית" };

function quizQuestion() {
  const q = quiz.qs[quiz.i];
  const prompt = q.kind === "cloze"
    ? `<div class="es-sentence">${esc(q.prompt)}</div>`
    : q.kind === "es2he" ? `<div class="es">${esc(q.prompt)}</div>` : `<div class="he">${esc(q.prompt)}</div>`;
  const answers = q.options
    ? `<div class="actions">${q.options.map((o, k) => `<button class="btn opt" data-k="${k}" ${q.kind === "es2he" ? "" : 'dir="ltr"'}>${esc(o)}</button>`).join("")}</div>`
    : `<form class="actions" id="typed"><input id="ans" class="type-in" dir="ltr" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="כתוב כאן…">
       <div class="accents" dir="ltr">${"áéíóúñü¿¡".split("").map((c) => `<button type="button" class="key" data-c="${c}">${c}</button>`).join("")}</div>
       <button class="btn primary">בדיקה</button></form>`;
  h(`<div class="progress"><div style="width:${quiz.i / quiz.qs.length * 100}%"></div></div>
    <div class="card"><div class="kind">${esc(quiz.unit.title)} · שאלה ${quiz.i + 1}/${quiz.qs.length} · ${KIND_LABEL[q.kind]}</div>${prompt}</div>${answers}`);
  $app.querySelectorAll(".opt").forEach((b) => b.onclick = () => quizAnswer(q.options[b.dataset.k], b));
  const f = $("#typed");
  if (f) {
    const inp = $("#ans");
    inp.focus();
    f.onsubmit = (e) => { e.preventDefault(); quizAnswer(inp.value); };
    // pointerdown + preventDefault keeps the iPhone keyboard open
    $app.querySelectorAll(".key").forEach((k) => k.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      const a = inp.selectionStart ?? inp.value.length, b = inp.selectionEnd ?? a;
      inp.value = inp.value.slice(0, a) + k.dataset.c + inp.value.slice(b);
      inp.setSelectionRange(a + 1, a + 1);
    }));
  }
}

function quizAnswer(given, btn) {
  const q = quiz.qs[quiz.i];
  const verdict = core.check(q, given);
  const ok = verdict !== "wrong";
  quiz.results.push({ lemma: q.lemma, ok, given });
  quiz.combo = ok ? (quiz.combo || 0) + 1 : 0;
  const res = game.award(state, { kind: "quiz", rating: ok ? "ok" : "miss", combo: quiz.combo });
  sound(ok ? "good" : "again"); save(); celebrate(res);
  $app.querySelectorAll(".opt").forEach((b) => {
    b.disabled = true;
    if (q.options[b.dataset.k] === q.answer) b.classList.add("right");
  });
  if (btn && !ok) btn.classList.add("wrong");
  const msg = verdict === "exact" ? "נכון! ✓" : verdict === "accent" ? `נכון, רק שים לב לניקוד: <b dir="ltr">${esc(q.answer)}</b>`
    : verdict === "synonym" ? `נכון גם! ✓ כאן חיפשנו את <b dir="ltr">${esc(q.answer)}</b>`
    : `התשובה: <b dir="ltr">${esc(q.answer)}</b>`;
  const tr = q.kind === "cloze" && q.hint ? `<div class="tr">${esc(q.hint)}</div>` : "";
  $app.insertAdjacentHTML("beforeend", `<div class="banner ${ok ? "ok" : "bad"}">${msg}${tr}</div>
    <div class="actions"><button class="btn primary" id="nextq">${quiz.i + 1 < quiz.qs.length ? "הבא" : "לתוצאות"}</button></div>`);
  $("#typed")?.querySelectorAll("input,button").forEach((x) => x.disabled = true);
  $("#nextq").onclick = () => { quiz.i++; quiz.i < quiz.qs.length ? quizQuestion() : quizEnd(); };
}

function quizEnd() {
  const u = quiz.unit;
  const r = core.finishQuiz(state, u, quiz.results);
  const pct = Math.round(r.score * 100);
  const isGate = !!u.gateId && !u.skip;
  const passed = isGate && r.score >= core.GATE_PASS;
  save();
  const missed = [...new Set(r.missed)].map((l) => deck.words.find((w) => w.lemma === l))
    .map((w) => `<div class="row"><b dir="ltr">${esc(w.lemma)}</b><span>${esc(w.he)}</span></div>`).join("");
  const verdict = isGate
    ? (passed ? `<h1>עברת! 🔓</h1><p><b>שלב ${u.stage + 1}</b> נפתח. מילים חדשות מחכות לך.</p>`
              : `<h1>עוד לא 💪</h1><p>צריך ${Math.round(core.GATE_PASS * 100)}% כדי לעבור. המילים שטעית בהן קפצו לחזרה. תחזור עליהן ותנסה שוב.</p>`)
    : `<p>${pct >= 90 ? "מצוין!" : pct >= 70 ? "יפה, עוד קצת חזרה." : "שווה לחזור על המילים האלה."}</p>`;
  h(`<div class="card center"><div class="kind">${esc(u.title)}</div>
      <div class="big ${isGate ? (passed ? "pass" : "fail") : ""}">${pct}%</div>${verdict}
      ${missed ? `<div style="text-align:start"><h2>לחזרה</h2>${missed}</div>` : ""}</div>
    ${r.canTestOut ? `<div class="banner">${u.skip ? "עברת את מבחן הדילוג!" : "עברת את המבחן בלי ללמוד את המילים."} לסמן את המילים שידעת כ"ידועות" ולדלג עליהן?
      <div class="actions"><button class="btn primary" id="testout">כן, לדלג</button></div></div>` : ""}
    <div class="actions">
      ${isGate && !passed ? `<button class="btn primary" id="review">לחזור על המילים</button>` : ""}
      ${passed ? `<button class="btn primary go" id="go">▶ להמשיך ללמוד</button>` : `<button class="btn" id="again">לנסות שוב</button>`}
      <button class="btn ghost" id="home">לדף הבית</button></div>`);
  if (passed) confetti();
  $("#testout")?.addEventListener("click", () => { core.testOut(state, r.fresh, r.missed, u, r.score); save(); dashboard(); });
  $("#again")?.addEventListener("click", () => startQuiz(u.gateId ? core.gateQuiz(state, core.gates(deck).find((g) => g.id === u.gateId)) : u));
  $("#review")?.addEventListener("click", () => { newSession(); study(); });
  $("#go")?.addEventListener("click", () => { newSession(); study(); });
  $("#home").onclick = dashboard;
}

// ---------------------------------------------------------------- dictionary
const STATUS_HE = { new: "עוד לא נלמדה", learning: "בלמידה", learned: "נלמדה", known: "ידועה לך" };
let lastQuery = "";

async function dictionary(q = lastQuery) {
  h(`<div class="card"><input id="q" class="type-in" type="search" placeholder="חפש בספרדית, עברית או אנגלית…" autocomplete="off" autocapitalize="off" spellcheck="false" value="${esc(q)}">
    <div id="results"></div></div>`);
  const inp = $("#q"), out = $("#results");
  const conj = await loadConj();
  const render = () => {
    lastQuery = inp.value;
    const res = core.search(deck, inp.value, conj);
    out.innerHTML = !inp.value.trim() ? `<p class="muted">${deck.words.length.toLocaleString("he")} מילים. אפשר לחפש גם צורה נטויה (למשל <span dir="ltr">tengo</span>).</p>`
      : res.length ? res.map((w) => `<button class="row link-row" data-l="${esc(w.lemma)}"><b dir="ltr">${w.art ? esc(w.art) + " " : ""}${esc(w.lemma)}</b>
          <span>${esc(w.he)}</span><small class="st ${core.wordStatus(state, w.lemma)}">${STATUS_HE[core.wordStatus(state, w.lemma)]}</small></button>`).join("")
      : `<p class="muted">לא נמצא.</p>`;
    out.querySelectorAll("[data-l]").forEach((b) => b.onclick = () => wordPage(deck.words.find((w) => w.lemma === b.dataset.l)));
  };
  inp.oninput = render;
  render();
  if (!q) inp.focus();
}

function wordPage(word) {
  const st = core.wordStatus(state, word.lemma);
  const acts = st === "known" ? `<button class="btn" id="unknow">בעצם לא יודע — להחזיר ללמידה</button>`
    : st === "new" ? `<button class="btn primary" id="learn">ללמוד אותה עכשיו</button><button class="btn ghost" id="know">כבר יודע ✓</button>` : "";
  h(`<div class="card"><div class="kind">${STATUS_HE[st]} · דרגה ${word.rank}</div>${wordInfo(word)}</div>
    <div class="actions">${acts}<button class="btn ghost" id="back">← חזרה לחיפוש</button></div>`);
  wire();
  $("#back").onclick = () => dictionary();
  $("#know")?.addEventListener("click", () => { state.known[word.lemma] = true; save(); wordPage(word); });
  $("#unknow")?.addEventListener("click", () => { delete state.known[word.lemma]; save(); wordPage(word); });
  $("#learn")?.addEventListener("click", () => learnNow(word));
}

// ---------------------------------------------------------------- boot
function $(sel) { return $app.querySelector(sel); }

songs.init({
  get state() { return state; }, save, h, $: (s) => $(s), esc, toast, sound, confetti, home: () => home(), $app,
  recordStudy: () => { core.recordStudy(state); },
  award: (a) => celebrate(game.award(state, a)),
});

async function boot() {
  state = load();
  f = core.scheduler(state.settings.retention);
  [deck, placementData] = await Promise.all([
    fetch("data/deck.json").then((r) => r.json()),
    fetch("data/placement.json").then((r) => r.json()),
  ]);
  loadConj();  // in the background: tables + highlighting of irregular forms
  document.getElementById("nav-home").onclick = home;
  document.getElementById("nav-settings").onclick = settings;
  document.getElementById("nav-search").onclick = () => dictionary();
  if (sync.user()) await Promise.race([syncNow(), new Promise((r) => setTimeout(r, 4000))]);
  f = core.scheduler(state.settings.retention);
  const used = game.applyFreezes(state);
  if (used) save();
  home();
  if (used) setTimeout(() => toast(`❄️ ${used === 1 ? "הקפאה הצילה" : `${used} הקפאות הצילו`} את הרצף שלך!`, "big"), 600);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") syncNow(); else scheduleSync(500);
  });
  addEventListener("online", () => scheduleSync(500));
  setInterval(() => { if (document.visibilityState === "visible") syncNow(); }, 5 * 60 * 1000);
  if ("serviceWorker" in navigator) {
    // An app opened from the home screen can stay in memory for days: look for a new
    // version each time it comes back, and reload once the new one takes over.
    const hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).then((reg) => {
      reg.update().catch(() => {});
      document.addEventListener("visibilitychange", () => { if (!document.hidden) reg.update().catch(() => {}); });
    }).catch(() => {});
    let reloading = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (!hadController || reloading) return;
      reloading = true;
      writeLocal();
      location.reload();
    });
  }
  navigator.storage?.persist?.().catch(() => {});  // ask the browser not to evict our data
}

boot().catch((e) => h(`<div class="card"><h2>שגיאה בטעינה</h2><p class="muted">${esc(e.message)}</p></div>`));
