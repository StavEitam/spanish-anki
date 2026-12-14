import json
from pathlib import Path

from vocab.lessons import MAX_SIZE, STAGE_SIZE, Topics, build_lessons

ROOT = Path(__file__).resolve().parents[1]


def _real():
    deck = json.loads((ROOT / "web/data/deck.json").read_text(encoding="utf-8"))
    words = [(w["lemma"], w["rank"]) for w in deck["words"]]
    return words, Topics.load(ROOT / "data/topics.yaml")


def test_lessons_cover_every_word_once_and_stay_frequency_first():
    words, topics = _real()
    lessons = build_lessons(words, topics)
    flat = [w for L in lessons for w in L.words]
    assert sorted(flat) == sorted(w for w, _ in words)
    rank = dict(words)
    for L in lessons:  # every word of a lesson lies inside its stage of ranks
        stage_ranks = sorted(rank.values())[(L.stage - 1) * STAGE_SIZE:L.stage * STAGE_SIZE]
        assert all(stage_ranks[0] <= rank[w] <= stage_ranks[-1] for w in L.words)


def test_lessons_are_small_and_never_hold_a_confusable_pair():
    words, topics = _real()
    lessons = build_lessons(words, topics)
    stage_size = {}
    for L in lessons:
        stage_size[L.stage] = stage_size.get(L.stage, 0) + len(L.words)
    for L in lessons:  # a stage still being filled may hold fewer than 3 words
        assert min(3, stage_size[L.stage]) <= len(L.words) <= MAX_SIZE + 2, (L.id, L.words)
        for a, b in topics.separate:
            assert not (a in L.words and b in L.words), (L.id, a, b)


def test_lessons_are_deterministic_and_ids_unique():
    words, topics = _real()
    a = [(L.id, L.words) for L in build_lessons(words, topics)]
    b = [(L.id, L.words) for L in build_lessons(list(reversed(words)), topics)]
    assert a == b
    assert len({i for i, _ in a}) == len(a)
