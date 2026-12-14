"""End-to-end with the official Anki engine: progress and personal edits survive re-imports."""
import time

from conftest import set_entry
from vocab.ankitools import import_apkg, open_collection
from vocab.build import run
from vocab.config import Config
from vocab.deck import guid_vocab


def build(root, now):
    return run(Config.load(root=root), now=now, use_spacy=False)


def note_by_lemma(col, lemma):
    nid = col.db.scalar("select id from notes where guid=?", guid_vocab(lemma))
    return col.get_note(nid)


def test_apkg_opens_with_expected_notes(world):
    s = build(world, 1_000_000)
    col = open_collection(world / "c.anki2")
    import_apkg(col, world / "dist/spanish-vocab.apkg")
    assert col.note_count() == s["vocab_notes"] + s["cloze_notes"]
    n = note_by_lemma(col, "cansado")
    assert n["Hebrew"] == "עייף"
    assert n["Mnemonic1"].startswith("כאן סדוק")
    assert {d.name for d in col.decks.all_names_and_ids()} >= {"Español::Vocab", "Español::Cloze"}
    # reverse cards on: 2 cards per vocab note
    assert len(n.cards()) == 2
    col.close()


def test_edit_and_progress_survive_reimport(world):
    t0 = 1_000_000
    build(world, t0)
    col = open_collection(world / "c.anki2")
    import_apkg(col, world / "dist/spanish-vocab.apkg")

    # 1) user studies a card and edits a mnemonic (Anki stamps mod = now)
    n = note_by_lemma(col, "cansado")
    card = n.cards()[0]
    card.type, card.queue, card.ivl, card.reps, card.due = 2, 2, 12, 4, 30  # "reviewed" card
    col.update_card(card)
    reps_before = col.get_card(card.id).reps
    n["Mnemonic1"] = "המנמוניקה שלי"
    col.update_note(n)

    # 2) monthly rebuild with unchanged content -> re-import keeps the edit
    build(world, int(time.time()) + 10)
    import_apkg(col, world / "dist/spanish-vocab.apkg")
    n = note_by_lemma(col, "cansado")
    assert n["Mnemonic1"] == "המנמוניקה שלי"
    c = col.get_card(card.id)
    assert (c.reps, c.ivl) == (reps_before, 12)               # progress untouched
    assert col.note_count() == len(col.find_notes(""))        # no duplicates

    # 3) a deliberate content change to ANOTHER note is applied
    set_entry(world, "casa", he="בית, דירה")
    build(world, int(time.time()) + 20)
    import_apkg(col, world / "dist/spanish-vocab.apkg")
    assert note_by_lemma(col, "casa")["Hebrew"] == "בית, דירה"
    assert note_by_lemma(col, "cansado")["Mnemonic1"] == "המנמוניקה שלי"
    col.close()


def test_no_duplicates_after_many_imports(world):
    build(world, 1_000_000)
    col = open_collection(world / "c.anki2")
    for _ in range(3):
        import_apkg(col, world / "dist/spanish-vocab.apkg")
    s = build(world, 1_000_001)
    assert col.note_count() == s["vocab_notes"] + s["cloze_notes"]
    col.close()


def test_documented_limit_our_change_to_an_edited_note_wins(world):
    """Anki updates whole notes. If WE later change a note you edited, our version
    replaces yours (README: 'Limits'). Lock it in the cache to avoid that."""
    build(world, 1_000_000)
    col = open_collection(world / "c.anki2")
    import_apkg(col, world / "dist/spanish-vocab.apkg")
    n = note_by_lemma(col, "cansado")
    n["Mnemonic1"] = "המנמוניקה שלי"
    col.update_note(n)
    set_entry(world, "cansado", he="עייף, תשוש")
    build(world, int(time.time()) + 30)
    import_apkg(col, world / "dist/spanish-vocab.apkg")
    n = note_by_lemma(col, "cansado")
    assert n["Hebrew"] == "עייף, תשוש"
    assert n["Mnemonic1"].startswith("כאן סדוק")
    col.close()
