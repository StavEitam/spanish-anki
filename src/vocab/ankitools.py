"""Helpers around the official `anki` package: import a .apkg into a throwaway
collection exactly as Anki desktop would, and render cards as plain text."""
from __future__ import annotations

import html
import re
from pathlib import Path

from anki.collection import Collection, ImportAnkiPackageOptions, ImportAnkiPackageRequest
from anki.import_export_pb2 import ImportAnkiPackageUpdateCondition as Cond

IF_NEWER = Cond.IMPORT_ANKI_PACKAGE_UPDATE_CONDITION_IF_NEWER


def open_collection(path: Path) -> Collection:
    return Collection(str(path))


def import_apkg(col: Collection, apkg: Path, update_notes=IF_NEWER, update_notetypes=IF_NEWER):
    """Import with the settings recommended in docs/import-settings.md."""
    req = ImportAnkiPackageRequest(
        package_path=str(apkg),
        options=ImportAnkiPackageOptions(
            merge_notetypes=False, update_notes=update_notes,
            update_notetypes=update_notetypes, with_scheduling=False, with_deck_configs=False),
    )
    return col.import_anki_package(req)


_TAG = re.compile(r"<[^>]+>")


def to_text(s: str) -> str:
    s = re.sub(r"<style>.*?</style>", "", s, flags=re.S)
    s = re.sub(r"\[anki:play:[^\]]*\]", "🔊 ", s)
    s = re.sub(r"<br\s*/?>|</div>|</li>|<hr[^>]*>", "\n", s)
    s = re.sub(r"<li>", "  • ", s)
    s = html.unescape(_TAG.sub("", s))
    return "\n".join(l.strip() for l in s.splitlines() if l.strip())
