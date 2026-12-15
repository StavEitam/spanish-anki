"""Build the deck.  Usage:  python -m vocab.build [--fetch] [--now EPOCH]

Steps: sources -> lemmas -> sentences -> worklist/pending -> notes -> .apkg
Outputs
  dist/spanish-vocab.apkg     the deck
  dist/deck_hash.txt          content fingerprint (the Action releases when it changes)
  data/build/worklist.json    words that need Hebrew + mnemonics, with grounding
  data/build/pending.json     deck words still missing from the cache
  data/build/lemmas.tsv       the full ranked lemma list (for placement / review)
  data/state/*.json           manifest + sticky sentence choices (committed)
"""
from __future__ import annotations

import argparse
import hashlib
import html
import json
import re
import time
from pathlib import Path

from . import cache as cache_mod
from .config import Config
from .deck import Manifest, NoteSpec, guid_cloze, guid_vocab, write_package, TEMPLATE_VERSION_TS
from .lemmatize import Lemma, lemmatize, load_overrides, read_frequency
from .lexicon import Lexicon, article
from .sentences import Sentence, SentenceIndex, cloze_text

POS_HE = {"noun": "noun · שם עצם", "verb": "verb · פועל", "adj": "adj · תואר", "adv": "adv · תואר פועל",
          "pron": "pron · כינוי", "prep": "prep · מילת יחס", "conj": "conj · מילת חיבור",
          "intj": "intj · מילת קריאה", "det": "det · מיידע/כמת", "num": "num · מספר",
          "contraction": "contraction · צירוף", "particle": "particle", "phrase": "phrase · ביטוי"}


def _read_known(p: Path) -> set[str]:
    if not p.exists():
        return set()
    return {l.strip().lower() for l in p.read_text(encoding="utf-8").splitlines()
            if l.strip() and not l.startswith("#")}


def select_range(lemmas: list[Lemma], start_rank: int, known: set[str], n: int) -> list[Lemma]:
    return [l for l in lemmas if l.rank >= start_rank and l.lemma not in known][:n]


SENTENCE_HE: dict[int, str] = {}   # data/cache/sentences.yaml "he", loaded in run()


def _load_sentence_fixes(path: Path) -> tuple[set[int], dict[int, str]]:
    """Sentence-level corrections, independent of any one word: ids never to use
    (wrong sense, a name, unsuitable) and Hebrew translations Claude wrote."""
    if not path.exists():
        return set(), {}
    import yaml
    d = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
    return {int(i) for i in d.get("avoid") or []}, {int(k): str(v) for k, v in (d.get("he") or {}).items()}


def _translation(s: Sentence, entry) -> tuple[str, str]:
    """(text, source-label) — Claude's Hebrew wins, then Tatoeba Hebrew, then English."""
    if entry and s.id in entry.sentence_he:
        return entry.sentence_he[s.id], "he-claude"
    if s.id in SENTENCE_HE:
        return SENTENCE_HE[s.id], "he-claude"
    if s.he_direct:
        return s.he_direct[0], "he"
    if s.he_indirect:
        return s.he_indirect[0], "he-via-en"
    return (s.en[0] if s.en else ""), "en"


_PAREN = re.compile(r"\s*\([^)]*\)")


def english_gloss(lex: Lexicon, lemma: str, pos: str, override: str = "") -> str:
    """Short English meaning from Wiktionary (first glosses of the card's POS)."""
    if override:
        return override
    info = lex.get(lemma)
    if not info or not info.glosses:
        return ""
    gl = info.glosses.get(pos) or next(iter(info.glosses.values()))
    parts, seen = [], set()
    for g in gl:
        for piece in re.split(r"[;,]", _PAREN.sub("", g)):
            piece = piece.strip(" ,:.")
            # keep short dictionary-style meanings, skip usage explanations
            if not piece or len(piece) > 28 or piece[0].isupper() or piece.lower() in seen:
                continue
            seen.add(piece.lower())
            parts.append(piece)
            if len(parts) == 3:
                return "; ".join(parts)
    return "; ".join(parts)


def _bold(text: str, forms: set[str]) -> str:
    return re.sub(r"[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]+",
                  lambda m: f"<b>{m.group(0)}</b>" if m.group(0).lower() in forms else m.group(0),
                  html.escape(text))


def _tr_html(text: str, src: str) -> str:
    if src == "en":
        return f'<span dir="ltr">{html.escape(text)}</span>'
    return html.escape(text)


def run(cfg: Config, fetch: bool = False, now: int | None = None, use_spacy: bool = True) -> dict:
    now = now or int(time.time())
    P = cfg.paths
    if fetch:
        from .sources import fetch_all
        fetch_all(cfg)

    print("Loading Wiktionary / Tatoeba")
    lex = Lexicon.load(P.downloads / "wiktionary_es.jsonl.gz")
    idx = SentenceIndex.load(P.downloads, cfg.sentence_min_words, cfg.sentence_max_words)
    freq = read_frequency(P.downloads / "es_50k.txt", cfg.frequency_top_n)
    lem = lemmatize(freq, lex, load_overrides(P.data / "lemma_overrides.yaml"),
                    idx.capitalization_ratio(), use_spacy=use_spacy)
    rank = {l.lemma: l.rank for l in lem.lemmas}
    idx.attach_lemmas(lem.form_to_lemma, rank, lem.ambiguous)
    forms_of = {l.lemma: {f for f in l.forms if f not in lem.ambiguous} | {l.lemma} for l in lem.lemmas}

    entries = cache_mod.load(P.cache_dir / "entries.json")
    avoid_all, he_fix = _load_sentence_fixes(P.cache_dir / "sentences.yaml")
    SENTENCE_HE.clear()
    SENTENCE_HE.update(he_fix)
    known = _read_known(P.data / "known_words.txt")
    in_deck = select_range(lem.lemmas, cfg.start_rank, known, cfg.deck_size)
    lookahead = select_range(lem.lemmas, cfg.start_rank, known, cfg.deck_size + cfg.batch_size)
    deck_names = {l.lemma for l in in_deck}

    sticky_path = P.state / "sentences.json"
    sticky = json.loads(sticky_path.read_text()) if sticky_path.exists() else {}

    # ---- worklist (input for the next Claude session) ----------------------
    worklist = []
    for l in lookahead:
        if l.lemma in entries:
            continue
        info = lex.get(l.lemma)
        ch = idx.choose(l.lemma, l.rank, 3)
        cands = [idx.sentences[i] for i in [ch["example"], *ch["clozes"]] if i]
        worklist.append({
            "lemma": l.lemma, "rank": l.rank, "in_deck": l.lemma in deck_names,
            "pos_guess": l.pos, "gender": info.gender if info else None,
            "glosses_en": info.glosses if info else {},
            "forms": l.forms[:8],
            "sentences": [{"id": s.id, "es": s.text, "he": s.he, "he_source": s.he_source,
                           "en": s.en[0] if s.en else None} for s in cands],
        })
    pending = [w["lemma"] for w in worklist if w["in_deck"]]

    # ---- notes --------------------------------------------------------------
    # The Anki deck covers config's range; the web app gets every word we have
    # content for, because each web user starts at their own level.
    notes: list[NoteSpec] = []
    web_words: list[dict] = []
    conj: dict[str, dict] = {}
    deck_names_set = {l.lemma for l in in_deck}
    # small related lessons (frequency-first stages of 50, themed lessons of ~8)
    from .lessons import Topics, build_lessons
    topics = Topics.load(P.data / "topics.yaml")
    for lemma, e in entries.items():        # a batch may give a word its theme directly
        if e.theme in topics.title:
            topics.theme_of.setdefault(lemma, e.theme)
    lessons = build_lessons([(l.lemma, l.rank) for l in lem.lemmas if l.lemma in entries], topics)
    lesson_of = {w: (k, L) for k, L in enumerate(lessons) for w in L.words}
    def _due(lemma: str, rank: int) -> int:
        """New-card order in Anki: lesson by lesson, then by rank."""
        k, L = lesson_of.get(lemma, (len(lessons), None))
        return k * 1000 + (L.words.index(lemma) * 10 if L else rank % 1000)
    for l in lem.lemmas:
        e = entries.get(l.lemma)
        if not e:
            continue
        ch = idx.choose(l.lemma, l.rank, cfg.max_clozes_per_word, sticky.get(l.lemma),
                        avoid=set(e.avoid_sentences) | avoid_all, forced_example=e.example_id)
        sticky[l.lemma] = ch
        band = (l.rank - 1) // 100 * 100 + 1
        tags = [f"freq::{band:05d}-{band + 99:05d}", f"pos::{e.pos}"]
        if l.lemma in lesson_of:
            L = lesson_of[l.lemma][1]
            tags.append(f"lesson::{L.id}")
            if L.theme != "mixed":
                tags.append(f"theme::{L.theme}")
        forms = forms_of.get(l.lemma, {l.lemma})

        ex_html = ex_tr = ""
        src = ["Wiktionary"]
        if ch["example"]:
            s = idx.sentences[ch["example"]]
            tr, trsrc = _translation(s, e)
            ex_html, ex_tr = _bold(s.text, forms), _tr_html(tr, trsrc)
            src.append(f"Tatoeba #{s.id}" + (" · תרגום: Claude" if trsrc == "he-claude" else ""))
        mn = (e.mnemonics + ["", "", ""])[:3]
        en = english_gloss(lex, l.lemma, e.pos, e.en)
        web = {"lemma": l.lemma, "rank": l.rank, "pos": e.pos, "he": e.he, "note": e.he_note,
               "en": en, "mnemonics_en": e.mnemonics_en,
               "mnemonics": e.mnemonics, "example": None, "clozes": [],
               "lesson": lesson_of[l.lemma][1].id if l.lemma in lesson_of else None}
        info = lex.get(l.lemma)
        if info and e.pos == "noun" and info.gender:
            web["gender"] = info.gender
            web["art"] = article(l.lemma, info.gender)
        if info and e.pos == "adj" and info.feminine and info.feminine != l.lemma:
            web["fem"] = info.feminine
        if info and e.pos == "verb" and info.conj:
            conj[l.lemma] = info.conj
        if ch["example"]:
            s_ = idx.sentences[ch["example"]]
            tr, trsrc = _translation(s_, e)
            web["example"] = {"es": s_.text, "tr": tr, "lang": trsrc, "id": s_.id}
        web_words.append(web)
        in_anki = l.lemma in deck_names_set
        if in_anki:
            notes.append(NoteSpec(
                "vocab", guid_vocab(l.lemma),
                [l.lemma, POS_HE.get(e.pos, e.pos), html.escape(e.he), html.escape(e.he_note),
                 ex_html, ex_tr, *[html.escape(m) for m in mn],
                 "", str(l.rank), " · ".join(src),  # Audio empty -> Anki TTS fallback
                 html.escape(en) if cfg.show_english else "",
                 " · ".join(html.escape(m) for m in e.mnemonics_en) if cfg.show_english else ""],
                tags, due=_due(l.lemma, l.rank)))

        hint = _PAREN.sub("", re.split(r"[,;]", e.he)[0]).strip()
        for k, sid in enumerate(ch["clozes"]):
            s = idx.sentences[sid]
            text = cloze_text(html.escape(s.text), forms, hint)
            if not text:
                continue
            tr, trsrc = _translation(s, e)
            web["clozes"].append({"raw": cloze_text(s.text, forms), "tr": tr, "lang": trsrc, "id": sid})
            if in_anki:
                notes.append(NoteSpec(
                    "cloze", guid_cloze(l.lemma, sid),
                    [text, _tr_html(tr, trsrc), l.lemma, html.escape(e.he), str(l.rank),
                     f"Tatoeba #{sid}"],
                    tags, due=_due(l.lemma, l.rank) + 1 + k))

    # ---- write ---------------------------------------------------------------
    manifest = Manifest(P.state / "manifest.json")
    out = P.dist / "spanish-vocab.apkg"
    write_package(notes, out, manifest, now, reverse=cfg.reverse_cards)
    manifest.save()
    P.state.mkdir(parents=True, exist_ok=True)
    sticky_path.write_text(json.dumps(sticky, indent=0, sort_keys=True, ensure_ascii=False) + "\n")

    deck_hash = hashlib.sha256(json.dumps(
        [TEMPLATE_VERSION_TS, cfg.reverse_cards, cfg.show_english, sorted((n.guid, n.content_hash()) for n in notes)]
    ).encode()).hexdigest()[:16]
    (P.dist / "deck_hash.txt").write_text(deck_hash + "\n")

    from .webexport import export as web_export
    web_export(P.root / "web" / "data", web_words, lem.lemmas,
               {w for w, _ in freq}, deck_hash,
               [{"id": L.id, "stage": L.stage, "title": L.title, "words": L.words} for L in lessons],
               conj)

    P.build.mkdir(parents=True, exist_ok=True)
    (P.build / "worklist.json").write_text(json.dumps(worklist, ensure_ascii=False, indent=1) + "\n")
    (P.build / "pending.json").write_text(json.dumps(pending, ensure_ascii=False) + "\n")
    with open(P.build / "lemmas.tsv", "w", encoding="utf-8") as f:
        f.write("rank\tlemma\tpos\tcount\tforms\n")
        for l in lem.lemmas:
            f.write(f"{l.rank}\t{l.lemma}\t{l.pos or ''}\t{l.count}\t{','.join(l.forms[:10])}\n")

    summary = {
        "vocab_notes": sum(n.kind == "vocab" for n in notes),
        "cloze_notes": sum(n.kind == "cloze" for n in notes),
        "pending": len(pending), "worklist": len(worklist),
        "deck_hash": deck_hash, "lemmas": len(lem.lemmas),
    }
    print(json.dumps(summary, ensure_ascii=False))
    return summary


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--fetch", action="store_true", help="download/refresh sources first")
    ap.add_argument("--now", type=int, help="override build time (epoch seconds)")
    a = ap.parse_args()
    run(Config.load(), fetch=a.fetch, now=a.now)


if __name__ == "__main__":
    main()
