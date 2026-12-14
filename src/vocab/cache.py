"""The hand-written content cache (Hebrew translations + mnemonics).

Written by Claude during sessions, read-only for the build. Schema of
data/cache/entries.json:

{
  "entries": {
    "cansado": {
      "pos": "adj",                       # overrides the Wiktionary guess
      "he": "עייף",                        # short Hebrew meaning(s), comma separated
      "he_note": "...",                    # optional usage note (gender, register...)
      "mnemonics": ["...", "...", "..."],  # 0-3, best first (only ones that pass the bar)
      "en": "tired",                       # optional: overrides the Wiktionary English gloss
      "mnemonics_en": ["..."],             # optional 0-2 English sound links, only natural ones
      "example_id": 123,                   # optional: force this Tatoeba example
      "avoid_sentences": [456],            # optional: never use these sentences
      "sentence_he": {"789": "..."},       # Hebrew for sentences lacking one
      "theme": "time",                     # optional: lesson theme id from data/topics.yaml
      "locked": false                      # true: you edited it in Anki, keep in sync
    }
  }
}
"""
from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from pathlib import Path

HEBREW = re.compile(r"[֐-׿]")
POS = {"noun", "verb", "adj", "adv", "pron", "prep", "conj", "intj", "det", "num",
       "contraction", "particle", "phrase"}


@dataclass
class Entry:
    lemma: str
    pos: str
    he: str
    mnemonics: list[str]
    he_note: str = ""
    en: str = ""
    mnemonics_en: list[str] = field(default_factory=list)
    example_id: int | None = None
    avoid_sentences: list[int] = field(default_factory=list)
    sentence_he: dict[int, str] = field(default_factory=dict)
    locked: bool = False
    theme: str = ""


class CacheError(ValueError):
    pass


def validate(raw: dict) -> list[str]:
    errors = []
    for lemma, e in raw.get("entries", {}).items():
        where = f"entries[{lemma!r}]"
        if lemma != lemma.strip() or lemma != lemma.lower():
            errors.append(f"{where}: lemma must be lowercase without spaces around it")
        if e.get("pos") not in POS:
            errors.append(f"{where}: pos {e.get('pos')!r} not in {sorted(POS)}")
        if not HEBREW.search(e.get("he", "")):
            errors.append(f"{where}: 'he' must contain Hebrew")
        m = e.get("mnemonics", [])
        if not 0 <= len(m) <= 3 or not all(isinstance(x, str) and HEBREW.search(x) for x in m):
            errors.append(f"{where}: needs 0-3 Hebrew mnemonics")
        elif len(set(m)) != len(m):
            errors.append(f"{where}: mnemonics must differ")
        men = e.get("mnemonics_en", [])
        if len(men) > 2 or not all(isinstance(x, str) and x.strip() for x in men):
            errors.append(f"{where}: mnemonics_en must be 0-2 non-empty strings")
        for k, v in e.get("sentence_he", {}).items():
            if not str(k).isdigit() or not HEBREW.search(v):
                errors.append(f"{where}: sentence_he[{k!r}] invalid")
    return errors


def load(path: Path) -> dict[str, Entry]:
    if not path.exists():
        return {}
    raw = json.loads(path.read_text(encoding="utf-8"))
    errors = validate(raw)
    if errors:
        raise CacheError("Invalid cache:\n  " + "\n  ".join(errors))
    out = {}
    for lemma, e in raw.get("entries", {}).items():
        out[lemma] = Entry(
            lemma=lemma, pos=e["pos"], he=e["he"], mnemonics=list(e["mnemonics"]),
            he_note=e.get("he_note", ""), en=e.get("en", ""),
            mnemonics_en=list(e.get("mnemonics_en", [])), example_id=e.get("example_id"),
            avoid_sentences=list(e.get("avoid_sentences", [])),
            sentence_he={int(k): v for k, v in e.get("sentence_he", {}).items()},
            locked=bool(e.get("locked", False)), theme=e.get("theme", ""),
        )
    return out
