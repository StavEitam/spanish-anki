"""A tiny, offline copy of the whole data world (frequency list, Wiktionary,
Tatoeba, cache) so the full pipeline runs in a second inside pytest."""
import bz2
import gzip
import json
import shutil
import sys
from pathlib import Path

import pytest
import yaml

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

FREQ = [("de", 1000), ("casa", 900), ("María", 0), ("maría", 800), ("tengo", 700),
        ("tiene", 650), ("cansado", 600), ("tener", 500), ("la", 450), ("mi", 400),
        ("estoy", 350), ("estar", 300), ("muy", 250), ("john", 200), ("hoy", 150)]


def _wk(word, pos, glosses=None, form_of=None):
    senses = []
    for g in glosses or []:
        senses.append({"glosses": [g]})
    if form_of:
        senses.append({"glosses": [f"form of {form_of}"], "form_of": [{"word": form_of}],
                       "tags": ["form-of"]})
    return {"word": word, "pos": pos, "lang_code": "es", "senses": senses}


WIKT = [
    _wk("de", "prep", ["of", "from"]),
    _wk("casa", "noun", ["house"]),
    _wk("María", "name", ["a female given name"]),
    _wk("tener", "verb", ["to have"]),
    _wk("tengo", "verb", form_of="tener"),
    _wk("tiene", "verb", form_of="tener"),
    _wk("cansado", "adj", ["tired"]),
    _wk("la", "det", ["the"]),
    _wk("mi", "det", ["my"]),
    _wk("estar", "verb", ["to be"]),
    _wk("estoy", "verb", form_of="estar"),
    _wk("muy", "adv", ["very"]),
    _wk("hoy", "adv", ["today"]),
]

SPA = [
    (1, "Tengo una casa."), (2, "Estoy muy cansado."), (3, "La casa de María."),
    (4, "Hoy estoy cansado."), (5, "Mi casa es tu casa."), (6, "Tengo que ir hoy."),
    (7, "Ella tiene la casa."), (8, "María tiene mi casa."), (9, "De la casa de John."),
]
HEB = {101: "יש לי בית.", 102: "אני עייף מאוד.", 104: "היום אני עייף.", 105: "הבית שלי הוא הבית שלך."}
ENG = {201: "I have a house.", 203: "Mary's house.", 206: "I have to go today.",
       207: "She has the house.", 208: "Mary has my house.", 209: "From John's house."}
SPA_HEB = [(1, 101), (2, 102), (4, 104), (5, 105)]
SPA_ENG = [(1, 201), (3, 203), (6, 206), (7, 207), (8, 208), (9, 209)]

ENTRIES = {
    "casa": {"pos": "noun", "he": "בית", "mnemonics": ["כַּאסָה – בבית שותים כוס תה", "קָסָה – קסם בבית"]},
    "tener": {"pos": "verb", "he": "שיש לו", "mnemonics": ["טֶנֶא – מה יש לי בטנא?"]},
    "cansado": {"pos": "adj", "he": "עייף",
                "mnemonics": ["כאן סדוק – אני כל כך עייף שאני נשבר כאן", "כאן סדין", "כאן שד"]},
    "de": {"pos": "prep", "he": "של, מ־", "mnemonics": ["דַּע מֵאַיִן בָּאתָ"]},
}

CONFIG = {"start_rank": 1, "deck_size": 6, "batch_size": 3, "reverse_cards": True,
          "max_clozes_per_word": 2, "sentence_min_words": 2, "sentence_max_words": 10,
          "frequency_top_n": 100, "sources": {}}


def _bz2_tsv(path: Path, rows):
    with bz2.open(path, "wt", encoding="utf-8") as f:
        for r in rows:
            f.write("\t".join(map(str, r)) + "\n")


@pytest.fixture
def world(tmp_path):
    d = tmp_path / ".cache" / "sources"
    d.mkdir(parents=True)
    (d / "es_50k.txt").write_text("".join(f"{w} {c}\n" for w, c in FREQ), encoding="utf-8")
    with gzip.open(d / "wiktionary_es.jsonl.gz", "wt", encoding="utf-8") as f:
        for e in WIKT:
            f.write(json.dumps(e, ensure_ascii=False) + "\n")
    _bz2_tsv(d / "spa_sentences.tsv.bz2", [(i, "spa", t) for i, t in SPA])
    _bz2_tsv(d / "heb_sentences.tsv.bz2", [(i, "heb", t) for i, t in HEB.items()])
    _bz2_tsv(d / "eng_sentences.tsv.bz2", [(i, "eng", t) for i, t in ENG.items()])
    _bz2_tsv(d / "spa-heb_links.tsv.bz2", SPA_HEB)
    _bz2_tsv(d / "spa-eng_links.tsv.bz2", SPA_ENG)
    _bz2_tsv(d / "heb-eng_links.tsv.bz2", [])
    (tmp_path / "data" / "cache").mkdir(parents=True)
    (tmp_path / "data" / "cache" / "entries.json").write_text(
        json.dumps({"entries": ENTRIES}, ensure_ascii=False), encoding="utf-8")
    (tmp_path / "config.yaml").write_text(yaml.safe_dump(CONFIG))
    return tmp_path


def set_entry(root: Path, lemma: str, **changes):
    p = root / "data" / "cache" / "entries.json"
    raw = json.loads(p.read_text(encoding="utf-8"))
    raw["entries"][lemma].update(changes)
    p.write_text(json.dumps(raw, ensure_ascii=False), encoding="utf-8")
