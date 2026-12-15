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
    conj: dict | None = None        # verbs: tense -> 6 persons, plus gerund/participle
    feminine: str | None = None     # adjectives: feminine singular form

    @property
    def is_lemma(self) -> bool:
        return bool(self.lemma_pos)

    @property
    def main_pos(self) -> str | None:
        if not self.lemma_pos:
            return None
        return max(self.lemma_pos.items(), key=lambda kv: kv[1])[0]


_FORM_TAGS = {"form-of", "alt-of"}

# Conjugation tables from the Wiktionary "forms" list (source == "conjugation").
# Each tense needs these tags; persons are matched by person + number tags.
TENSES = {
    "pres": {"indicative", "present"},
    "pret": {"indicative", "preterite"},
    "impf": {"indicative", "imperfect"},
    "fut": {"indicative", "future"},
    "cond": {"conditional"},
    "subj": {"subjunctive", "present"},
    "imp": {"imperative"},
}
PERSONS = [("first-person", "singular"), ("second-person", "singular"), ("third-person", "singular"),
           ("first-person", "plural"), ("second-person", "plural"), ("third-person", "plural")]
_CONJ_SKIP = {"vos-form", "combined-form", "imperfect-se", "negative"}


# Feminine nouns that start with a stressed a- take "el" in the singular (el agua).
_EL_FEM = {"agua", "alma", "arma", "ala", "área", "aula", "ave", "hambre", "hada", "hacha",
           "águila", "ancla", "arpa", "asma", "haba", "habla", "ama", "alba", "álgebra", "aria"}


def article(lemma: str, gender: str | None) -> str:
    """Definite article to show with a noun: el / la / el, la / los / las."""
    if gender in ("m or f", "mf"):
        return "el, la"
    if gender == "m":
        return "el"
    if gender == "f":
        return "el" if lemma in _EL_FEM or lemma.startswith(("á", "há")) else "la"
    if gender == "m pl":
        return "los"
    if gender == "f pl":
        return "las"
    return ""


def conjugation(forms: list[dict]) -> dict | None:
    rows = [(f.get("form", ""), set(f.get("tags", []))) for f in forms
            if f.get("source") == "conjugation" and f.get("form")]
    rows = [(w, t) for w, t in rows if not t & _CONJ_SKIP]
    if not rows:
        return None
    out: dict = {}
    for name, need in TENSES.items():
        cells = []
        for person, number in PERSONS:
            hit = next((w for w, t in rows if need <= t and person in t and number in t), "")
            if name == "imp" and person == "first-person" and number == "singular":
                hit = ""  # no 1st-person-singular imperative
            cells.append(hit)
        if any(cells):
            out[name] = cells
    ger = next((w for w, t in rows if t == {"gerund"}), "")
    part = next((w for w, t in rows if {"participle", "past", "masculine", "singular"} <= t), "")
    if ger:
        out["ger"] = ger
    if part:
        out["part"] = part
    return out if "pres" in out else None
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
                m = re.search(r"\b(m or f|mf|m pl|f pl|m|f)\b", exp)
                if m:
                    info.gender = m.group(1)
                    break
        if label == "verb" and info.conj is None:
            info.conj = conjugation(e.get("forms", []))
        if label == "adj" and info.feminine is None:
            info.feminine = next((f["form"] for f in e.get("forms", [])
                                  if set(f.get("tags", [])) == {"feminine"} or
                                  set(f.get("tags", [])) == {"feminine", "singular"}), None)
        for snd in e.get("sounds", []):
            url = snd.get("mp3_url")
            if url and url not in info.audio:
                info.audio.append(url)
