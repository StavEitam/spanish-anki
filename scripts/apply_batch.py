"""Merge a hand-written batch (data/cache/batches/NNN.yaml) into the cache.

Keeps up to 3 candidates with score >= 3, best first, as the note's mnemonics,
and records all 5 candidates with their scores in mnemonic_drafts.json.
Usage: python scripts/apply_batch.py data/cache/batches/001.yaml
"""
import json
import sys
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
from vocab.cache import validate  # noqa: E402

KEEP_MIN_SCORE = 3
COPY = ("pos", "he", "he_note", "en", "example_id", "avoid_sentences", "sentence_he", "locked", "theme")


def main(path: str) -> None:
    batch = yaml.safe_load(Path(path).read_text(encoding="utf-8"))
    entries_p = ROOT / "data/cache/entries.json"
    drafts_p = ROOT / "data/cache/mnemonic_drafts.json"
    entries = json.loads(entries_p.read_text()) if entries_p.exists() else {"entries": {}}
    drafts = json.loads(drafts_p.read_text()) if drafts_p.exists() else {}
    for lemma, b in batch.items():
        lemma = str(lemma)
        cands = [{"score": c[0], "text": c[1], **({"rejected": c[2]} if len(c) > 2 else {})}
                 for c in b.get("candidates", [])]
        keep = sorted((c for c in cands if c["score"] >= KEEP_MIN_SCORE and "rejected" not in c),
                      key=lambda c: -c["score"])[:3]
        old = entries["entries"].get(lemma, {})
        if old.get("locked"):
            print(f"skip {lemma}: locked")
            continue
        e = {k: b[k] for k in COPY if k in b}
        e["mnemonics"] = [c["text"] for c in keep]
        en_cands = [{"score": c[0], "text": c[1], **({"rejected": c[2]} if len(c) > 2 else {})}
                    for c in b.get("candidates_en", [])]
        en_keep = sorted((c for c in en_cands if c["score"] >= KEEP_MIN_SCORE and "rejected" not in c),
                         key=lambda c: -c["score"])[:2]
        if en_keep:
            e["mnemonics_en"] = [c["text"] for c in en_keep]
        entries["entries"][lemma] = e
        drafts[lemma] = cands + [{**c, "lang": "en"} for c in en_cands]
    errors = validate(entries)
    if errors:
        sys.exit("\n".join(errors))
    entries["entries"] = dict(sorted(entries["entries"].items()))
    entries_p.write_text(json.dumps(entries, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    drafts_p.write_text(json.dumps(dict(sorted(drafts.items())), ensure_ascii=False, indent=1) + "\n",
                        encoding="utf-8")
    n = [len(e["mnemonics"]) for e in entries["entries"].values()]
    print(f"{len(entries['entries'])} entries; mnemonics per word: "
          + ", ".join(f"{k}→{n.count(k)}" for k in (3, 2, 1, 0)))


if __name__ == "__main__":
    main(sys.argv[1])
