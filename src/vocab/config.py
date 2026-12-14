"""Config loading and repository paths."""
from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[2]


@dataclass
class Paths:
    root: Path = ROOT

    @property
    def data(self) -> Path:
        return self.root / "data"

    @property
    def cache_dir(self) -> Path:  # Claude-written content
        return self.data / "cache"

    @property
    def state(self) -> Path:  # committed build state (manifest, sticky choices)
        return self.data / "state"

    @property
    def build(self) -> Path:  # committed build reports (worklist, pending)
        return self.data / "build"

    @property
    def downloads(self) -> Path:  # NOT committed: raw sources
        return self.root / ".cache" / "sources"

    @property
    def dist(self) -> Path:
        return self.root / "dist"


@dataclass
class Config:
    start_rank: int = 1
    deck_size: int = 50
    batch_size: int = 50
    reverse_cards: bool = True
    show_english: bool = True
    max_clozes_per_word: int = 2
    sentence_min_words: int = 3
    sentence_max_words: int = 10
    frequency_top_n: int = 20000
    sources: dict = field(default_factory=dict)
    paths: Paths = field(default_factory=Paths)

    @classmethod
    def load(cls, path: Path | None = None, root: Path | None = None) -> "Config":
        paths = Paths(root) if root else Paths()
        path = path or paths.root / "config.yaml"
        raw = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
        known = {k: v for k, v in raw.items() if k in cls.__dataclass_fields__}
        return cls(**known, paths=paths)
