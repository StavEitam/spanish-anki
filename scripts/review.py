"""Print N random cards as plain text, rendered by Anki itself.
Usage: python scripts/review.py [--n 20] [--seed 1] [--apkg dist/spanish-vocab.apkg]
"""
import argparse
import random
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
from vocab.ankitools import import_apkg, open_collection, to_text  # noqa: E402


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--n", type=int, default=20)
    ap.add_argument("--seed", type=int, default=None)
    ap.add_argument("--apkg", default=str(ROOT / "dist/spanish-vocab.apkg"))
    a = ap.parse_args()
    with tempfile.TemporaryDirectory() as td:
        col = open_collection(Path(td) / "review.anki2")
        import_apkg(col, Path(a.apkg))
        cids = list(col.find_cards(""))
        rng = random.Random(a.seed)
        for i, cid in enumerate(rng.sample(cids, min(a.n, len(cids))), 1):
            card = col.get_card(cid)
            note = card.note()
            kind = f"{note.note_type()['name']} / {card.template()['name']}"
            print(f"━━━ {i}. {kind}  [rank {note['Rank']}] ━━━")
            print("Q:", to_text(card.question()).replace("\n", "\n   "))
            ans = to_text(card.answer())
            q = to_text(card.question())
            if ans.startswith(q):
                ans = ans[len(q):].strip()
            print("A:", ans.replace("\n", "\n   "))
            print()
        col.close()


if __name__ == "__main__":
    main()
