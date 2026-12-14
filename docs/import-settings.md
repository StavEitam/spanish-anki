# Importing updates without losing anything

Each release has the same deck with stable IDs. Every note has a fixed GUID derived from
its lemma (and Tatoeba sentence id for cloze notes). Re-importing **updates** notes. It
never duplicates them, and Anki never resets review history on import.

## Anki desktop (23.10 or newer): File → Import → `spanish-vocab.apkg`

| Option | Set to | Why |
|---|---|---|
| **Update notes** | **If newer** | A note in the file replaces yours only if it changed after your last edit. Edits you make in Anki stay. |
| **Update notetypes** | **If newer** | New card templates arrive once, when the project bumps them. |
| **Merge notetypes** | off | The notetype IDs never change, so nothing needs merging. |
| **Import any learning progress** | off | The file has no progress. Yours stays in your collection. |
| Import deck presets | off | Keeps your FSRS settings. |

Then **Sync** so AnkiWeb and your phone get the update.

## How "If newer" protects your edits

Anki compares the note's modification time in the file with the one in your collection.
The build gives each note the time its *content* last changed in this project
(`data/state/manifest.json`), **not** the build time. When you edit a mnemonic, your
note gets a newer timestamp, so monthly rebuilds leave it alone.

### Limitation

Anki replaces a note as a whole, not field by field. If the project later changes a note
that you edited (for example, fixing its translation), the import overwrites your edit.
To prevent that:

1. Tell Claude what you changed. It copies your text into `data/cache/entries.json` and
   sets `"locked": true`, so your version becomes the project version.
2. Each release lists the notes whose content changed (the commit diff of
   `data/state/manifest.json`).

Both behaviours are covered by tests (`tests/test_anki_import.py`) that use the official
Anki engine.

---

## בעברית, בקצרה

‏File → Import → בוחרים את הקובץ, ואז:
**Update notes = If newer**, **Update notetypes = If newer**, ואת **Merge notetypes** ו-**Import any learning progress** משאירים כבויים. אחרי זה עושים Sync.
עריכות שעשית ב-Anki נשמרות. החריג: אם *אנחנו* נשנה בהמשך את אותו note, תגיד לי מה ערכת ואני אנעל אותו.
