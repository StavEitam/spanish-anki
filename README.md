# Palabras: Spanish vocabulary for Hebrew speakers

A pipeline that turns open linguistic data into a **frequency-ordered Spanish course for
Hebrew speakers**. It ships two ways:

- **Anki deck** (`.apkg`, published monthly as a GitHub Release). It is safe to
  re-import: your review history and your own edits survive.
- **Web app** (an installable PWA). It runs an adaptive placement test for each user and
  then schedules reviews with FSRS. It keeps adapting: if new words turn out to be easy,
  it offers to skip ahead.

![Web app on iPhone: placement, level result, new card, answer with mnemonics](docs/screenshot.png)

## The problem

Frequency lists tell you *which* Spanish words matter. Generic decks then fail Hebrew
speakers in three ways:

- They translate into English.
- They give no memory hook.
- They break when you update them: duplicates, lost edits, reset progress.

Free decks also start from zero, so a learner who already knows 500 words wades through
them again.

## Product decisions

| Decision | Why |
|---|---|
| **Lemmas, not word forms.** `tengo/tiene/tuve → tener`, ranked by summed frequency | One card per word you need to learn, not one per conjugation |
| **Sound-based Hebrew mnemonics, 5 drafted → best ≤3 kept** | Each option links the Spanish *sound* to a real Hebrew word inside an image that carries the *meaning*, e.g. *cansado* → "כאן סדוק". Every candidate and its score is logged in `data/cache/mnemonic_drafts.json`. When fewer than 3 options pass, the note ships fewer rather than forced ones (common for grammar words) |
| **No paid APIs** | Translations and mnemonics are written by Claude during working sessions into a JSON cache committed to the repo. CI only reads it. Missing words go to a *pending* worklist and a GitHub issue |
| **Real sentences** from Tatoeba, chosen for simplicity | Score = rarest word in the sentence, so examples only use words more common than the target. Sentences with a direct Hebrew translation win. Choices are *sticky*: a rebuild never swaps a sentence you are already reviewing |
| **"If newer" import + content-time stamps** | Your Anki edits survive monthly rebuilds ([details](docs/import-settings.md)) |
| **Adaptive placement in the web app** | Yes/No test (Meara-style) with pseudo-words to catch guessing, run as a binary search over frequency bands in ≤4 rounds. Afterwards the app watches first exposures: mostly "already know it" suggests jumping ahead, mostly "again" suggests fewer new words a day |
| **Small themed lessons, frequency-first** | Words are cut into stages of 100 by rank, then into lessons of ~8 that share a situation (`data/topics.yaml`: time, family, places and movement…), mixing parts of speech. Tight semantic sets (synonyms, opposites) learned together cause interference (Tinkham 1993; Waring 1997; Erten & Tekin 2008), so easily confused pairs such as *ser/estar* and *por/para* are never in the same lesson. New words arrive lesson by lesson (default 8 a day, about one lesson), each lesson has its own quiz, and each stage has a summary quiz. In Anki, notes carry `lesson::` and `theme::` tags and new cards come in lesson order |
| **Progressive cards** | A new word starts as recognition (ES→HE). Production (HE→ES) and cloze cards unlock once recognition graduates |

## Architecture

```mermaid
flowchart LR
  subgraph Sources [Open data, re-downloaded monthly when changed]
    F[FrequencyWords es_50k]
    T[Tatoeba spa/heb/eng + links]
    W[Wiktionary via kaikki.org]
  end
  F & W --> L[lemmatize.py<br/>forms→lemma, drop names]
  T --> S[sentences.py<br/>index, difficulty, HE preference]
  L --> S
  C[(data/cache/entries.json<br/>Hebrew + mnemonics<br/>written by Claude)] --> B
  L & S --> B[build.py]
  B --> P[worklist.json / pending.json] -->|next session| C
  B --> D[deck.py → .apkg<br/>stable IDs, GUIDs, mod times]
  B --> J[web/data/*.json]
  D --> R[GitHub Release]
  J --> A[PWA on GitHub Pages<br/>placement + ts-fsrs]
```

```
src/vocab/      sources · lexicon · lemmatize · sentences · cache · deck · webexport · build
data/cache/     hand-written content (entries.json, mnemonic_drafts.json, batches/*.yaml)
data/state/     committed build state: note manifest (content times), sticky sentences
data/build/     reports: worklist.json, pending.json, lemmas.tsv
web/            the PWA (vanilla JS, no build step) + tests
tests/          offline end-to-end tests, including imports through the real Anki engine
```

## Using it

### Anki (desktop + AnkiWeb)
1. Download `spanish-vocab.apkg` from the latest [Release](../../releases).
2. In Anki desktop, go to **File → Import**. Set **Update notes: If newer** and
   **Update notetypes: If newer**, and turn the other options off
   ([why](docs/import-settings.md)). Then **Sync**.
3. On your phone, study on AnkiWeb or in AnkiMobile/AnkiDroid.
4. Recommended: in the `Español` deck options, set *New card gather order* to
   **Ascending position**. Vocab and cloze cards then interleave in frequency order (a
   word's cloze cards come right after its vocab card).

### Web app
Open the GitHub Pages URL on your phone, then **Share → Add to Home Screen**. Progress is
stored on the device. Use *Settings → Backup* to export it.

### Turn on FSRS and optimize it (Anki)
1. Open **Deck options** (gear next to `Español`) and go to the **FSRS** section. Turn
   FSRS on.
2. Set **Desired retention** to 0.90 (lower means fewer reviews and more forgetting).
3. After about 400 reviews (a few weeks), click **Optimize** under *FSRS parameters*.
   This fits the model to *your* review history. Re-optimize every month or two.
4. Then click **Save** at the top. FSRS settings are per preset, so apply the preset to
   both subdecks.

### Quickly suspend words you already know (Anki)
- **One at a time:** when a new card is easy, press **Easy**. FSRS pushes it weeks out.
  To remove it entirely, suspend it on desktop with **@** (or **-** in older versions).
- **In bulk:** open **Browse**, search `deck:Español tag:freq::00001-00100`, select the
  cards (Ctrl/Cmd+A) and choose **Cards → Toggle Suspend** (Ctrl/Cmd+J). Each note is
  tagged with its 100-word frequency band and part of speech (`pos::verb`).
- **For future builds:** add words to `data/known_words.txt` or raise `start_rank` in
  `config.yaml`. The Anki deck then skips them.

## Configuration (`config.yaml`)

| Key | Meaning |
|---|---|
| `start_rank` | First lemma rank in the Anki deck (skip words you know) |
| `deck_size` | How many lemmas the Anki deck covers |
| `batch_size` | Words per content session; the worklist looks this far ahead |
| `reverse_cards`, `max_clozes_per_word`, `sentence_min/max_words` | Card shape |
| `show_english` | English gloss (from Wiktionary) and English sound-mnemonics on the answer side. The web app has the same switch in Settings |

The web app always gets every word that has content, because each user starts at their
own level.

## Automation

`.github/workflows/build.yml` runs monthly, on demand, and whenever content changes. It:

1. Restores cached sources and re-downloads only what changed upstream (ETag/sha256).
2. Runs the Python and JS tests, then builds.
3. Writes 20 random cards (rendered by Anki itself) to the job summary.
4. Commits build state and publishes a Release, **only if the deck's content hash changed**.
5. Opens or refreshes a `pending-words` issue.
6. Deploys `web/` to Pages when the repo variable `PAGES_ENABLED=true` is set. Pages on a
   private repo needs a paid GitHub plan.

## Development

```bash
pip install -r requirements.txt && python -m spacy download es_core_news_sm
PYTHONPATH=src python -m vocab.build --fetch     # download sources + build
python scripts/review.py --n 20                  # 20 random cards as text
python scripts/apply_batch.py data/cache/batches/002.yaml   # merge a content batch
python -m pytest -q && node --test web/tests/*.test.mjs
```

## Credits

See [ATTRIBUTION.md](ATTRIBUTION.md). The deck uses data from FrequencyWords
(OpenSubtitles, CC-BY-SA 4.0), Tatoeba (CC-BY 2.0 FR) and Wiktionary (CC-BY-SA), and is
itself distributed under **CC-BY-SA 4.0**. Code: MIT.
