"""Tatoeba sentence index: Spanish sentences with Hebrew / English translations.

Selection for a lemma prefers, in order:
  1. sentences made of common words (difficulty = rarest lemma rank in the sentence)
  2. a direct Hebrew translation, then Hebrew via English, then English only
  3. shorter sentences
Choices are "sticky" (data/state/sentences.json) so a rebuild never swaps a
sentence you are already reviewing for another one.
"""
from __future__ import annotations

import bz2
import re
from collections import defaultdict
from dataclasses import dataclass, field
from pathlib import Path

WORD_RE = re.compile(r"[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]+")
UNKNOWN_RANK = 10**6
# Sentence content policy: everyday swearing is fine (it's how people talk),
# but nothing extreme. STRONG words block a sentence; MILD ones are allowed, at
# most one such sentence per word (example + clozes together).
STRONG = {"puta", "puto", "putas", "putos", "polla", "verga", "follar", "follamos", "chingar",
          "chingada", "zorra", "maricón", "marica", "maricones"}
MILD = {"mierda", "joder", "jodido", "jodida", "jódete", "carajo", "culo", "coño", "cabrón",
        "cabrones", "hostia", "pendejo", "pendeja", "gilipollas", "idiota", "imbécil", "maldito",
        "maldita", "diablos", "demonios"}
BLOCK_LEMMAS = {"violar", "suicidar", "follar"}


@dataclass
class Sentence:
    id: int
    text: str
    tokens: list[str]
    he_direct: list[str] = field(default_factory=list)
    he_indirect: list[str] = field(default_factory=list)
    en: list[str] = field(default_factory=list)
    difficulty: int = UNKNOWN_RANK

    @property
    def he(self) -> str | None:
        return (self.he_direct or self.he_indirect or [None])[0]

    @property
    def he_source(self) -> str | None:
        if self.he_direct:
            return "tatoeba"
        if self.he_indirect:
            return "tatoeba-via-en"
        return None


def _read_tsv(path: Path, ncols: int = 3):
    opener = bz2.open if path.suffix == ".bz2" else open
    with opener(path, "rt", encoding="utf-8") as f:
        for line in f:
            parts = line.rstrip("\n").split("\t")
            if len(parts) >= ncols:
                yield parts


def _read_links(path: Path) -> list[tuple[int, int]]:
    return [(int(a), int(b)) for a, b, *_ in _read_tsv(path, 2)]


def _read_sentences(path: Path, keep: set[int] | None = None) -> dict[int, str]:
    out = {}
    for sid, _lang, text, *_ in _read_tsv(path, 3):
        i = int(sid)
        if keep is None or i in keep:
            out[i] = text
    return out


class SentenceIndex:
    def __init__(self, sentences: dict[int, Sentence]):
        self.sentences = sentences
        self.by_lemma: dict[str, list[int]] = defaultdict(list)

    # ---- loading -------------------------------------------------------
    @classmethod
    def load(cls, d: Path, min_words: int, max_words: int) -> "SentenceIndex":
        spa = _read_sentences(d / "spa_sentences.tsv.bz2")
        sents = {}
        for i, text in spa.items():
            toks = [t.lower() for t in WORD_RE.findall(text)]
            if (min_words <= len(toks) <= max_words and not any(ch.isdigit() for ch in text)
                    and not STRONG.intersection(toks)):
                sents[i] = Sentence(i, text, toks)
        spa_heb = _read_links(d / "spa-heb_links.tsv.bz2")
        spa_eng = _read_links(d / "spa-eng_links.tsv.bz2")
        heb_eng = _read_links(d / "heb-eng_links.tsv.bz2")
        eng_ids = {e for s, e in spa_eng if s in sents}
        heb = _read_sentences(d / "heb_sentences.tsv.bz2")
        eng = _read_sentences(d / "eng_sentences.tsv.bz2", keep=eng_ids)
        eng_to_heb = defaultdict(list)
        for h, e in heb_eng:
            if h in heb:
                eng_to_heb[e].append(h)
        for s, h in spa_heb:
            if s in sents and h in heb:
                sents[s].he_direct.append(heb[h])
        for s, e in spa_eng:
            if s in sents and e in eng:
                sents[s].en.append(eng[e])
                for h in eng_to_heb.get(e, []):
                    if heb[h] not in sents[s].he_indirect:
                        sents[s].he_indirect.append(heb[h])
        # keep only sentences we can translate
        return cls({i: s for i, s in sents.items() if s.he_direct or s.he_indirect or s.en})

    # ---- analysis ------------------------------------------------------
    def capitalization_ratio(self, min_count: int = 5) -> dict[str, float]:
        """Share of mid-sentence occurrences written with a capital (names)."""
        cap = defaultdict(int)
        tot = defaultdict(int)
        for s in self.sentences.values():
            for m in WORD_RE.finditer(s.text):
                before = s.text[: m.start()].rstrip(" ¡¿\"'«(—-")
                if not before or before[-1] in ".!?:…":
                    continue  # sentence start: capital letter says nothing
                w = m.group(0)
                lw = w.lower()
                tot[lw] += 1
                if w[0].isupper():
                    cap[lw] += 1
        return {w: cap[w] / n for w, n in tot.items() if n >= min_count}

    def attach_lemmas(self, form_to_lemma: dict[str, str], lemma_rank: dict[str, int],
                      ambiguous: set[str] = frozenset()) -> None:
        self.by_lemma.clear()
        blocked = [i for i, s in self.sentences.items()
                   if any(form_to_lemma.get(t) in BLOCK_LEMMAS for t in s.tokens)]
        for i in blocked:
            del self.sentences[i]
        # An inflected form that is mostly capitalized mid-sentence is a name
        # ("Lisa" for liso): a sentence using it capitalized is no example of the
        # word. Capitalized lemmas themselves (Dios, Navidad, Internet) are kept.
        caps: dict[str, list[int]] = defaultdict(lambda: [0, 0])
        mid_caps: dict[int, set[str]] = {}
        for s in self.sentences.values():
            raw = WORD_RE.findall(s.text)
            mc = {t.lower() for t in raw if t[:1].isupper()}
            for t in raw[1:]:
                caps[t.lower()][0 if t[:1].isupper() else 1] += 1
            mid_caps[s.id] = mc
        name_like = {t for t, (up, low) in caps.items() if up >= 3 and up > 2 * low}
        for s in self.sentences.values():
            worst = 0
            seen = set()
            for t in s.tokens:
                lem = form_to_lemma.get(t)
                r = lemma_rank.get(lem, UNKNOWN_RANK) if lem else UNKNOWN_RANK
                worst = max(worst, r)
                if t in name_like and t != lem and t in mid_caps[s.id]:
                    continue
                if lem and lem not in seen and t not in ambiguous:
                    seen.add(lem)
                    self.by_lemma[lem].append(s.id)
            s.difficulty = worst

    # ---- selection -----------------------------------------------------
    def _key(self, s: Sentence, lemma_rank: int):
        limit = max(1000, 2 * lemma_rank)
        bucket = 0 if s.difficulty <= limit else (1 if s.difficulty <= 5000 else 2)
        tier = 0 if s.he_direct else (1 if s.he_indirect else 2)
        return (bucket, tier, len(s.tokens), s.difficulty, s.id)

    def choose(self, lemma: str, lemma_rank: int, n_clozes: int,
               sticky: dict | None = None, avoid: set[int] = frozenset(),
               forced_example: int | None = None) -> dict:
        """Return {"example": id|None, "clozes": [ids]} honoring previous choices."""
        valid = set(self.by_lemma.get(lemma, [])) - set(avoid)
        if forced_example in self.sentences:
            if forced_example not in self.by_lemma.get(lemma, []):
                print(f"warning: example {forced_example} for {lemma!r} does not contain the word")
            valid.add(forced_example)
            sticky = {**(sticky or {}), "example": forced_example}
        sticky = sticky or {}
        example = sticky.get("example") if sticky.get("example") in valid else None
        clozes = [c for c in sticky.get("clozes", []) if c in valid][:n_clozes]
        ranked = sorted((self.sentences[i] for i in valid), key=lambda s: self._key(s, lemma_rank))
        used = {example, *clozes}
        mild = sum(1 for i in used if i in self.sentences and MILD.intersection(self.sentences[i].tokens))
        for s in ranked:
            if s.id in used:
                continue
            is_mild = bool(MILD.intersection(s.tokens))
            if is_mild and mild >= 1:
                continue
            if example is None:
                example = s.id
            elif len(clozes) < n_clozes:
                clozes.append(s.id)
            else:
                continue
            used.add(s.id)
            mild += is_mild
            if example is not None and len(clozes) >= n_clozes:
                break
        return {"example": example, "clozes": clozes}


def cloze_text(text: str, forms: set[str], hint: str | None = None) -> str | None:
    """Blank every occurrence of one of `forms` with Anki cloze c1."""
    hit = False

    def rep(m):
        nonlocal hit
        if m.group(0).lower() in forms:
            hit = True
            return "{{c1::" + m.group(0) + (f"::{hint}" if hint else "") + "}}"
        return m.group(0)

    out = WORD_RE.sub(rep, text)
    return out if hit else None
