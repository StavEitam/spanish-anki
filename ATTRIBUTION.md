# Data sources and licenses

| Source | Used for | License | Attribution |
|---|---|---|---|
| [hermitdave/FrequencyWords](https://github.com/hermitdave/FrequencyWords), `content/2018/es/es_50k.txt` | Word frequency ranking | Code MIT; content **CC-BY-SA 4.0** | Hermit Dave, built from [OpenSubtitles 2018](http://opus.nlpl.eu/OpenSubtitles2018.php) |
| [Tatoeba](https://tatoeba.org) exports (`spa`, `heb`, `eng` sentences and links) | Example and cloze sentences and their translations | **CC-BY 2.0 FR** | Tatoeba contributors. Each card shows its sentence id (`Tatoeba #123`), so the sentence and its author can be found at `https://tatoeba.org/sentences/show/123` |
| [Wiktionary](https://en.wiktionary.org) via [kaikki.org](https://kaikki.org) / [wiktextract](https://github.com/tatuylonen/wiktextract) | Part of speech, English glosses (grounding), inflection→lemma links, name detection | **CC-BY-SA 4.0** and GFDL | Wiktionary contributors; Tatu Ylonen, *Wiktextract* (LREC 2022) |
| [ts-fsrs](https://github.com/open-spaced-repetition/ts-fsrs) (vendored in `web/vendor/`) | Spaced-repetition scheduling in the web app | MIT | Open Spaced Repetition |
| [spaCy](https://spacy.io) `es_core_news_sm` | Lemmatization tie-breaks | MIT | Explosion AI |
| [genanki](https://github.com/kerrickstaley/genanki), [Anki](https://apps.ankiweb.net) | Writing and validating `.apkg` | MIT / AGPL-3.0 (used as a tool, not distributed) | |

Hebrew translations, usage notes and mnemonics in `data/cache/` were written for this
project. Because the generated deck combines CC-BY-SA material, **the deck and the web
app's data are distributed under CC-BY-SA 4.0**. Pronunciation uses the device's own
text-to-speech, so no audio files are distributed.
