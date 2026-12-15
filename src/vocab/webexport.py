"""Export the same content for the web app (web/data/*.json).

deck.json       one record per word that has a cache entry (all of them, not just
                config.deck_size: each web user starts at their own level)
placement.json  ranked lemma list + Spanish-looking pseudo-words for the
                adaptive Yes/No placement test
"""
from __future__ import annotations

import json
import re
from pathlib import Path

# Yes/No vocabulary test (Meara-style): pseudo-words catch over-claiming.
# Any that turn out to be real words in the frequency list are dropped at build time.
PSEUDO = ["bralento", "cospiar", "tenduro", "flamido", "presquia", "garbento", "molcer",
          "estrudar", "pindoza", "trelusa", "carfino", "vestojo", "plimar", "sordeña",
          "boncero", "dragulo", "fesquina", "lumbreto", "marzonar", "nebrisco", "olvitar",
          "pocheda", "quimbar", "rastuja", "sefrino", "tolpecer", "urdeza", "vencharo",
          "zampudo", "chirleta", "embosar", "gualdeño", "jorpiso", "lepantor", "mustoca"]

_CLOZE = re.compile(r"\{\{c1::(.+?)(?:::(.+?))?\}\}")


def _cloze_parts(text: str) -> tuple[str, str]:
    answers = [m.group(1) for m in _CLOZE.finditer(text)]
    return _CLOZE.sub("＿＿＿", text), answers[0] if answers else ""


def export(out_dir: Path, words: list[dict], lemmas, known_real: set[str], deck_hash: str,
           lessons: list[dict] | None = None, conj: dict | None = None) -> None:
    out_dir.mkdir(parents=True, exist_ok=True)
    for w in words:
        for c in w.get("clozes", []):
            c["text"], c["answer"] = _cloze_parts(c.pop("raw"))
    deck = {"version": deck_hash, "coverage": [w["rank"] for w in words], "words": words,
            "lessons": lessons or []}
    (out_dir / "deck.json").write_text(json.dumps(deck, ensure_ascii=False, separators=(",", ":")),
                                       encoding="utf-8")
    # Conjugation tables are big and only needed on demand: separate file, loaded lazily.
    (out_dir / "conj.json").write_text(json.dumps(conj or {}, ensure_ascii=False, sort_keys=True,
                                                  separators=(",", ":")), encoding="utf-8")
    total = sum(l.count for l in lemmas) or 1
    placement = {
        "lemmas": [l.lemma for l in lemmas[:6000]],
        # share of all running words in the subtitle corpus, per million, by rank:
        # lets the app say "you know the words behind X% of everyday speech"
        "share": [round(l.count / total * 1e6) for l in lemmas[:6000]],
        "pseudo": [p for p in PSEUDO if p not in known_real],
    }
    (out_dir / "placement.json").write_text(json.dumps(placement, ensure_ascii=False,
                                                       separators=(",", ":")), encoding="utf-8")
