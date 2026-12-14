import * as core from "./core.js";
const { Rating, State } = core;

const KEY = "palabras:v1";
const $app = document.getElementById("app");
const $stats = document.getElementById("stats");
let deck, placementData, state, f;

// ---------------------------------------------------------------- storage
function load() {
  try { return { ...core.emptyState(), ...JSON.parse(localStorage.getItem(KEY)) }; }
  catch { return core.emptyState(); }
}
function save() { localStorage.setItem(KEY, JSON.stringify(state)); renderStats(); }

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
    <div class="actions"><button class="btn primary" id="go">להתחיל ללמוד</button></div>`);
  $("#go").onclick = study;
}

// ---------------------------------------------------------------- study
let current;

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
      <div class="es">${esc(word.lemma)}</div><div class="pos">${POS_HE[word.pos] || word.pos}</div>
      <button class="speak" id="say">🔊 השמע</button>`;
  if (k === "p") body = `<div class="kind">עברית ← ספרדית</div><div class="he">${esc(word.he)}</div>
      <div class="pos">${POS_HE[word.pos] || word.pos}</div>`;
  if (k === "c") {
    const c = word.clozes.find((c) => `${word.lemma}|c${c.id}` === id);
    body = `<div class="kind">השלם את המשפט</div><div class="es-sentence">${esc(c.text)}</div>
      <div class="note">(${esc(word.he.split(/[,;]/)[0])})</div>`;
  }
  const knownBtn = kind === "new" ? `<button class="btn ghost" id="known">כבר יודע את המילה ✓</button>` : "";
  h(`<div class="card">${body}</div>
    <div class="actions"><button class="btn primary" id="show">הצג תשובה</button>${knownBtn}</div>`);
  $("#say")?.addEventListener("click", () => speak(word.lemma));
  if (k === "r") speak(word.lemma);
  $("#show").onclick = showBack;
  $("#known")?.addEventListener("click", markKnown);
}

function showBack() {
  const { id, word } = current;
  const k = cardKind(id);
  const ex = word.example ? `<div class="example">
      <div class="es-line">${bold(word.example.es, word.lemma)}</div>
      <div class="tr" lang="${word.example.lang === "en" ? "en" : "he"}">${esc(word.example.tr)}</div></div>` : "";
  const showEn = state.settings.showEnglish !== false;
  const mn = word.mnemonics.length ? `<div class="mnemonics"><ol>${word.mnemonics.map((m) => `<li>${esc(m)}</li>`).join("")}</ol></div>` : "";
  const enGloss = showEn && word.en ? `<div class="en-gloss" lang="en">${esc(word.en)}</div>` : "";
  const mnEn = showEn && word.mnemonics_en?.length
    ? `<div class="mnemonics en" lang="en"><span class="flag">EN</span> ${word.mnemonics_en.map(esc).join(" · ")}</div>` : "";
  let body;
  if (k === "c") {
    const c = word.clozes.find((c) => `${word.lemma}|c${c.id}` === id);
    body = `<div class="es-sentence">${esc(c.text).replace("＿＿＿", `<span class="answer">${esc(c.answer)}</span>`)}</div>
      <div class="tr" lang="${c.lang === "en" ? "en" : "he"}">${esc(c.tr)}</div>
      <div class="pos">${esc(word.lemma)} · ${esc(word.he)}</div><div class="src">Tatoeba #${c.id}</div>`;
  } else {
    body = `<div class="es">${esc(word.lemma)}</div><div class="he">${esc(word.he)}</div>${enGloss}
      <div class="note">${esc(word.note)}</div><button class="speak" id="say">🔊 השמע</button>${ex}${mn}${mnEn}
      <div class="src">Wiktionary · ${word.example ? `Tatoeba #${word.example.id}` : ""}</div>`;
  }
  const card = getCard(id);
  const preview = f.repeat(card, new Date());
  const btn = (r, cls, label) => `<button class="btn ${cls}" data-r="${r}">${label}<small>${interval(preview[r].card)}</small></button>`;
  h(`<div class="card">${body}</div>
    <div class="actions four">${btn(Rating.Again, "again", "שוב")}${btn(Rating.Hard, "hard", "קשה")}${btn(Rating.Good, "good", "טוב")}${btn(Rating.Easy, "easy", "קל")}</div>`);
  $("#say")?.addEventListener("click", () => speak(word.lemma));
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
  const res = f.next(getCard(id), new Date(), rating);
  state.cards[id] = res.card;
  state.reviews++;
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
  state.known[word.lemma] = true;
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

function doneForToday() {
  h(`<div class="card center"><h1>סיימת להיום 🎉</h1>
      <p>אין עוד חזרות כרגע, וסיימת את המכסה של ${state.settings.newPerDay} מילים חדשות.</p></div>
    <div class="actions"><button class="btn ghost" id="more">עוד 5 מילים חדשות</button></div>`);
  $("#more").onclick = () => { state.newLog.count -= 5; save(); study(); };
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
  };
  $("#import").onchange = async (e) => {
    const file = e.target.files[0]; if (!file) return;
    try { state = { ...core.emptyState(), ...JSON.parse(await file.text()) }; save(); study(); }
    catch { alert("הקובץ לא תקין"); }
  };
  $("#back").onclick = home;
}

function home() { state.level ? study() : startPlacement(); }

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
  home();
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
}

boot().catch((e) => h(`<div class="card"><h2>שגיאה בטעינה</h2><p class="muted">${esc(e.message)}</p></div>`));
