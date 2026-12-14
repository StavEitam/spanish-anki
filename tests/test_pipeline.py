import json
import sqlite3
import zipfile

from conftest import set_entry
from vocab.build import run
from vocab.config import Config
from vocab.deck import guid_vocab


def build(root, now):
    return run(Config.load(root=root), now=now, use_spacy=False)


def test_lemmas_merge_forms_and_drop_names(world):
    build(world, 1000)
    rows = [l.split("\t") for l in (world / "data/build/lemmas.tsv").read_text().splitlines()[1:]]
    lemmas = [r[1] for r in rows]
    assert "tener" in lemmas and "tengo" not in lemmas   # inflections merged
    assert "maría" not in lemmas and "john" not in lemmas  # names dropped
    tener = next(r for r in rows if r[1] == "tener")
    assert set(tener[4].split(",")) == {"tengo", "tiene", "tener"}
    # frequency order: summed counts (tener = 700+650+500) put it first
    assert lemmas[0] == "tener"


def test_notes_and_pending(world):
    s = build(world, 1000)
    # deck_size 6 -> tener, de, casa, cansado, estar, la ; entries exist for 4
    assert s["vocab_notes"] == 4
    assert s["cloze_notes"] >= 4
    pending = json.loads((world / "data/build/pending.json").read_text())
    assert set(pending) == {"estar", "la"}
    work = json.loads((world / "data/build/worklist.json").read_text())
    assert {w["lemma"] for w in work} >= {"estar", "la"}


def test_example_prefers_hebrew_and_bolds_form(world):
    build(world, 1000)
    with zipfile.ZipFile(world / "dist/spanish-vocab.apkg") as z:
        z.extract("collection.anki2", world)
    db = sqlite3.connect(world / "collection.anki2")
    flds = dict(db.execute("select guid, flds from notes").fetchall())
    cansado = flds[guid_vocab("cansado")].split("\x1f")
    assert "<b>cansado</b>" in cansado[4]
    assert cansado[5] in {"אני עייף מאוד.", "היום אני עייף."}


def test_rebuild_is_deterministic(world):
    a = build(world, 1000)
    apkg1 = (world / "dist/spanish-vocab.apkg").read_bytes()
    b = build(world, 2000)  # later build time, same content
    assert a["deck_hash"] == b["deck_hash"]
    assert (world / "dist/spanish-vocab.apkg").read_bytes() == apkg1
