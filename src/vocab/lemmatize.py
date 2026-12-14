"""Turn the surface-form frequency list into a ranked list of lemmas.

Decision order for each surface form:
  1. data/lemma_overrides.yaml (manual fixes; value null = drop the form)
  2. Wiktionary says the form is itself a dictionary word  -> lemma = form
  3. Wiktionary says it is an inflection of X              -> lemma = X
     (if several, prefer spaCy's guess, then the most frequent candidate)
  4. Not in Wiktionary at all                              -> dropped
     (in subtitles these are names, typos, slang, foreign words)
Names are dropped when Wiktionary only knows the word as a proper noun, or
when Tatoeba writes it capitalized mid-sentence most of the time.

Counts of all forms are summed per lemma and lemmas are sorted by that sum.
"""
from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass, field
from pathlib import Path

import yaml

from .lexicon import Lexicon

_SPACY = None


def _spacy_lemmas(words: list[str]) -> dict[str, str]:
    global _SPACY
    try:
        import spacy
    except ImportError:  # tests / minimal installs
        return {}
    if _SPACY is None:
        _SPACY = spacy.load("es_core_news_sm", disable=["parser", "ner"])
    out = {}
    for w, doc in zip(words, _SPACY.pipe(words, batch_size=1000)):
        if len(doc) == 1:
            out[w] = doc[0].lemma_.lower()
    return out


@dataclass
class Lemma:
    lemma: str
    count: int
    pos: str | None
    forms: list[str] = field(default_factory=list)
    rank: int = 0  # 1-based, after sorting


@dataclass
class LemmaResult:
    lemmas: list[Lemma]
    form_to_lemma: dict[str, str]
    dropped: list[tuple[str, str]]  # (form, reason)
    # forms that are also dictionary words of their own ("sed" = thirst / be!):
    # unsafe for picking example sentences of the lemma they were merged into
    ambiguous: set[str] = field(default_factory=set)


def read_frequency(path: Path, top_n: int) -> list[tuple[str, int]]:
    rows = []
    with open(path, encoding="utf-8") as f:
        for line in f:
            parts = line.split()
            if len(parts) != 2:
                continue
            rows.append((parts[0], int(parts[1])))
            if len(rows) >= top_n:
                break
    return rows


def load_overrides(path: Path) -> dict[str, str | None]:
    if not path.exists():
        return {}
    return yaml.safe_load(path.read_text(encoding="utf-8")) or {}


def lemmatize(freq: list[tuple[str, int]], lex: Lexicon, overrides: dict[str, str | None],
              cap_ratio: dict[str, float] | None = None, use_spacy: bool = True) -> LemmaResult:
    cap_ratio = cap_ratio or {}
    rank_of = {w: i for i, (w, _) in enumerate(freq)}
    spacy_guess = _spacy_lemmas([w for w, _ in freq]) if use_spacy else {}

    counts: dict[str, int] = defaultdict(int)
    forms: dict[str, list[str]] = defaultdict(list)
    form_to_lemma: dict[str, str] = {}
    dropped: list[tuple[str, str]] = []
    ambiguous: set[str] = set()

    for w, c in freq:
        if w in overrides:
            target = overrides[w]
            if target is None:
                dropped.append((w, "override"))
                continue
        else:
            if not w.isalpha():
                dropped.append((w, "not alphabetic"))
                continue
            info = lex.get(w)
            cap = lex.get(w.capitalize())
            if cap_ratio.get(w, 0) > 0.5 and (
                    info is None or not info.is_lemma or (cap is not None and cap.is_name)):
                dropped.append((w, "mostly capitalized in Tatoeba (name)"))
                continue
            if info is None or (not info.is_lemma and not info.form_of):
                reason = "name" if (cap and cap.is_name) or (info and info.is_name) else "not in Wiktionary"
                dropped.append((w, reason))
                continue
            # A word can be both a dictionary word and an inflection ("era" =
            # era / was). Prefer the inflection reading when its lemma is itself
            # more frequent than the word ("era"->ser) but keep the word
            # otherwise ("como" stays, "comer" is rarer).
            # Only verb inflections compete this way: "nos" (pronoun) must not
            # be swallowed by "no" just because Wiktionary lists "noes".
            more_frequent_parent = [t for t in info.verb_form_of
                                    if rank_of.get(t, 10**9) < rank_of[w]]
            # "sabes", "vamos", "puede" have interjection senses, but learners
            # need them under their verb.
            only_intj = set(info.lemma_pos) <= {"intj"}
            if info.is_lemma and not more_frequent_parent and not (only_intj and info.form_of):
                target = w
            else:
                cands = sorted(more_frequent_parent or info.form_of)
                guess = spacy_guess.get(w)
                if guess in cands:
                    target = guess
                else:
                    target = min(cands, key=lambda x: rank_of.get(x, 10**9))
        info = lex.get(w)
        if target != w and info is not None and info.is_lemma and w not in overrides:
            ambiguous.add(w)
        counts[target] += c
        forms[target].append(w)
        form_to_lemma[w] = target

    lemmas = []
    for lem, c in counts.items():
        info = lex.get(lem)
        lemmas.append(Lemma(lem, c, info.main_pos if info else None, forms[lem]))
    lemmas.sort(key=lambda l: (-l.count, l.lemma))
    for i, l in enumerate(lemmas, 1):
        l.rank = i
    return LemmaResult(lemmas, form_to_lemma, dropped, ambiguous)
