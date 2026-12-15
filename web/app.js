import * as core from "./core.js";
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
function save() { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch {} renderStats(); }

// ---------------------------------------------------------------- helpers
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const h = (html) => { $app.innerHTML = html; window.scrollTo(0, 0); };
const POS_HE = { noun: "שם עצם", verb: "פועל", adj: "תואר", adv: "תואר הפועל", pron: "כינוי", prep: "מילת יחס",
  conj: "מילת חיבור", intj: "מילת קריאה", det: "מיידע / כמת", num: "מספר", contraction: "צירוף" };

function speak(text) {
  if (!("speechSynthesis" in window)) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = "es-ES"; u.rate = 0.9;
  const v = speechSynthesis.getVoices().find((v) => v.lang.startsWith("es"));
  if (v) u.voice = v;
  speechSynthesis.speak(u);
}

function bold(sentence, lemma) {
  // bold the word itself or any token starting like it (good enough for display)
  const stem = lemma.slice(0, Math.max(2, lemma.length - 2)).toLowerCase();
  return esc(sentence).replace(/[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]+/g, (t) =>
    t.toLowerCase() === lemma || (lemma.length > 3 && t.toLowerCase().startsWith(stem)) ? `<b>${t}</b>` : t);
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
  conjData ??= fetch("data/conj.json").then((r) => r.json()).catch(() => { conjData = null; return {}; });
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
  const now = new Date();
  const due = Object.values(state.cards).filter((c) => new Date(c.due) <= now).length;
  const newToday = state.newLog.date === core.today() ? state.newLog.count : 0;
  $stats.innerHTML = `<span>לחזרה <b>${due}</b></span><span>חדשות <b>${Math.max(0, state.settings.newPerDay - newToday)}</b></span><span>רמה <b>${state.level}</b></span>`;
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

// ---------------------------------------------------------------- study
let current, session = null, lastUndo = null;

function newSession() { session = { done: 0, fresh: 0, again: 0, start: Date.now() }; lastUndo = null; }

function sessionBar() {
  if (!session) return "";
  const now = new Date();
  const due = Object.values(state.cards).filter((c) => new Date(c.due) <= now).length;
  const undo = lastUndo ? `<button class="link" id="undo">↶ בטל דירוג אחרון</button>` : "<span></span>";
  return `<div class="sessionbar"><span>בסשן: <b>${session.done}</b> · לחזרה עוד <b>${due}</b></span>${undo}</div>`;
}

function study() {
  const advice = core.adaptationAdvice(state, deck);
  if (advice) return showAdvice(advice);
  current = core.nextItem(state, deck);
  renderStats();
  if (current.kind === "limit") return doneForToday();
  if (current.kind === "end") return endOfContent(current.coverage);
  showFront();
}

function cardKind(id) { return id.endsWith("|r") ? "r" : id.endsWith("|p") ? "p" : "c"; }

function showFront() {
  const { id, word, kind } = current;
  const k = cardKind(id);
  let body = "";
  if (k === "r") body = `<div class="kind">${kind === "new" ? "מילה חדשה" : "ספרדית ← עברית"}</div>
      ${headword(word)}${posLine(word)}
      <button class="speak" id="say">🔊 השמע</button>`;
  if (k === "p") body = `<div class="kind">עברית ← ספרדית</div><div class="he">${esc(word.he)}</div>
      <div class="pos">${POS_HE[word.pos] || word.pos}</div>`;
  if (k === "c") {
    const c = word.clozes.find((c) => `${word.lemma}|c${c.id}` === id);
    body = `<div class="kind">השלם את המשפט</div><div class="es-sentence">${esc(c.text)}</div>
      <div class="note">(${esc(word.he.split(/[,;]/)[0])})</div>`;
  }
  const knownBtn = kind === "new" ? `<button class="btn ghost" id="known">כבר יודע את המילה ✓</button>` : "";
  h(`${sessionBar()}<div class="card">${body}</div>
    <div class="actions"><button class="btn primary" id="show">הצג תשובה</button>${knownBtn}</div>`);
  $("#say")?.addEventListener("click", () => speak(word.lemma));
  if (k === "r") speak(word.lemma);
  $("#show").onclick = showBack;
  $("#known")?.addEventListener("click", markKnown);
  $("#undo")?.addEventListener("click", undo);
}

function undo() {
  if (!lastUndo) return;
  core.restore(state, lastUndo.snap);
  current = lastUndo.item;
  if (session) { session.done = Math.max(0, session.done - 1); session.fresh = lastUndo.fresh; session.again = lastUndo.again; }
  lastUndo = null;
  save();
  current.kind === "new" ? showFront() : showBack();
}

function remember() {
  lastUndo = { snap: core.snapshot(state, current.id), item: current, fresh: session?.fresh ?? 0, again: session?.again ?? 0 };
}

function showBack() {
  const { id, word } = current;
  const k = cardKind(id);
  let body;
  if (k === "c") {
    const c = word.clozes.find((c) => `${word.lemma}|c${c.id}` === id);
    const full = c.text.replace("＿＿＿", c.answer);
    body = `<div class="es-sentence">${esc(c.text).replace("＿＿＿", `<span class="answer">${esc(c.answer)}</span>`)}
        <button class="speak mini" data-say="${esc(full)}">🔊</button></div>
      <div class="tr" lang="${c.lang === "en" ? "en" : "he"}">${esc(c.tr)}</div>
      <hr>${wordInfo(word, c.id)}<div class="src">Tatoeba #${c.id}</div>`;
  } else {
    body = wordInfo(word);
  }
  const card = getCard(id);
  const preview = f.repeat(card, new Date());
  const btn = (r, cls, label) => `<button class="btn ${cls}" data-r="${r}">${label}<small>${interval(preview[r].card)}</small></button>`;
  h(`<div class="card">${body}</div>
    <div class="actions four sticky">${btn(Rating.Again, "again", "שוב")}${btn(Rating.Hard, "hard", "קשה")}${btn(Rating.Good, "good", "טוב")}${btn(Rating.Easy, "easy", "קל")}</div>`);
  wire();
  $app.querySelectorAll("[data-r]").forEach((b) => b.onclick = () => rate(Number(b.dataset.r)));
}

function getCard(id) {
  return state.cards[id] ? core.reviveCard(state.cards[id]) : core.newCard(new Date());
}

function introduce(word) {
  if (!state.introduced.includes(word.lemma)) {
    state.introduced.push(word.lemma);
    const t = core.today();
    state.newLog = state.newLog.date === t ? { date: t, count: state.newLog.count + 1 } : { date: t, count: 1 };
  }
}

function rate(rating) {
  const { id, word, kind } = current;
  remember();
  const res = f.next(getCard(id), new Date(), rating);
  state.cards[id] = res.card;
  state.reviews++;
  core.recordStudy(state);
  if (session) { session.done++; if (kind === "new") session.fresh++; if (rating === Rating.Again) session.again++; }
  if (kind === "new") {
    introduce(word);
    const outcome = { [Rating.Again]: "again", [Rating.Hard]: "hard", [Rating.Good]: "good", [Rating.Easy]: "easy" }[rating];
    core.recordFirstExposure(state, word.lemma, outcome);
  }
  save();
  study();
}

function markKnown() {
  const { word } = current;
  remember();
  state.known[word.lemma] = true;
  if (session) session.done++;
  core.recordFirstExposure(state, word.lemma, "known");
  save();
  study();
}

function showAdvice(a) {
  const text = a.type === "jump"
    ? `<h2>נראה שהמילים האלה קלות לך</h2><p>רוב המילים החדשות האחרונות כבר היו מוכרות. לקפוץ קדימה מדרגה ${a.from} לדרגה ~${a.to}?</p>`
    : `<h2>בוא נוריד קצב</h2><p>הרבה מילים חדשות היו קשות לאחרונה. להוריד ל-${a.to} מילים חדשות ביום?</p>`;
  h(`<div class="card">${text}</div><div class="actions">
      <button class="btn primary" id="yes">כן</button><button class="btn ghost" id="no">לא, להמשיך כרגיל</button></div>`);
  $("#yes").onclick = () => { core.applyAdvice(state, a); save(); study(); };
  $("#no").onclick = () => { state.advice = { lastAt: state.firstExposures.length }; save(); study(); };
}

function sessionSummary() {
  if (!session || !session.done) return "";
  const min = Math.max(1, Math.round((Date.now() - session.start) / 60000));
  const acc = session.done ? Math.round((1 - session.again / session.done) * 100) : 100;
  const st = core.streak(state);
  return `<div class="tiles">${[[session.done, "כרטיסים"], [session.fresh, "מילים חדשות"], [`${acc}%`, "זכרת"], [`${min}′`, "דקות"]]
    .map(([n, l]) => `<div class="tile"><b>${n}</b><span>${l}</span></div>`).join("")}</div>
    ${st > 1 ? `<p>🔥 ${st} ימים ברצף</p>` : ""}`;
}

function doneForToday() {
  h(`${sessionBar()}<div class="card center"><h1>סיימת להיום 🎉</h1>
      <p>אין עוד חזרות כרגע, וסיימת את המכסה של ${state.settings.newPerDay} מילים חדשות.</p>${sessionSummary()}</div>
    <div class="actions"><button class="btn ghost" id="more">עוד 5 מילים חדשות</button><button class="btn" id="dash">לדף הבית</button></div>`);
  $("#dash").onclick = dashboard;
  $("#more").onclick = () => { state.newLog.count -= 5; save(); study(); };
  $("#undo")?.addEventListener("click", undo);
}

function endOfContent(covered) {
  h(`<div class="card center"><h1>עברת על כל התוכן</h1>
      <p>כרגע יש מילים עד דרגה ${covered}. חזרות ימשיכו להופיע בזמן, ומילים חדשות יתווספו בעדכון הבא.</p></div>`);
}

// ---------------------------------------------------------------- settings
function settings() {
  const s = state.settings;
  h(`<div class="card" style="text-align:start">
      <h2>הגדרות</h2>
      <div class="row"><label for="npd">מילים חדשות ביום</label><input id="npd" type="number" min="1" max="100" value="${s.newPerDay}"></div>
      <div class="row"><label for="ret">יעד זכירה (FSRS)</label><select id="ret">
        ${[0.8, 0.85, 0.9, 0.95].map((r) => `<option ${r === s.retention ? "selected" : ""}>${r}</option>`).join("")}</select></div>
      <div class="row"><label for="en">להציג גם אנגלית</label><input id="en" type="checkbox" ${s.showEnglish !== false ? "checked" : ""}></div>
      <div class="row"><span>רמה נוכחית</span><b>${state.level ?? "-"}</b></div>
      <div class="row"><span>מילים שסימנת "כבר יודע"</span><b>${Object.keys(state.known).length}</b></div>
      <div class="row"><span>חזרות שבוצעו</span><b>${state.reviews}</b></div>
    </div>
    <div class="actions">
      <button class="btn" id="retake">לעשות מבחן רמה מחדש</button>
      <button class="btn" id="export">גיבוי התקדמות (קובץ)</button>
      <label class="btn">שחזור מגיבוי<input id="import" type="file" accept="application/json" hidden></label>
      <button class="btn ghost" id="back">חזרה</button>
    </div>
    <p class="muted center" style="font-size:12px">ההתקדמות נשמרת רק במכשיר הזה. נתונים: FrequencyWords (OpenSubtitles), Tatoeba (CC-BY 2.0 FR), Wiktionary (CC-BY-SA). תזמון: ts-fsrs.</p>`);
  $("#npd").onchange = (e) => { s.newPerDay = Math.max(1, Number(e.target.value) || 10); save(); };
  $("#ret").onchange = (e) => { s.retention = Number(e.target.value); f = core.scheduler(s.retention); save(); };
  $("#en").onchange = (e) => { s.showEnglish = e.target.checked; save(); };
  $("#retake").onclick = startPlacement;
  $("#export").onclick = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(state)], { type: "application/json" }));
    a.download = `palabras-backup-${core.today()}.json`; a.click();
    state.lastBackup = new Date().toISOString(); save();
  };
  $("#import").onchange = async (e) => {
    const file = e.target.files[0]; if (!file) return;
    try { state = { ...core.emptyState(), ...JSON.parse(await file.text()) }; save(); study(); }
    catch { alert("הקובץ לא תקין"); }
  };
  $("#back").onclick = home;
}

function home() { state.level ? dashboard() : startPlacement(); }

// ---------------------------------------------------------------- storage safety
const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent);
const installed = () => navigator.standalone === true || matchMedia("(display-mode: standalone)").matches;

function storageBanner() {
  const parts = [];
  if (isIOS && !installed()) parts.push(`ספארי מוחק נתונים של אתר שלא נכנסו אליו 7 ימים. כדי שההתקדמות לא תימחק: כפתור השיתוף ← <b>"הוסף למסך הבית"</b>, ולפתוח משם.`);
  if (core.backupDue(state)) parts.push(state.lastBackup
    ? `עבר שבוע מהגיבוי האחרון. ההתקדמות שמורה רק בטלפון הזה.`
    : `ההתקדמות שמורה רק בטלפון הזה. כדאי לשמור גיבוי (קובץ) למקרה שהנתונים יימחקו.`);
  if (!parts.length) return "";
  return `<div class="banner">${parts.join("<br><br>")}
    ${core.backupDue(state) ? `<div class="actions"><button class="btn" id="backupnow">לגיבוי</button></div>` : ""}</div>`;
}

// ---------------------------------------------------------------- dashboard
function dashboard() {
  renderStats();
  const p = core.progress(state, deck, placementData);
  const now = new Date();
  const due = Object.values(state.cards).filter((c) => new Date(c.due) <= now).length;
  const tile = (n, label) => `<div class="tile"><b>${n}</b><span>${label}</span></div>`;
  const focus = core.lessonFocus(state, deck);
  const cur = focus.current, cs = focus.currentStatus;
  const lessonCard = cur ? `<div class="card" style="text-align:start">
      <div class="kind">השיעור הנוכחי · שלב ${cur.stage}</div>
      <h2 style="margin:4px 0">${esc(cur.title)}</h2>
      <div class="progress"><div style="width:${cs.introduced / cs.total * 100}%"></div></div>
      <small class="muted">${cs.introduced}/${cs.total} מילים · <span dir="ltr">${cur.words.map((w) => esc(w.lemma)).join(", ")}</span></small>
    </div>` : "";
  const quizBanner = focus.quizDue ? `<div class="banner">סיימת את השיעור "${esc(focus.quizDue.title)}". מבחן קצר יקבע את המילים בזיכרון.
      <div class="actions"><button class="btn primary" id="lessonquiz">למבחן (${Math.min(12, focus.quizDue.words.length)} שאלות)</button></div></div>` : "";
  h(`<div class="card">
      <div class="kind">איפה אתה עומד</div>
      <div class="big">${p.vocabulary.toLocaleString("he")} <small>מילים בערך</small></div>
      <div class="cefr">רמה משוערת: <b>${p.cefr}</b></div>
      <div class="cover"><div class="progress"><div style="width:${p.coverage}%"></div></div>
        <p>המילים שאתה יודע מכסות כ-<b>${p.coverage.toFixed(0)}%</b> מהמילים בשיחה יומיומית (לפי כתוביות סרטים).</p></div>
      <div class="tiles">${tile(p.learned, "נלמדו")}${tile(p.learning, "בתהליך")}${tile(p.known + p.assumed, "ידועות מראש")}${tile(`${core.streak(state)}🔥`, "ימים ברצף")}</div>
    </div>
    ${storageBanner()}${quizBanner}${lessonCard}
    <div class="actions">
      <button class="btn primary" id="study">${due ? `ללמוד עכשיו · ${due} לחזרה` : "ללמוד מילים חדשות"}</button>
      <button class="btn" id="quizzes">שיעורים ומבחנים</button>
      <button class="btn ghost" id="dict">🔍 מילון</button>
    </div>`);
  $("#study").onclick = () => { newSession(); study(); };
  $("#dict").onclick = () => dictionary();
  $("#backupnow")?.addEventListener("click", settings);
  $("#lessonquiz")?.addEventListener("click", () => startQuiz(focus.quizDue));
  $("#quizzes").onclick = unitList;
}

function unitList() {
  const sts = core.stages(deck);
  const all = [...sts, ...sts.flatMap((s) => s.lessons)];
  const row = (u, label) => { const st = core.unitStatus(u, state);
    return `<div class="row"><div><b>${label}</b>
      <div class="progress" style="margin-top:6px;width:140px"><div style="width:${st.introduced / st.total * 100}%"></div></div>
      <small class="muted">${st.introduced}/${st.total} נלמדו${st.best != null ? ` · שיא במבחן ${Math.round(st.best * 100)}%` : ""}</small></div>
      <button class="btn" data-u="${u.id}" style="padding:10px 16px">מבחן</button></div>`; };
  h(`<div class="card" style="text-align:start"><h2>שיעורים</h2>
      <p class="muted">המילים מסודרות לפי שכיחות בשלבים של 100, ובתוך כל שלב בשיעורים קטנים של כ-8 מילים שקשורות זו לזו. מילים שקל להתבלבל ביניהן (ser/estar, por/para…) לא באות באותו שיעור. במבחן יש תרגום לשני הכיוונים, השלמת משפט והקלדה. אם תקבל 90% ומעלה על שיעור שעוד לא למדת, אפשר לסמן את המילים כידועות ולדלג.</p>
      ${sts.map((s) => `<details ${s.lessons.some((u) => !core.unitStatus(u, state).done) && s === sts.find((x) => x.lessons.some((u) => !core.unitStatus(u, state).done)) ? "open" : ""}>
        <summary><b>${s.title}</b> <span class="muted">· ${s.lessons.length} שיעורים · ${s.words.length} מילים</span></summary>
        ${s.lessons.map((u) => row(u, esc(u.title))).join("")}
        ${row(s, `מבחן מסכם – ${s.title}`)}
      </details>`).join("")}
    </div><div class="actions"><button class="btn ghost" id="back">חזרה</button></div>`);
  $app.querySelectorAll("[data-u]").forEach((b) => b.onclick = () => startQuiz(all.find((u) => u.id === b.dataset.u)));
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
    ? `<div class="es-sentence">${esc(q.prompt)}</div><div class="tr">${esc(q.hint)}</div>`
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
  $app.querySelectorAll(".opt").forEach((b) => {
    b.disabled = true;
    if (q.options[b.dataset.k] === q.answer) b.classList.add("right");
  });
  if (btn && !ok) btn.classList.add("wrong");
  const msg = verdict === "exact" ? "נכון! ✓" : verdict === "accent" ? `נכון, רק שים לב לניקוד: <b dir="ltr">${esc(q.answer)}</b>`
    : `התשובה: <b dir="ltr">${esc(q.answer)}</b>`;
  $app.insertAdjacentHTML("beforeend", `<div class="banner ${ok ? "ok" : "bad"}">${msg}</div>
    <div class="actions"><button class="btn primary" id="nextq">${quiz.i + 1 < quiz.qs.length ? "הבא" : "לתוצאות"}</button></div>`);
  $("#typed")?.querySelectorAll("input,button").forEach((x) => x.disabled = true);
  $("#nextq").onclick = () => { quiz.i++; quiz.i < quiz.qs.length ? quizQuestion() : quizEnd(); };
}

function quizEnd() {
  const r = core.finishQuiz(state, quiz.unit, quiz.results);
  save();
  const pct = Math.round(r.score * 100);
  const missed = [...new Set(r.missed)].map((l) => deck.words.find((w) => w.lemma === l))
    .map((w) => `<div class="row"><b dir="ltr">${esc(w.lemma)}</b><span>${esc(w.he)}</span></div>`).join("");
  h(`<div class="card center"><div class="kind">${esc(quiz.unit.title)}</div>
      <div class="big">${pct}%</div><p>${pct >= 90 ? "מצוין!" : pct >= 70 ? "יפה, עוד קצת חזרה." : "שווה לחזור על השיעור הזה."}</p>
      ${missed ? `<div style="text-align:start"><h2>לחזרה</h2>${missed}<p class="muted">מילים שכבר לומדים קופצות עכשיו לראש התור.</p></div>` : ""}</div>
    ${r.canTestOut ? `<div class="banner">עברת את המבחן בלי ללמוד את המילים. לסמן את ${r.fresh.length - r.missed.filter((m) => r.fresh.includes(m)).length} המילים שידעת כ"ידועות" ולדלג עליהן?
      <div class="actions"><button class="btn primary" id="testout">כן, לדלג</button></div></div>` : ""}
    <div class="actions"><button class="btn" id="again">מבחן נוסף</button><button class="btn ghost" id="home">לדף הבית</button></div>`);
  $("#testout")?.addEventListener("click", () => { core.testOut(state, r.fresh, r.missed); save(); dashboard(); });
  $("#again").onclick = () => startQuiz(quiz.unit);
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
  $("#learn")?.addEventListener("click", () => { newSession(); current = { kind: "new", id: `${word.lemma}|r`, word }; showFront(); });
}

// ---------------------------------------------------------------- boot
function $(sel) { return $app.querySelector(sel); }

async function boot() {
  state = load();
  f = core.scheduler(state.settings.retention);
  [deck, placementData] = await Promise.all([
    fetch("data/deck.json").then((r) => r.json()),
    fetch("data/placement.json").then((r) => r.json()),
  ]);
  document.getElementById("nav-home").onclick = home;
  document.getElementById("nav-settings").onclick = settings;
  document.getElementById("nav-search").onclick = () => dictionary();
  home();
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
  navigator.storage?.persist?.().catch(() => {});  // ask the browser not to evict our data
}

boot().catch((e) => h(`<div class="card"><h2>שגיאה בטעינה</h2><p class="muted">${esc(e.message)}</p></div>`));
