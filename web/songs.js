// Song page (trial): learn a song verse by verse, then practise and take a test on it.
// The original song plays in YouTube's own player; single lines are read by the
// phone's Spanish voice. Lyrics are pasted by the learner and stay on this device.
import * as core from "./core.js";
import * as S from "./songs-core.js";

const KEY = "palabras:songs";
const $ = (s) => document.querySelector(s);
const $app = $("#app"), $sheet = $("#sheet"), $box = $("#player-box");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const h = (html) => { $app.innerHTML = html; closeSheet(); window.scrollTo(0, 0); };
const on = (sel, fn) => $app.querySelectorAll(sel).forEach((b) => { b.onclick = () => fn(b); });

let deck, index, met = () => false;
// Songs offered without their lyrics: only the title and a link to the video.
const STARTERS = [{ id: "bby-wow", title: "BbY WOW", artist: "KAROL G, Judeline, rusowsky", video: "zJ0tnZnMOnY" }];

function load() {
  let s = {};
  try { s = JSON.parse(localStorage.getItem(KEY)) || {}; } catch {}
  s.lang ||= "he"; s.songs ||= {};
  for (const x of STARTERS) s.songs[x.id] = { lyrics: "", translations: "", progress: S.emptyProgress(), ...x, ...s.songs[x.id] };
  return s;
}
const store = load();
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(store)); } catch {} };

// ---------------------------------------------------------------- voice
let voices = [];
if ("speechSynthesis" in window) {
  const get = () => { voices = speechSynthesis.getVoices(); };
  get(); speechSynthesis.addEventListener?.("voiceschanged", get);
}
try { if (navigator.audioSession) navigator.audioSession.type = "playback"; } catch {}
function speak(text, rate = 0.85) {
  if (!("speechSynthesis" in window)) return;
  pause();
  const go = () => {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "es-ES"; u.rate = rate;
    if (!voices.some((v) => v.lang === "es-ES")) { const v = voices.find((x) => x.lang.startsWith("es")); if (v) u.lang = v.lang; }
    speechSynthesis.speak(u);
  };
  speechSynthesis.resume();
  // iOS can swallow an utterance queued right after cancel()
  if (speechSynthesis.speaking || speechSynthesis.pending) { speechSynthesis.cancel(); setTimeout(go, 120); } else go();
}

// ---------------------------------------------------------------- YouTube player
let player = null, playerId = null, apiReady = null;
function youtubeApi() {
  return apiReady ||= new Promise((ok, no) => {
    window.onYouTubeIframeAPIReady = () => ok(window.YT);
    const s = document.createElement("script");
    s.src = "https://www.youtube.com/iframe_api";
    s.onerror = () => { apiReady = null; s.remove(); no(new Error("youtube")); };
    document.head.append(s);
  });
}
const pause = () => { try { player?.pauseVideo?.(); } catch {} };
function playerFailed() { $("#player-box .frame").innerHTML = `<div id="player" style="color:#fff;display:grid;place-content:center;padding:20px;text-align:center">הסרטון לא נטען כאן.<br>אפשר לפתוח אותו ביוטיוב.</div>`; player = null; playerId = null; }
async function showPlayer(song) {
  $box.hidden = !song?.video;
  if (!song?.video) return pause();
  $("#open-yt").href = `https://www.youtube.com/watch?v=${song.video}`;
  if (playerId === song.video) return;
  playerId = song.video;
  try {
    const YT = await youtubeApi();
    if (playerId !== song.video) return;
    if (player?.cueVideoById) return player.cueVideoById(song.video);
    player = new YT.Player("player", { videoId: song.video, playerVars: { playsinline: 1, rel: 0, cc_load_policy: 1, cc_lang_pref: "es" },
      events: { onError: playerFailed } });
  } catch { playerFailed(); }
}
function hidePlayer() { $box.hidden = true; pause(); }
$("#back5").onclick = () => { try { player.seekTo(Math.max(0, player.getCurrentTime() - 5), true); player.playVideo(); } catch {} };

// ---------------------------------------------------------------- words
function lyric(es, cls = "") {
  return `<div class="lyric ${cls}" lang="es">${S.tokens(es).map((t) => !t.word ? esc(t.s)
    : `<button class="w${S.lookup(index, t.s).length ? "" : " unknown"}" data-w="${esc(t.s)}">${esc(t.s)}</button>`).join("")}</div>`;
}
const tr = (l) => l[store.lang] || l.he || l.en;
function closeSheet() { $sheet.hidden = true; }
function openWord(token) {
  const ws = S.lookup(index, token);
  $sheet.innerHTML = `<div class="es" style="font-size:30px">${esc(token)}</div>
    ${ws.length ? ws.map((w) => `<div class="${store.lang === "en" ? "" : "he"}" style="font-size:22px" dir="auto">${esc(S.gloss(w, store.lang))}
      ${core.normalize(w.lemma) !== core.normalize(token) ? `<small class="muted" dir="ltr">(${esc(w.lemma)})</small>` : ""}</div>`).join(`<div class="muted small">או</div>`)
      : `<p class="muted">המילה הזאת עוד לא נמצאת באפליקציה.</p>`}
    <div class="player-tools" style="margin:0"><button class="btn small" id="say">🔊 שמיעה</button><button class="btn small" id="close">סגירה</button></div>`;
  $sheet.hidden = false;
  $("#say").onclick = () => speak(token); $("#close").onclick = closeSheet;
}
document.addEventListener("click", (e) => {
  const w = e.target.closest(".w");
  if (w) { e.preventDefault(); openWord(w.dataset.w); } else if (!$sheet.hidden && !e.target.closest("#sheet")) closeSheet();
});

// ---------------------------------------------------------------- screens
let refresh = home;
function home() {
  refresh = home; hidePlayer();
  h(`<h1>ללמוד משירים</h1><p class="muted">לומדים את השיר בית אחר בית, ובסוף מתרגלים ונבחנים עליו.</p>
    ${Object.values(store.songs).map((s) => {
      const b = s.lyrics && S.buildSong(s.lyrics, s.translations), p = s.progress;
      const st = !b ? "צריך להוסיף מילים" : S.learnedAll(p, b) ? (p.best == null ? "מוכן לתרגול ולמבחן" : `מבחן: ${Math.round(p.best * 100)}%`) : `בית ${p.verse + 1} מתוך ${b.verses.length}`;
      return `<button class="btn song" data-song="${esc(s.id)}"><span>${esc(s.title)}</span><small>${esc(s.artist || "")}</small><small>${st}</small></button>`;
    }).join("")}
    <button class="btn ghost" id="add">+ הוספת שיר</button>`);
  on("[data-song]", (b) => { const s = store.songs[b.dataset.song]; s.lyrics ? songPage(s) : edit(s); });
  on("#add", () => edit(null));
}

function edit(song) {
  refresh = () => edit(song); hidePlayer();
  h(`<h1>${song ? esc(song.title) : "שיר חדש"}</h1>
    ${song && STARTERS.some((x) => x.id === song.id) ? "" : `<label class="field">שם השיר<input id="title" value="${esc(song?.title)}"></label>
    <label class="field">קישור ליוטיוב<input id="video" inputmode="url" dir="ltr" value="${esc(song?.video ? `https://youtu.be/${song.video}` : "")}"></label>`}
    <button class="btn" id="find" style="width:100%;color:var(--accent)">🔎 חיפוש המילים באינטרנט</button>
    <label class="field">מילות השיר<small>מדביקים כמו שהן, עם שורה ריקה בין הבתים. הן נשמרות רק במכשיר הזה.</small>
      <textarea id="lyrics" rows="9" dir="ltr">${esc(song?.lyrics)}</textarea></label>
    <label class="field">תרגום השורות (לא חובה)<small>מדביקים כאן את התרגום שקיבלת מקלוד.</small>
      <textarea id="trs" rows="4">${esc(song?.translations)}</textarea></label>
    <p class="muted" id="err" role="alert"></p>
    <div class="actions"><button class="btn primary" id="ok">שמירה</button><button class="btn ghost" id="cancel">ביטול</button></div>`);
  on("#cancel", home);
  on("#find", () => {
    const q = song?.title ? `${song.title} ${song.artist || ""}` : $("#title").value.trim();
    window.open(`https://www.google.com/search?q=${encodeURIComponent(`${q} letra`)}`, "_blank", "noopener");
  });
  on("#ok", () => {
    const val = (id) => $(id)?.value.trim();
    const fail = (m) => { $("#err").textContent = m; $("#err").scrollIntoView({ block: "center" }); };
    const title = $("#title") ? val("#title") : song.title, video = $("#video") ? S.videoId(val("#video")) : song.video;
    const lyrics = val("#lyrics"), translations = val("#trs"), b = S.buildSong(lyrics, translations);
    if (!title) return fail("חסר שם לשיר.");
    if ($("#video") && !video) return fail("הקישור ליוטיוב לא תקין.");
    if (!b.verses.length) return fail("חסרות מילות השיר.");
    if (!b.aligned) return fail(`בשיר יש ${b.lineCount} שורות שונות, ובתרגום יש ${b.trCount}. כדאי לבדוק שהכול הועתק.`);
    const id = song?.id || `s${Date.now()}`;
    const progress = song?.lyrics === lyrics ? song.progress : S.emptyProgress();
    store.songs[id] = { ...song, id, title, video, lyrics, translations, progress };
    save(); songPage(store.songs[id]);
  });
}

function songPage(song) {
  refresh = () => songPage(song); hidePlayer();
  const b = S.buildSong(song.lyrics, song.translations), p = song.progress, all = S.learnedAll(p, b);
  h(`<h1 dir="ltr" style="text-align:right">${esc(song.title)}</h1><p class="muted" dir="ltr" style="text-align:right;margin:0">${esc(song.artist || "")}</p>
    <div class="card path" style="gap:0;text-align:start">
      ${b.verses.map((v, i) => `<div class="row"><div><b>בית ${i + 1}</b><span class="muted small">${v.length === 1 ? "שורה אחת" : `${v.length} שורות`}</span></div>
        ${i <= p.verse ? `<button class="btn small small-btn" data-v="${i}">${i < p.verse ? "✓ חזרה" : "למידה"}</button>` : `<span aria-label="נעול">🔒</span>`}</div>`).join("")}
      <div class="row"><div><b>תרגול</b><span class="muted small">השלמת מילים, עם רמז</span></div>${all ? `<button class="btn small small-btn" id="practice">${p.practiced ? "✓ שוב" : "התחלה"}</button>` : "<span>🔒</span>"}</div>
      <div class="row" style="border:0"><div><b>מבחן על השיר</b><span class="muted small">${p.best == null ? "בלי רמזים" : `הציון הכי טוב: ${Math.round(p.best * 100)}%`}</span></div>${all && p.practiced ? `<button class="btn small small-btn" id="test">התחלה</button>` : "<span>🔒</span>"}</div>
    </div>
    <div class="actions"><button class="btn primary" id="go">${!all ? `המשך לבית ${p.verse + 1}` : p.practiced ? "למבחן" : "לתרגול"}</button>
      <button class="btn ghost" id="edit">עריכת המילים והתרגום</button></div>`);
  on("[data-v]", (x) => { const i = +x.dataset.v; verse(song, b, i === p.verse ? { ...p } : { ...p, verse: i, step: "listen" }, i < p.verse); });
  on("#practice", () => quiz(song, b, false)); on("#test", () => quiz(song, b, true));
  on("#go", () => (!all ? verse(song, b, { ...p }) : quiz(song, b, p.practiced)));
  on("#edit", () => edit(song));
}

// One verse: listen -> line by line -> sing along. `again` replays a finished verse.
function verse(song, b, p, again = false) {
  refresh = () => verse(song, b, p, again);
  const v = b.verses[p.verse];
  const NAMES = { listen: "שומעים", lines: "שורה ותרגום", sing: "שרים" }, order = Object.keys(NAMES), at = order.indexOf(p.step);
  const head = `<div class="sessionbar"><button class="link" id="exit">→ לשיר</button><span>בית ${p.verse + 1} מתוך ${b.verses.length}</span></div>
    <div class="steps">${order.map((s, i) => `<span class="${i === at ? "on" : i < at ? "done" : ""}">${NAMES[s]}</span>`).join("")}</div>`;
  const next = () => {
    const n = S.nextStep(p, b);
    if (!again) { song.progress = n; save(); }
    n.step === "listen" ? songPage(song) : verse(song, b, n, again);
  };
  const wire = () => { on("#exit", () => songPage(song)); on("#next", next); };
  if (p.step === "lines") { hidePlayer(); return lines(v, head, next, () => songPage(song)); }
  showPlayer(song);
  if (p.step === "listen") {
    const words = S.newWords(v, index, met);
    h(`${head}<p>שומעים את השיר עד סוף בית ${p.verse + 1}, בלי לקרוא. מה הצלחת לתפוס?</p>
      ${words.length ? `<div class="card words" style="text-align:start"><h2>מילים שיעזרו בבית הזה</h2>${words.map(({ form, word }) =>
        `<div class="row"><button class="w" data-w="${esc(form)}"><b>${esc(form)}</b></button><span dir="auto">${esc(S.gloss(word, store.lang))}</span></div>`).join("")}</div>` : ""}
      <div class="actions"><button class="btn primary" id="next">לשורות</button></div>`);
  } else {
    h(`${head}<p>עכשיו שומעים את הבית שוב ושרים יחד.</p>
      <div class="verse">${v.map((l) => lyric(l.es, "small-line")).join("")}</div>
      <div class="actions"><button class="btn primary" id="next">${p.verse + 1 < b.verses.length || again ? "סיימתי את הבית" : "סיימתי את השיר"}</button></div>`);
  }
  wire();
}

// Hear a line, try to understand, see the translation, say it again.
function lines(v, head, done, exit) {
  let i = 0, shown = false;
  const draw = () => {
    refresh = draw;
    const l = v[i], t = tr(l);
    h(`${head}<div class="line"><div class="muted small">שורה ${i + 1} מתוך ${v.length}</div>${lyric(l.es)}
      ${!shown ? `<div class="muted">מה לדעתך זה אומר?</div>` : t ? `<div class="tr2">${esc(t)}</div>` : `<div class="muted small">אין עדיין תרגום לשורה. הקשה על מילה מציגה את הפירוש שלה.</div>`}
      <div class="player-tools" style="margin:0"><button class="btn small" id="hear">🔊 שוב</button><button class="btn small" id="slow">🐢 לאט</button></div></div>
      ${shown ? `<p class="center">עכשיו לחזור על השורה בקול, או לשיר אותה.</p>` : ""}
      <div class="actions"><button class="btn primary" id="go">${!shown ? "הצגת התרגום" : i + 1 < v.length ? "לשורה הבאה" : "לשיר את הבית"}</button></div>`);
    on("#exit", exit);
    on("#hear", () => speak(l.es)); on("#slow", () => speak(l.es, 0.55));
    on("#go", () => {
      if (!shown) { shown = true; draw(); return speak(l.es); }
      if (++i >= v.length) return done();
      shown = false; draw(); speak(v[i].es);
    });
  };
  draw(); speak(v[0].es);
}

// Practice: meanings shown, missed questions come back. Test: no hints, one try, a score.
function quiz(song, b, isTest) {
  hidePlayer();
  const queue = S.questions(b, index, deck, isTest ? 12 : 10), total = queue.length;
  let right = 0, asked = 0, done = 0;
  const end = () => {
    if (isTest) {
      const score = total ? right / total : 0;
      song.progress.best = Math.max(song.progress.best ?? 0, score); save();
      const pass = score >= S.TEST_PASS;
      h(`<div class="card"><div class="emoji-big">${pass ? "🎉" : "💪"}</div><div class="big ${pass ? "pass" : "fail"}">${Math.round(score * 100)}%</div>
        <p>${pass ? "השיר שלך." : "כמעט. כדאי לחזור על הבתים הקשים ולנסות שוב."}</p></div><div class="actions"><button class="btn primary" id="back">לשיר</button></div>`);
    } else {
      song.progress.practiced = true; save();
      h(`<div class="card"><div class="emoji-big">👏</div><h2>סיימת את התרגול</h2><p>המבחן על השיר פתוח עכשיו.</p></div>
        <div class="actions"><button class="btn primary" id="test">למבחן</button><button class="btn ghost" id="back">לשיר</button></div>`);
      on("#test", () => quiz(song, b, true));
    }
    refresh = () => songPage(song);
    on("#back", () => songPage(song));
  };
  const ask = () => {
    const q = queue.shift();
    if (!q) return end();
    asked++;
    let picked = null;
    const draw = () => {
      refresh = draw;
      const t = tr(q.line), showTr = t && (!isTest || picked);
      h(`<div class="sessionbar"><button class="link" id="exit">→ לשיר</button><span>${isTest ? `מבחן · ${asked}/${total}` : `תרגול · ${done}/${total}`}</span></div>
        <div class="progress"><div style="width:${(isTest ? asked - 1 : done) / total * 100}%"></div></div>
        <div class="line" style="margin-top:14px"><div class="lyric" lang="es">${picked ? esc(q.text).replace(S.BLANK, `<span class="answer">${esc(q.answer)}</span>`) : esc(q.text)}</div>
          ${showTr ? `<div class="tr2">${esc(t)}</div>` : ""}</div>
        <div class="choices">${q.options.map((o, k) => `<button class="choice${picked ? (o.ok ? " right" : o === picked ? " wrong" : "") : ""}" data-k="${k}" ${picked ? "disabled" : ""}>
          <b dir="ltr">${esc(o.es)}</b>${!isTest || picked ? `<span dir="auto">${esc(S.gloss(o.w, store.lang))}</span>` : ""}</button>`).join("")}</div>
        ${picked ? `<div class="actions"><button class="btn primary" id="next">המשך</button></div>` : ""}`);
      on("#exit", () => songPage(song)); on("#next", ask);
      on("[data-k]", (x) => {
        picked = q.options[+x.dataset.k];
        if (picked.ok) { right++; done++; } else if (!isTest) queue.push(q);
        draw(); speak(q.line.es);
      });
    };
    draw();
  };
  ask();
}

// ---------------------------------------------------------------- start
const $lang = $("#lang");
const paintLang = () => { $lang.textContent = store.lang === "he" ? "תרגום: עברית" : "תרגום: אנגלית"; };
$lang.onclick = () => { store.lang = store.lang === "he" ? "en" : "he"; save(); paintLang(); if (refresh !== null && !$app.querySelector("textarea")) refresh(); };
$("#home").onclick = home;
paintLang();
try {
  const get = (f) => fetch(`data/${f}`).then((r) => { if (!r.ok) throw new Error(f); return r.json(); });
  const [d, conj] = await Promise.all([get("deck.json"), get("conj.json").catch(() => ({}))]);
  deck = d; index = S.wordIndex(deck, conj);
  // words already met in the main app are not offered again (read only, never written)
  try { const m = JSON.parse(localStorage.getItem("palabras:v1")); if (m) met = (w) => !!m.known?.[w.lemma] || !!m.introduced?.includes(w.lemma) || w.rank < (m.level || 1); } catch {}
  home();
} catch { h(`<div class="card"><p>לא הצלחתי לטעון את המילים. כדאי לבדוק את החיבור ולנסות שוב.</p><button class="btn primary" onclick="location.reload()">שוב</button></div>`); }
