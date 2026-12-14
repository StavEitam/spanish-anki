import json
from pathlib import Path

from vocab.cache import validate

ROOT = Path(__file__).resolve().parents[1]


def test_committed_cache_is_valid():
    raw = json.loads((ROOT / "data/cache/entries.json").read_text(encoding="utf-8"))
    assert validate(raw) == []
    assert len(raw["entries"]) >= 50


def test_validation_catches_problems():
    bad = {"entries": {
        "Casa": {"pos": "noun", "he": "בית", "mnemonics": ["א"]},
        "perro": {"pos": "animal", "he": "dog", "mnemonics": ["a", "b", "c", "d"]},
        "gato": {"pos": "noun", "he": "חתול", "mnemonics": ["חתול", "חתול"]},
    }}
    errs = "\n".join(validate(bad))
    assert "lowercase" in errs and "pos" in errs and "Hebrew" in errs
    assert "0-3" in errs and "differ" in errs
