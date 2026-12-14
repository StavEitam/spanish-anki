"""Anki deck writer: stable IDs, deterministic GUIDs, edit-preserving mod times.

Why the mod-time trick matters
------------------------------
Anki's importer (23.10+) offers "Update notes: If newer": a note in the file
replaces the note in your collection only when its modification time is
newer. genanki stamps every note with the build time, which would make every
rebuild "newer" and overwrite your own edits. So after writing the package we
rewrite notes.mod to the time the note's *content* last changed in this
project (data/state/manifest.json). Edit a mnemonic in Anki and your copy is
newer than ours until we deliberately change that note again.
"""
from __future__ import annotations

import hashlib
import json
import sqlite3
import tempfile
import zipfile
from dataclasses import dataclass, field
from pathlib import Path

import genanki

# ---- stable identifiers (never change these) ------------------------------
VOCAB_MODEL_ID = 1734612001
CLOZE_MODEL_ID = 1734612002
VOCAB_DECK_ID = 1734612101
CLOZE_DECK_ID = 1734612102
DECK_ROOT = "Español"
# Bump when a template/CSS changes: it is the notetype mtime, so "Update
# notetypes: If newer" picks the new templates up exactly once.
TEMPLATE_VERSION_TS = 1765843200  # 2025-12-16: English gloss + English mnemonics


def guid_vocab(lemma: str) -> str:
    return genanki.guid_for("es-he-vocab", lemma)


def guid_cloze(lemma: str, sentence_id: int) -> str:
    return genanki.guid_for("es-he-cloze", lemma, str(sentence_id))


CSS = """
.card { font-family: -apple-system, "Segoe UI", Arial, sans-serif; font-size: 22px;
        text-align: center; color: #1d1d1f; background: #fbfbfd; line-height: 1.45; }
.nightMode .card, .card.nightMode { color: #f2f2f7; background: #1c1c1e; }
.es { font-size: 38px; font-weight: 600; }
.pos { font-size: 15px; color: #8e8e93; letter-spacing: .04em; }
.he { direction: rtl; unicode-bidi: isolate; font-size: 30px; }
.note { direction: rtl; unicode-bidi: plaintext; font-size: 16px; color: #8e8e93; }
.ex { margin-top: 18px; font-size: 20px; }
.ex b, .cloze { color: #0a84ff; }
.ex-tr { direction: rtl; font-size: 18px; color: #636366; }
.mn { direction: rtl; text-align: right; font-size: 17px; margin: 18px auto 0; max-width: 34em;
      padding: 10px 14px; border-radius: 10px; background: rgba(10,132,255,.07); }
.mn ol { margin: 0; padding-right: 1.2em; }
.src { font-size: 11px; color: #aeaeb2; margin-top: 14px; }
.en-gloss { direction: ltr; font-size: 17px; color: #636366; font-style: italic; }
.mn.en { direction: ltr; text-align: left; }
.mn .flag { font-size: 11px; font-weight: 700; color: #0a84ff; margin-right: 4px; }
hr#answer { border: none; border-top: 1px solid #d1d1d6; }
"""

_AUDIO = "{{#Audio}}{{Audio}}{{/Audio}}{{^Audio}}{{tts es_ES:Lemma}}{{/Audio}}"
_EXTRAS = """
<div class="ex">{{Example}}</div>
<div class="ex-tr">{{ExampleTranslation}}</div>
{{#Mnemonic1}}<div class="mn"><ol>
<li>{{Mnemonic1}}</li>{{#Mnemonic2}}<li>{{Mnemonic2}}</li>{{/Mnemonic2}}{{#Mnemonic3}}<li>{{Mnemonic3}}</li>{{/Mnemonic3}}
</ol></div>{{/Mnemonic1}}
{{#MnemonicsEN}}<div class="mn en"><span class="flag">EN</span> {{MnemonicsEN}}</div>{{/MnemonicsEN}}
<div class="src">{{Source}}</div>"""

VOCAB_FIELDS = ["Lemma", "POS", "Hebrew", "HebrewNote", "Example", "ExampleTranslation",
                "Mnemonic1", "Mnemonic2", "Mnemonic3", "Audio", "Rank", "Source",
                "English", "MnemonicsEN"]


def vocab_model(reverse: bool) -> genanki.Model:
    templates = [{
        "name": "ES → HE",
        "qfmt": f'<div class="es">{{{{Lemma}}}}</div><div class="pos">{{{{POS}}}}</div>{_AUDIO}',
        "afmt": '{{FrontSide}}<hr id="answer"><div class="he">{{Hebrew}}</div>'
                '{{#English}}<div class="en-gloss">{{English}}</div>{{/English}}'
                '<div class="note">{{HebrewNote}}</div>' + _EXTRAS,
    }]
    if reverse:
        templates.append({
            "name": "HE → ES",
            "qfmt": '<div class="he">{{Hebrew}}</div><div class="pos">{{POS}}</div>'
                    '<div class="note">{{HebrewNote}}</div>',
            "afmt": '{{FrontSide}}<hr id="answer"><div class="es">{{Lemma}}</div>'
                    '{{#English}}<div class="en-gloss">{{English}}</div>{{/English}}'
                    + _AUDIO + _EXTRAS,
        })
    return genanki.Model(VOCAB_MODEL_ID, "ES-HE Vocab", fields=[{"name": f} for f in VOCAB_FIELDS],
                         templates=templates, css=CSS, sort_field_index=0)


CLOZE_FIELDS = ["Text", "Translation", "Lemma", "Hebrew", "Rank", "Source"]


def cloze_model() -> genanki.Model:
    return genanki.Model(
        CLOZE_MODEL_ID, "ES-HE Cloze", fields=[{"name": f} for f in CLOZE_FIELDS],
        templates=[{
            "name": "Cloze",
            "qfmt": '<div class="ex" style="font-size:26px">{{cloze:Text}}</div>',
            "afmt": '<div class="ex" style="font-size:26px">{{cloze:Text}}</div><hr id="answer">'
                    '<div class="ex-tr">{{Translation}}</div>'
                    '<div class="pos" style="margin-top:12px">{{Lemma}} · <span class="he" '
                    'style="font-size:18px">{{Hebrew}}</span></div>'
                    '{{tts es_ES:cloze-only:Text}}<div class="src">{{Source}}</div>',
        }],
        css=CSS, model_type=genanki.Model.CLOZE)


@dataclass
class NoteSpec:
    kind: str                # "vocab" | "cloze"
    guid: str
    fields: list[str]
    tags: list[str]
    due: int
    media: list[Path] = field(default_factory=list)

    def content_hash(self) -> str:
        blob = json.dumps([self.kind, self.fields, sorted(self.tags)], ensure_ascii=False)
        return hashlib.sha256(blob.encode()).hexdigest()[:16]


class Manifest:
    """guid -> {hash, changed_at}. Committed, so change times survive rebuilds."""

    def __init__(self, path: Path):
        self.path = path
        self.data = json.loads(path.read_text()) if path.exists() else {}

    def stamp(self, note: NoteSpec, now: int) -> int:
        h = note.content_hash()
        rec = self.data.get(note.guid)
        if rec is None or rec["hash"] != h:
            rec = {"hash": h, "changed_at": now}
            self.data[note.guid] = rec
        return rec["changed_at"]

    def save(self) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.path.write_text(json.dumps(self.data, indent=0, sort_keys=True) + "\n")


def write_package(notes: list[NoteSpec], out: Path, manifest: Manifest, now: int,
                  reverse: bool = True) -> dict[str, int]:
    """Write the .apkg; returns {guid: mod} actually written."""
    vm, cm = vocab_model(reverse), cloze_model()
    vdeck = genanki.Deck(VOCAB_DECK_ID, f"{DECK_ROOT}::Vocab",
                         description="Spanish → Hebrew vocabulary, frequency ordered.")
    cdeck = genanki.Deck(CLOZE_DECK_ID, f"{DECK_ROOT}::Cloze",
                         description="Fill-in-the-blank sentences from Tatoeba (CC-BY 2.0 FR).")
    mods: dict[str, int] = {}
    media: list[str] = []
    for n in notes:
        model, deck = (vm, vdeck) if n.kind == "vocab" else (cm, cdeck)
        deck.add_note(genanki.Note(model=model, fields=n.fields, tags=n.tags, guid=n.guid, due=n.due))
        mods[n.guid] = manifest.stamp(n, now)
        media += [str(p) for p in n.media]
    pkg = genanki.Package([vdeck, cdeck], media_files=sorted(set(media)))
    out.parent.mkdir(parents=True, exist_ok=True)
    # Fixed timestamp => deterministic ids and a notetype mtime that only moves
    # when TEMPLATE_VERSION_TS is bumped.
    pkg.write_to_file(str(out), timestamp=TEMPLATE_VERSION_TS)
    _set_note_mods(out, mods)
    return mods


def _set_note_mods(apkg: Path, mods: dict[str, int]) -> None:
    with tempfile.TemporaryDirectory() as td:
        td = Path(td)
        with zipfile.ZipFile(apkg) as z:
            z.extractall(td)
            names = z.namelist()
        db = sqlite3.connect(td / "collection.anki2")
        db.executemany("UPDATE notes SET mod=? WHERE guid=?", [(m, g) for g, m in mods.items()])
        db.commit()
        db.close()
        tmp = apkg.with_suffix(".tmp")
        with zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as z:
            for name in names:
                info = zipfile.ZipInfo(name, date_time=(2020, 1, 1, 0, 0, 0))
                info.compress_type = zipfile.ZIP_DEFLATED
                z.writestr(info, (td / name).read_bytes())
        tmp.replace(apkg)
