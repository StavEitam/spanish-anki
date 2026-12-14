"""Wiktionary (kaikki.org / wiktextract) lookup: POS, English glosses, form-of links, audio."""
from __future__ import annotations

import gzip
import json
import re
from collections import defaultdict
from dataclasses import dataclass, field
from pathlib import Path

# Parts of speech that never become vocabulary cards.
SKIP_POS = {"name", "character", "symbol", "punct", "prefix", "suffix", "infix",
            "affix", "interfix", "circumfix", "phrase", "proverb", "romanization"}
POS_LABELS = {"noun": "noun", "verb": "verb", "adj": "adj", "adv": "adv", "pron": "pron",
              "prep": "prep", "conj": "conj", "intj": "intj", "det": "det", "num": "num",
              "article": "det", "particle": "particle", "contraction": "contraction"}


@dataclass
class WordInfo:
    word: str
    lemma_pos: dict[str, int] = field(default_factory=dict)   # pos -> number of real senses
    glosses: dict[str, list[str]] = field(default_factory=dict)  # pos -> glosses
    form_of: set[str] = field(default_factory=set)             # lemmas this word inflects
    verb_form_of: set[str] = field(default_factory=set)        # ...as a verb form
    is_name: bool = False
    audio: list[str] = field(default_factory=list)              # mp3 urls
    gender: str | None = None

    @property
    def is_lemma(self) -> bool:
        return bool(self.lemma_pos)

    @property
    def main_pos(self) -> str | None:
        if not self.lemma_pos:
            return None
        return max(self.lemma_pos.items(), key=lambda kv: kv[1])[0]


_FORM_TAGS = {"form-of", "alt-of"}
_CLEAN = re.compile(r"\s+")


class Lexicon:
    def __init__(self) -> None:
        self.words: dict[str, WordInfo] = {}

    def get(self, w: str) -> WordInfo | None:
        return self.words.get(w)

    @classmethod
    def load(cls, path: Path) -> "Lexicon":
        lex = cls()
        opener = gzip.open if path.suffix == ".gz" else open
        with opener(path, "rt", encoding="utf-8") as f:
            for line in f:
                lex._add(json.loads(line))
        return lex

    @classmethod
    def from_entries(cls, entries) -> "Lexicon":
        lex = cls()
        for e in entries:
            lex._add(e)
        return lex

    def _add(self, e: dict) -> None:
        word = e.get("word", "")
        if not word or e.get("lang_code", "es") != "es":
            return
        info = self.words.setdefault(word, WordInfo(word))
        pos = e.get("pos", "")
        if pos == "name":
            info.is_name = True
            return
        if pos in SKIP_POS:
            return
        label = POS_LABELS.get(pos, pos)
        for s in e.get("senses", []):
            tags = set(s.get("tags", []))
            targets = [x.get("word") for x in s.get("form_of", []) + s.get("alt_of", []) if x.get("word")]
            if targets and tags & _FORM_TAGS:
                info.form_of.update(targets)
                if label == "verb":
                    info.verb_form_of.update(targets)
                continue
            if "form-of" in tags:  # form-of without a parsed target
                continue
            gl = s.get("glosses") or []
            if not gl:
                continue
            info.lemma_pos[label] = info.lemma_pos.get(label, 0) + 1
            g = _CLEAN.sub(" ", gl[-1]).strip()
            lst = info.glosses.setdefault(label, [])
            if g not in lst and len(lst) < 6:
                lst.append(g)
        if label == "noun" and info.gender is None:
            for t in e.get("head_templates", []):
                exp = t.get("expansion", "")
                m = re.search(r"\b(m|f|m or f|mf|m pl|f pl)\b", exp)
                if m:
                    info.gender = m.group(1)
                    break
        for snd in e.get("sounds", []):
            url = snd.get("mp3_url")
            if url and url not in info.audio:
                info.audio.append(url)
