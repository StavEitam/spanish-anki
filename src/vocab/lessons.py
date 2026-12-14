"""Cut the word list into small, related lessons (see data/topics.yaml).

1. Frequency first: words are split into stages of STAGE_SIZE (100) by rank, so the
   most useful words are still learned first; within a stage every word is common.
2. Inside a stage, words are grouped by theme. A theme with MIN_SIZE..MAX_SIZE words
   is one lesson; a bigger one is split into balanced lessons of ~TARGET; themes too
   small for a lesson are pooled into mixed lessons.
3. Easily confused pairs are moved apart by swapping words between lessons.
4. Lessons in a stage are ordered by their average rank.

Deterministic: the same words always give the same lessons and ids.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from pathlib import Path

import yaml

STAGE_SIZE = 100
TARGET, MIN_SIZE, MAX_SIZE = 8, 5, 10
MIXED_HE = "מילים שימושיות"


@dataclass
class Lesson:
    id: str
    stage: int
    title: str
    theme: str
    words: list[str] = field(default_factory=list)


@dataclass
class Topics:
    theme_of: dict[str, str]
    title: dict[str, str]
    order: list[str]
    separate: list[tuple[str, str]]

    @classmethod
    def load(cls, path: Path) -> "Topics":
        if not path.exists():
            return cls({}, {}, [], [])
        raw = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
        theme_of: dict[str, str] = {}
        title, order = {}, []
        for t in raw.get("themes", []):
            title[t["id"]] = t["he"]
            order.append(t["id"])
            for w in t.get("words", []):
                theme_of.setdefault(str(w), t["id"])
        sep = [tuple(map(str, p)) for p in raw.get("separate", [])]
        return cls(theme_of, title, order, sep)


def _chunks(items: list, n_chunks: int) -> list[list]:
    """Split into n_chunks balanced consecutive pieces."""
    out, start = [], 0
    for k in range(n_chunks):
        size = len(items) // n_chunks + (1 if k < len(items) % n_chunks else 0)
        out.append(items[start:start + size])
        start += size
    return out


def _conflicts(words: list[str], separate: list[tuple[str, str]]) -> list[tuple[str, str]]:
    s = set(words)
    return [(a, b) for a, b in separate if a in s and b in s]


def _fix_conflicts(lessons: list[Lesson], separate, rank: dict[str, int],
                   theme_of: dict[str, str]) -> None:
    """Swap words between lessons of a stage until no lesson holds a confusable pair,
    preferring swaps that keep each word in a lesson of its own theme."""
    stuck: set[tuple[str, str]] = set()
    for _ in range(200):
        bad = [(L, a, b) for L in lessons for a, b in _conflicts(L.words, separate)
               if (a, b) not in stuck]
        if not bad:
            return
        L, a, b = bad[0]
        w = max(a, b, key=lambda x: rank[x])                  # move the rarer one
        best = None
        for M in lessons:
            if M is L:
                continue
            for x in M.words:
                new_l = [y for y in L.words if y != w] + [x]
                new_m = [y for y in M.words if y != x] + [w]
                before = len(_conflicts(L.words, separate)) + len(_conflicts(M.words, separate))
                after = len(_conflicts(new_l, separate)) + len(_conflicts(new_m, separate))
                if after >= before:
                    continue
                fit = (theme_of.get(w) == M.theme) + (theme_of.get(x) == L.theme)
                key = (-fit, abs(rank[x] - rank[w]), x)
                if best is None or key < best[0]:
                    best = (key, M, x, new_l, new_m)
        if best is None:
            stuck.add((a, b))
            continue
        _, M, x, L.words, M.words = best


def build_lessons(words: list[tuple[str, int]], topics: Topics) -> list[Lesson]:
    """words: (lemma, rank) for every word that has content, any order."""
    rank = dict(words)
    ordered = sorted(words, key=lambda x: x[1])
    lessons: list[Lesson] = []
    for s0 in range(0, len(ordered), STAGE_SIZE):
        stage_no = s0 // STAGE_SIZE + 1
        stage = [w for w, _ in ordered[s0:s0 + STAGE_SIZE]]
        groups: dict[str, list[str]] = {}
        for w in stage:
            groups.setdefault(topics.theme_of.get(w, ""), []).append(w)
        stage_lessons: list[Lesson] = []
        pool: list[str] = []
        pool_themes: list[str] = []
        for theme, ws in sorted(groups.items(), key=lambda kv: sum(rank[w] for w in kv[1]) / len(kv[1])):
            if theme and len(ws) >= MIN_SIZE:
                n = max(1, math.ceil(len(ws) / MAX_SIZE), round(len(ws) / TARGET))
                for part in _chunks(ws, n):
                    stage_lessons.append(Lesson("", stage_no, topics.title[theme], theme, part))
            else:
                pool += ws
                if theme:
                    pool_themes.append(topics.title[theme])
        if pool:
            n = max(1, math.ceil(len(pool) / MAX_SIZE), round(len(pool) / TARGET))
            if len(pool) < MIN_SIZE and stage_lessons:
                # too few for a lesson of their own: add to the smallest lessons
                for w in pool:
                    min(stage_lessons, key=lambda L: len(L.words)).words.append(w)
            else:
                title = MIXED_HE
                for part in _chunks(pool, n):
                    stage_lessons.append(Lesson("", stage_no, title, "mixed", part))
        _fix_conflicts(stage_lessons, topics.separate, rank, topics.theme_of)
        for L in stage_lessons:
            L.words.sort(key=lambda w: rank[w])
        stage_lessons.sort(key=lambda L: (sum(rank[w] for w in L.words) / len(L.words), L.words[0]))
        # number repeated titles inside a stage: "זמן (1)", "זמן (2)"
        seen: dict[str, int] = {}
        for L in stage_lessons:
            seen[L.title] = seen.get(L.title, 0) + 1
        count: dict[str, int] = {}
        for k, L in enumerate(stage_lessons):
            if seen[L.title] > 1:
                count[L.title] = count.get(L.title, 0) + 1
                L.title = f"{L.title} ({count[L.title]})"
            L.id = f"s{stage_no:02d}l{k + 1:02d}"
        lessons += stage_lessons
    return lessons
