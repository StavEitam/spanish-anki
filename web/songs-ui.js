// Song screens: list, setup (YouTube link + timing check), verse-by-verse learning,
// practice and test. Logic lives in songs.js; this file only draws and plays.
import * as S from "./songs.js";

let C;            // helpers from app.js: { state, save, h, $, esc, toast, sound, confetti, home, award, recordStudy }
export function init(ctx) {
  C = ctx;
  // "song menu" button on every learning screen
  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-songmenu]");
    if (!b || !cur) return;
    if (Q && b.dataset.songmenu === "quiz" && Q.i > 0 && !confirm(Q.test ? "לצאת מהמבחן? הציון לא יישמר" : "לצאת מהתרגול?")) return;
    Q = null;
    songHome();
  });
}
const menuBtn = (kind = "") => `<button class="song-menu" data-songmenu="${kind}">☰ תפריט השיר</button>`;

const lang = () => C.state.settings.songLang || "he";
const tr = (l) => lang() === "en" ? l.en : l.he;
const packs = () => (C.state.songPacks ??= {});

// ---------------------------------------------------------------- YouTube player
// One player, docked above the page while a song screen is open. It plays exact
// ranges of the song: seek to the line's start, stop at its end.
let player = null, playerVideo = "", ytReady = null, timer = null, onTick = null;
const dock = () => document.getElementById("yt-dock") || (() => {
  const d = document.createElement("div");
  d.id = "yt-dock"; d.innerHTML = `<div id="yt-box"></div>`;
  document.getElementById("app").before(d);
  return d;
})();

function loadYT() {
  return ytReady ??= new Promise((resolve, reject) => {
    if (window.YT?.Player) return resolve(window.YT);
    window.onYouTubeIframeAPIReady = () => resolve(window.YT);
    const s = document.createElement("script");
    s.src = "https://www.youtube.com/iframe_api";
    s.onerror = () => { ytReady = null; reject(new Error("youtube")); };
    document.head.append(s);
  });
}

async function ensurePlayer(videoId) {
  dock().hidden = false;
  if (player && playerVideo === videoId) return player;
  const YT = await loadYT();
  if (player) { player.cueVideoById(videoId); playerVideo = videoId; return player; }
  await new Promise((resolve) => {
    player = new YT.Player("yt-box", {
      videoId, width: "100%", height: "100%",
      playerVars: { playsinline: 1, rel: 0, modestbranding: 1, controls: 1 },
      events: { onReady: resolve, onError: (e) => C.toast(`🎬 הסרטון לא מתנגן כאן (${e.data}). נסה קישור אחר בהגדרות השיר`, "big") },
    });
  });
  playerVideo = videoId;
  return player;
}

export function hide() {
  stop();
  const d = document.getElementById("yt-dock");
  if (d) d.hidden = true;
}

function stop() {
  clearInterval(timer); timer = null;
  try { player?.pauseVideo(); } catch {}
}

// play [from, to) of the lyrics' clock; tick(t) gets the lyrics time while playing
function playRange(ss, from, to, { rate = 1, tick = null, done = null } = {}) {
  if (!player) return;
  clearInterval(timer);
  onTick = tick;
  try { player.setPlaybackRate(rate); } catch {}
  player.seekTo(Math.max(0, from + ss.offset), true);
  player.playVideo();
  // iPhone: until the video was started once by a tap inside it, a play from the
  // app may be ignored. Say so instead of staying silent.
  setTimeout(() => {
    if (timer && player.getPlayerState?.() !== 1 && player.getPlayerState?.() !== 3)
      C.toast("👆 לחץ פעם אחת על ▶ בתוך הסרטון למעלה. אחרי זה הכפתורים כאן יעבדו", "big");
  }, 1800);
  timer = setInterval(() => {
    const t = (player.getCurrentTime?.() || 0) - ss.offset;
    onTick?.(t);
    if (t >= to - 0.05) { stop(); onTick?.(-1); done?.(); }
  }, 80);
}

// ---------------------------------------------------------------- lyrics
async function lyrics(pack) {
  const key = `palabras:lrc:${pack.lrclib}`;
  let lrc = localStorage.getItem(key);
  if (!lrc) {
    const r = await fetch(S.LRCLIB + pack.lrclib);
    if (!r.ok) throw new Error(`lrclib ${r.status}`);
    lrc = (await r.json()).syncedLyrics || "";
    if (!lrc) throw new Error("no synced lyrics");
    try { localStorage.setItem(key, lrc); } catch {}
  }
  const { lines, matches } = S.joinLines(S.parseLrc(lrc, pack.duration), pack);
  return { lines, matches, verses: S.versesOf(pack, lines) };
}

// Word by word: each Spanish word with its meaning right under it.
function wordByWord(pack, text) {
  return `<div class="wbw" dir="ltr">${S.tokens(text).filter((t) => t.w).map((t) => {
    const g = S.gloss(pack, t.w, lang());
    const meaning = g && !g.text.startsWith("(") ? g.text : "";
    return `<span class="ch"><b>${C.esc(t.w.replace(/^[¿¡(]+|[?!,.)]+$/g, ""))}</b>${meaning ? `<small dir="auto">${C.esc(meaning)}</small>` : ""}</span>`;
  }).join("")}</div>`;
}
const lineDetail = (pack, l, withTr) => `${withTr ? "" : `<div class="tr">${C.esc(tr(l))}</div>`}${wordByWord(pack, l.text)}`;

// lyrics list; tap a line to open its translation and the meaning of each word
function karaoke(lines, withTr) {
  return `<p class="muted small tap-hint">👆 לחיצה על שורה פותחת תרגום ומילה־מילה</p>
    <div class="karaoke">${lines.map((l) => `<div class="kl" data-i="${l.i}"><div class="es" dir="ltr">${C.esc(l.text)}</div>
    ${withTr ? `<div class="tr">${C.esc(tr(l))}</div>` : ""}<div class="kl-more"></div></div>`).join("")}</div>`;
}
function bindLines(pack, withTr) {
  C.$app.querySelectorAll(".kl").forEach((el) => el.onclick = () => {
    const more = el.querySelector(".kl-more");
    const open = !el.classList.contains("open");
    el.classList.toggle("open", open);
    more.innerHTML = open ? lineDetail(pack, cur.lines[Number(el.dataset.i)], withTr) : "";
  });
}
function highlighter(lines) {
  return (t) => {
    const cur = lines.find((l) => t >= l.t && t < l.end);
    C.$app.querySelectorAll(".kl").forEach((el) => el.classList.toggle("now", !!cur && Number(el.dataset.i) === cur.i));
    const el = cur && C.$app.querySelector(`.kl[data-i="${cur.i}"]`);
    if (el && el.dataset.seen !== "1") { el.dataset.seen = "1"; el.scrollIntoView({ block: "center", behavior: "smooth" }); }
  };
}

// ---------------------------------------------------------------- list & import
let library = null;
async function loadLibrary() {
  try { const r = await fetch("data/songs/index.json", { cache: "no-cache" }); library = r.ok ? await r.json() : []; }
  catch { library ??= []; }
}

async function addFromLibrary(entry) {
  const word = C.state.songKey;
  try {
    const r = await fetch(`data/songs/${entry.file}`);
    if (!r.ok) throw new Error("fetch");
    const pack = await S.open(new Uint8Array(await r.arrayBuffer()), word);
    packs()[pack.id] = pack;
    S.songState(C.state, pack.id);
    C.save();
    open(pack.id);
  } catch (e) {
    if (e.message === "wrong key") { delete C.state.songKey; C.save(); C.toast("מילת הגישה לא נכונה. נסה שוב", "big"); list(); }
    else C.toast("לא הצלחתי להוריד את השיר. בדוק חיבור לאינטרנט");
  }
}

export async function list() {
  hide();
  if (!library) { C.h(`<div class="card" data-song-page><p class="muted">טוען שירים…</p></div>`); await loadLibrary(); }
  const ps = Object.values(packs());
  const more = (library || []).filter((e) => !packs()[e.id]);
  const keyBox = more.length && !C.state.songKey ? `<div class="key-box"><p>כדי לפתוח את השירים, הקלד פעם אחת את <b>מילת הגישה</b> שקיבלת ממני בצ'אט:</p>
      <input id="song-key" class="type-in" dir="ltr" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" placeholder="מילת גישה">
      <button class="btn primary" id="key-save">שמור</button></div>` : "";
  C.h(`<div class="card" data-song-page style="text-align:start"><h2>🎵 שירים</h2>
      <p class="muted">לומדים שיר שלם, בית אחרי בית, ואז תרגול ומבחן. המילים בדרך.</p>
      ${ps.length ? ps.map((p) => {
        const ss = S.songState(C.state, p.id), n = S.nextVerse(ss, p.verses.length);
        const status = ss.best != null ? `🏁 מבחן: ${ss.best}%` : n >= p.verses.length ? "📝 מוכן לתרגול" : `בית ${n + 1} מתוך ${p.verses.length}`;
        return `<button class="btn song-row" data-song="${C.esc(p.id)}"><b>${C.esc(p.title)}</b><small>${C.esc(p.artist)} · ${status}</small></button>`;
      }).join("") : more.length ? "" : `<p>עוד אין שירים. בחר שיר ותבקש ממני בצ'אט.</p>`}
      ${more.length ? `<div class="kind">${ps.length ? "עוד שירים" : "שירים שמחכים לך"}</div>${keyBox}
        ${more.map((e) => `<button class="btn song-row" data-lib="${C.esc(e.id)}" ${C.state.songKey ? "" : "disabled"}><b>${C.esc(e.title)}</b>
          <small>${C.esc(e.artist)} · ${e.verses} בתים · ▶ להתחיל</small></button>`).join("")}` : ""}
    </div>
    <details class="card paste-restore" data-song-page><summary class="btn ghost">➕ הוספת שיר עם קוד</summary>
      <textarea id="song-code" rows="4" dir="ltr" placeholder="PALABRAS-SONG1:..." autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false"></textarea>
      <button class="btn primary" id="add-song">הוסף</button></details>
    <div class="actions"><button class="btn ghost" id="back">חזרה</button></div>`);
  C.$app.querySelectorAll("[data-song]").forEach((b) => b.onclick = () => open(b.dataset.song));
  C.$app.querySelectorAll("[data-lib]").forEach((b) => b.onclick = () => addFromLibrary(library.find((e) => e.id === b.dataset.lib)));
  C.$("#key-save")?.addEventListener("click", () => {
    const k = S.normKey(C.$("#song-key").value);
    if (!k) return;
    C.state.songKey = k; C.save(); list();
  });
  C.$("#back").onclick = C.home;
  C.$("#add-song").onclick = async () => {
    try {
      const pack = await S.decodePack(C.$("#song-code").value);
      packs()[pack.id] = pack;
      S.songState(C.state, pack.id);
      C.save();
      C.toast(`🎵 ${pack.title} נוסף`);
      open(pack.id);
    } catch (e) {
      const n = C.$("#song-code").value.replace(/\s+/g, "").length;
      C.toast(n < 100 ? "הקוד לא הודבק. העתק אותו שוב" : `הקוד לא נפתח (${n} תווים · ${e.message})`, "big");
    }
  };
}

// ---------------------------------------------------------------- song home
let cur = null;   // { pack, ss, lines, verses }
export async function open(id) {
  const pack = packs()[id];
  if (!pack) return list();
  const ss = S.songState(C.state, id);
  C.h(`<div class="card" data-song-page><p class="muted">טוען את מילות השיר…</p></div>`);
  try {
    cur = { pack, ss, ...(await lyrics(pack)) };
  } catch {
    return C.h(`<div class="card" data-song-page><h2>אין חיבור</h2><p class="muted">צריך אינטרנט כדי לטעון את מילות השיר בפעם הראשונה.</p>
      <div class="actions"><button class="btn" id="back">חזרה</button></div></div>`), (C.$("#back").onclick = list);
  }
  if (!ss.yt) return setup();
  songHome();
}

function songHome() {
  const { pack, ss, verses, matches } = cur;
  const n = S.nextVerse(ss, verses.length), all = n >= verses.length;
  ensurePlayer(ss.yt).catch(() => C.toast("לא הצלחתי לטעון את יוטיוב"));
  stop();
  C.h(`<div class="card" data-song-page style="text-align:start">
      <h2>${C.esc(pack.title)}</h2><p class="muted">${C.esc(pack.artist)}</p>
      ${matches ? "" : `<p class="banner bad">מילות השיר במאגר השתנו מאז שהוכן התרגום. ייתכן שחלק מהשורות לא יתאימו.</p>`}
      <div class="verses">${verses.map((v) => `<button class="verse ${ss.done[v.n] ? "done" : v.n === n ? "next" : ""}" data-v="${v.n}">
        <span>${ss.done[v.n] ? "✓" : v.n === n ? "▶" : v.n + 1}</span><b>${C.esc(v.title)}</b><small>${v.lines.length} שורות</small></button>`).join("")}</div>
      ${all
        ? `<div class="actions"><button class="btn primary" id="practice">📝 תרגול על כל השיר</button>
           <button class="btn ${ss.practiced ? "primary" : ""}" id="test">🏁 מבחן${ss.best != null ? ` · הכי טוב: ${ss.best}%` : ""}</button></div>`
        : `<div class="actions"><button class="btn primary" id="go">▶ ${n === 0 ? "להתחיל" : "להמשיך"}: ${C.esc(verses[n].title)}</button></div>
           <p class="muted small center">בית אחד ביום זה קצב מצוין. התרגול והמבחן נפתחים אחרי כל הבתים.</p>`}
      <div class="row"><span>תרגום</span><span class="seg">
        <button class="${lang() === "he" ? "on" : ""}" data-lang="he">עברית</button><button class="${lang() === "en" ? "on" : ""}" data-lang="en">English</button></span></div>
      <div class="actions"><button class="btn ghost small" id="relink">🎬 החלפת סרטון / תזמון</button>
        <button class="btn ghost" id="back">חזרה לשירים</button></div></div>`);
  C.$app.querySelectorAll("[data-v]").forEach((b) => b.onclick = () => {
    const v = Number(b.dataset.v);
    if (v > n) return C.toast("קודם הבתים שלפניו 🙂");
    verse(v);
  });
  C.$app.querySelectorAll("[data-lang]").forEach((b) => b.onclick = () => { C.state.settings.songLang = b.dataset.lang; C.save(); songHome(); });
  C.$("#go")?.addEventListener("click", () => verse(n));
  C.$("#practice")?.addEventListener("click", () => quiz(false));
  C.$("#test")?.addEventListener("click", () => {
    if (!ss.practiced && !confirm("עוד לא תרגלת. לגשת למבחן בכל זאת?")) return;
    quiz(true);
  });
  C.$("#relink").onclick = setup;
  C.$("#back").onclick = list;
}

// ---------------------------------------------------------------- setup: video + timing
function setup() {
  const { pack, ss } = cur;
  hide();
  const q = encodeURIComponent(`${pack.yt_query || `${pack.artist} ${pack.title}`} official audio`);
  C.h(`<div class="card" data-song-page style="text-align:start"><h2>🎬 חיבור לסרטון</h2>
      <ol class="steps">
        <li><a class="btn" href="https://www.youtube.com/results?search_query=${q}" target="_blank" rel="noopener">חיפוש ביוטיוב</a>
          <small>עדיף סרטון "Official Audio" או "Lyrics": בהם השיר מתחיל בלי פתיח.</small></li>
        <li>בסרטון: <b>Share</b> ← <b>Copy link</b>, ואז חוזרים לכאן.</li>
        <li><input id="yt-link" dir="ltr" class="type-in" placeholder="https://youtu.be/…" value="${C.esc(ss.yt ? `https://youtu.be/${ss.yt}` : "")}">
          <button class="btn primary" id="yt-save">שמור והמשך</button></li>
      </ol></div>
    <div class="actions"><button class="btn ghost" id="back">חזרה</button></div>`);
  C.$("#back").onclick = () => ss.yt ? songHome() : list();
  C.$("#yt-save").onclick = () => {
    const id = S.youtubeId(C.$("#yt-link").value);
    if (!id) return C.toast("זה לא נראה כמו קישור של יוטיוב");
    ss.yt = id; C.save();
    timing();
  };
}

function timing() {
  const { ss, lines } = cur;
  const probe = lines.find((l) => /[a-zñ]{4}/i.test(l.text) && !/^(oh|you're)/i.test(l.text)) || lines[0];
  ensurePlayer(ss.yt).catch(() => C.toast("לא הצלחתי לטעון את יוטיוב"));
  C.h(`<div class="card" data-song-page><h2>⏱️ בדיקת תזמון</h2>
      <p class="muted">לחץ ▶ והקשב: האם השורה הזו מתחילה בדיוק כשהקטע מתחיל?</p>
      <div class="es-sentence" dir="ltr">${C.esc(probe.text)}</div>
      <div class="actions"><button class="btn" id="play">▶ נגן את השורה</button></div>
      <div class="actions two"><button class="btn" id="later">השירה מתחילה מאוחר יותר</button><button class="btn" id="earlier">השירה כבר באמצע</button></div>
      <p class="muted small" id="off">כיוון: ${ss.offset.toFixed(1)} שנ׳</p>
      <div class="actions"><button class="btn primary" id="ok">מתאים ✓</button></div></div>`);
  const play = () => ensurePlayer(ss.yt).then(() => playRange(ss, probe.t, probe.end));
  C.$("#play").onclick = play;
  const nudge = (d) => { ss.offset = Math.round((ss.offset + d) * 10) / 10; C.$("#off").textContent = `כיוון: ${ss.offset.toFixed(1)} שנ׳`; C.save(); play(); };
  C.$("#later").onclick = () => nudge(+0.5);
  C.$("#earlier").onclick = () => nudge(-0.5);
  C.$("#ok").onclick = () => { C.save(); songHome(); };
}

// ---------------------------------------------------------------- learning a verse
// listen → key words → line by line (hear, try, translation, hear again and sing)
// → the whole verse with the words, singing along. A review verse (a chorus heard
// before) skips the line-by-line part. From the second verse on, the day starts with
// the previous verse once more.
// Drag a card sideways like a swipe card: left = next, right = back.
function swipeNav(el, { next, prev }) {
  let x0 = null, y0 = 0, dx = 0, id = null, horiz = null;
  el.addEventListener("pointerdown", (e) => {
    if (e.target.closest("button")) return;
    x0 = e.clientX; y0 = e.clientY; dx = 0; id = e.pointerId; horiz = null;
    el.style.transition = "none";
  });
  el.addEventListener("pointermove", (e) => {
    if (x0 === null || e.pointerId !== id) return;
    dx = e.clientX - x0;
    const dy = e.clientY - y0;
    if (horiz === null && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) horiz = Math.abs(dx) > Math.abs(dy);
    if (!horiz) return;
    el.dataset.dragged = "1";
    el.style.transform = `translateX(${dx}px) rotate(${dx / 30}deg)`;
  });
  const end = () => {
    if (x0 === null) return;
    x0 = null;
    setTimeout(() => delete el.dataset.dragged, 0);
    const go = horiz && (dx < -80 ? next : dx > 80 ? prev : null);
    el.style.transition = "transform .25s ease-out";
    if (!go) { el.style.transform = ""; return; }
    el.style.transform = `translateX(${dx < 0 ? -130 : 130}vw) rotate(${dx < 0 ? -12 : 12}deg)`;
    navigator.vibrate?.(10);
    setTimeout(go, 180);
  };
  el.addEventListener("pointerup", end);
  el.addEventListener("pointercancel", end);
}

function verse(n, step = null, enter = "") {
  const { pack, ss, verses } = cur;
  const v = verses[n];
  step ??= n > 0 && ss.done[n - 1] && !ss.done[n] ? "warm" : "listen";
  stop();
  const top = (label) => `<div class="song-top">${menuBtn()}<div class="kind">${C.esc(v.title)} · ${label}</div></div>`;
  const next = (s) => () => verse(n, s);
  if (step === "warm") {
    const pv = verses[n - 1];
    C.h(`<div class="card" data-song-page>${top("חימום")}<h2>נזכרים בבית הקודם</h2>${karaoke(pv.lines, true)}</div>
      <div class="actions"><button class="btn primary" id="play">▶ לשמוע ולשיר</button><button class="btn ghost" id="next">דלג ←</button></div>`);
    bindLines(pack, true);
    C.$("#play").onclick = () => playRange(ss, pv.start, pv.end, { tick: highlighter(pv.lines) });
    C.$("#next").onclick = next("listen");
    return;
  }
  if (step === "listen") {
    C.h(`<div class="card" data-song-page>${top("האזנה")}<h2>קודם רק מקשיבים 🎧</h2>
        <p class="muted">עקוב אחרי המילים בספרדית. לא צריך להבין הכול.</p>${karaoke(v.lines, false)}</div>
      <div class="actions"><button class="btn primary" id="play">▶ לשמוע את הבית</button><button class="btn" id="next">המשך ←</button></div>`);
    bindLines(pack, false);
    C.$("#play").onclick = () => playRange(ss, v.start, v.end, { tick: highlighter(v.lines) });
    C.$("#next").onclick = next(v.review ? "sing" : v.words.length ? "words" : "line0");
    return;
  }
  if (step === "words") {
    C.h(`<div class="card" data-song-page style="text-align:start">${top("מילים")}<h2>מילים שיעזרו להבין</h2>
        <div class="song-words">${v.words.map((w) => { const g = S.gloss(pack, w, lang());
          return `<div class="row"><b dir="ltr">${C.esc(w)}</b><span>${C.esc(g?.text || "")}${g?.note ? `<small>${C.esc(g.note)}</small>` : ""}</span></div>`; }).join("")}</div></div>
      <div class="actions"><button class="btn primary" id="next">לשורה הראשונה ←</button></div>`);
    C.$("#next").onclick = next("line0");
    return;
  }
  if (step.startsWith("line")) {
    const [i, shown] = [Number(step.slice(4).replace("t", "")), step.endsWith("t")];
    const l = v.lines[i];
    const vocal = l.he.startsWith("(");
    const last = i === v.lines.length - 1;
    C.h(`<div class="card line-card ${enter}" data-song-page id="lcard">${top(`שורה ${i + 1}/${v.lines.length}`)}
        <div class="progress"><div style="width:${(i + (shown ? 1 : 0.5)) / v.lines.length * 100}%"></div></div>
        <div class="es-sentence song-line" dir="ltr" id="sline">${C.esc(l.text)}</div>
        ${shown || vocal ? `<div class="tr big-tr">${C.esc(tr(l))}</div>${vocal ? "" : wordByWord(pack, l.text)}<p class="muted">🎤 עכשיו תשמע שוב ותחזור אחריה בקול, או תשיר איתה.</p>`
          : `<p class="muted">מה הבנת? נסה לבד, ואז תבדוק (או לחץ על השורה).</p>`}</div>
      <div class="actions two"><button class="btn" id="again">🔁 שוב</button><button class="btn" id="slow">🐢 לאט</button></div>
      <div class="actions">${shown || vocal
        ? `<button class="btn primary" id="next">${last ? "לשיר את כל הבית ←" : "השורה הבאה ←"}</button>`
        : `<button class="btn primary" id="show">הצג תרגום</button>`}</div>
      <p class="muted small center swipe-hint">⬅ החלק שמאלה לשורה הבאה · ימינה לחזור ➡</p>`);
    if (!shown && !vocal) C.$("#sline").onclick = () => { if (!C.$("#lcard").dataset.dragged) verse(n, `line${i}t`); };
    const goNext = () => verse(n, last ? "sing" : `line${i + 1}`, "enter-next");
    swipeNav(C.$("#lcard"), { next: goNext, prev: i > 0 ? () => verse(n, `line${i - 1}t`, "enter-prev") : null });
    const play = (rate = 1) => playRange(ss, l.t, l.end, { rate });
    C.$("#again").onclick = () => play();
    C.$("#slow").onclick = () => play(0.75);
    C.$("#show")?.addEventListener("click", () => verse(n, `line${i}t`));
    C.$("#next")?.addEventListener("click", goNext);
    play();   // each line plays as it appears (always right after a tap, so iOS allows it)
    return;
  }
  if (step === "sing") {
    C.h(`<div class="card" data-song-page>${top("שרים")}<h2>עכשיו כל הבית, ושרים יחד 🎤</h2>${karaoke(v.lines, true)}</div>
      <div class="actions"><button class="btn primary" id="play">▶ שרים יחד</button><button class="btn good" id="done">סיימתי את הבית ✓</button></div>`);
    bindLines(pack, true);
    C.$("#play").onclick = () => playRange(ss, v.start, v.end, { tick: highlighter(v.lines) });
    C.$("#done").onclick = () => {
      stop();
      const first = !ss.done[n];
      ss.done[n] = true;
      if (first) { C.recordStudy(); C.award({ kind: "song", rating: "verse" }); }
      C.save();
      const all = S.allDone(ss, verses.length);
      C.sound("goal"); C.confetti();
      C.toast(all ? "🎉 למדת את כל השיר! עכשיו תרגול" : `✓ ${v.title} · נתראה מחר בבית הבא?`, "big");
      songHome();
    };
  }
}

// ---------------------------------------------------------------- practice & test
let Q = null;
function quiz(test) {
  const { pack, lines } = cur;
  Q = { test, qs: S.buildPractice(pack, lines, { test, lang: lang() }), i: 0, right: 0 };
  question();
}

const KIND = { cloze: "השלם את המילה החסרה", line: "מה פירוש השורה?", word: "מה פירוש המילה?", about: "שאלה על השיר" };
function question() {
  const { pack, ss, lines } = cur;
  const q = Q.qs[Q.i];
  const line = q.line != null ? lines[q.line] : null;
  const prompt = q.kind === "cloze" ? `<div class="es-sentence" dir="ltr">${C.esc(q.prompt)}</div>`
    : q.kind === "line" ? `<div class="es-sentence" dir="ltr">${C.esc(q.prompt)}</div>`
    : q.kind === "word" ? `<div class="es xl" dir="ltr">${C.esc(q.prompt)}</div>` : `<div class="he">${C.esc(q.prompt)}</div>`;
  const ltr = q.kind === "cloze";
  C.h(`<div class="progress"><div style="width:${Q.i / Q.qs.length * 100}%"></div></div>
    <div class="card" data-song-page><div class="song-top">${menuBtn("quiz")}<div class="kind">${Q.test ? "🏁 מבחן" : "📝 תרגול"} · ${Q.i + 1}/${Q.qs.length} · ${KIND[q.kind]}</div></div>${prompt}
      <div class="hint-slot"></div>
      <div class="actions two">${line ? `<button class="btn ghost small" id="hear">▶ לשמוע</button>` : ""}
        ${!Q.test && q.kind === "cloze" ? `<button class="btn ghost small" id="hint">💡 רמז</button>` : ""}</div></div>
    <div class="actions">${q.options.map((o, k) => `<button class="btn opt" data-k="${k}" ${ltr ? 'dir="ltr"' : ""}>${C.esc(o)}</button>`).join("")}</div>`);
  if (line) ensurePlayer(ss.yt).catch(() => {});
  C.$("#hear")?.addEventListener("click", () => playRange(ss, line.t, line.end));
  C.$("#hint")?.addEventListener("click", (e) => {
    C.$app.querySelector(".hint-slot").innerHTML = `<div class="tr">💡 ${C.esc(lang() === "en" ? q.hintEn : q.hint)}</div>`;
    e.target.remove();
  });
  C.$app.querySelectorAll(".opt").forEach((b) => b.onclick = () => pick(q, b));
}

function pick(q, btn) {
  const { ss, lines } = cur;
  const given = q.options[btn.dataset.k], ok = S.isRight(q, given);
  if (ok) Q.right++;
  C.$app.querySelectorAll(".opt").forEach((b) => { b.disabled = true; if (q.options[b.dataset.k] === q.answer) b.classList.add("right"); });
  if (!ok) btn.classList.add("wrong");
  C.sound(ok ? "good" : "again");
  C.award({ kind: "song", rating: ok ? "ok" : "miss" });
  const line = q.line != null ? lines[q.line] : null;
  const explain = !Q.test && line ? `<div class="tr">${C.esc(tr(line))}</div>` : "";
  C.$app.insertAdjacentHTML("beforeend", `<div class="banner ${ok ? "ok" : "bad"}">${ok ? "נכון! ✓" : `התשובה: <b ${q.kind === "cloze" ? 'dir="ltr"' : ""}>${C.esc(q.answer)}</b>`}${explain}</div>
    <div class="actions"><button class="btn primary" id="nextq">${Q.i + 1 < Q.qs.length ? "הבא" : "לתוצאות"}</button></div>`);
  if (line && q.kind === "cloze") playRange(ss, line.t, line.end);
  C.$("#nextq").onclick = () => { Q.i++; Q.i < Q.qs.length ? question() : finish(); };
}

function finish() {
  const { ss } = cur;
  stop();
  const pct = Math.round(Q.right / Q.qs.length * 100);
  C.recordStudy();
  if (Q.test) { ss.best = Math.max(ss.best ?? 0, pct); ss.tests = (ss.tests || 0) + 1; } else ss.practiced = true;
  C.save();
  if (pct >= 80) { C.sound("goal"); C.confetti(); }
  C.h(`<div class="card" data-song-page><h2>${Q.test ? "🏁 תוצאת המבחן" : "📝 סוף התרגול"}</h2>
      <div class="big">${pct}%</div><p class="muted">${Q.right} מתוך ${Q.qs.length} נכון</p>
      <p>${pct >= 90 ? "וואו, אתה יודע את השיר! 🎤" : pct >= 70 ? "יפה מאוד! עוד סיבוב ואתה שם." : "כדאי לעבור שוב על הבתים ולתרגל."}</p></div>
    <div class="actions">${Q.test ? "" : `<button class="btn primary" id="test">🏁 למבחן</button>`}
      <button class="btn" id="again">${Q.test ? "מבחן נוסף" : "תרגול נוסף"}</button><button class="btn ghost" id="home">לשיר</button></div>`);
  C.$("#test")?.addEventListener("click", () => quiz(true));
  C.$("#again").onclick = () => quiz(Q.test);
  C.$("#home").onclick = songHome;
}
