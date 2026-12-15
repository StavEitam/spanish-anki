"""Download the open data sources, skipping files whose upstream did not change.

Each file is stored under .cache/sources/ together with the ETag / Last-Modified
seen at download time (meta.json). A conditional request (If-None-Match /
If-Modified-Since) lets the monthly Action skip unchanged sources cheaply.

The Wiktionary dump is ~1 GB, so it is streamed and filtered on the fly down to
the entries for words that appear in the frequency list (~10 MB gzipped).
"""
from __future__ import annotations

import gzip
import hashlib
import json
import shutil
import sys
import urllib.error
import urllib.request
from pathlib import Path

from .config import Config

TATOEBA_FILES = {
    "spa_sentences": "spa/spa_sentences.tsv.bz2",
    "heb_sentences": "heb/heb_sentences.tsv.bz2",
    "eng_sentences": "eng/eng_sentences.tsv.bz2",
    "spa_heb_links": "spa/spa-heb_links.tsv.bz2",
    "spa_eng_links": "spa/spa-eng_links.tsv.bz2",
    "heb_eng_links": "heb/heb-eng_links.tsv.bz2",
}
UA = "spanish-anki-builder/1.0 (+https://github.com)"


def _meta_path(cfg: Config) -> Path:
    return cfg.paths.downloads / "meta.json"


def _load_meta(cfg: Config) -> dict:
    p = _meta_path(cfg)
    return json.loads(p.read_text()) if p.exists() else {}


def _save_meta(cfg: Config, meta: dict) -> None:
    _meta_path(cfg).write_text(json.dumps(meta, indent=1, sort_keys=True))


def _open(url: str, prev: dict | None):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    if prev:
        if prev.get("etag"):
            req.add_header("If-None-Match", prev["etag"])
        if prev.get("last_modified"):
            req.add_header("If-Modified-Since", prev["last_modified"])
    try:
        return urllib.request.urlopen(req, timeout=120)
    except urllib.error.HTTPError as e:
        if e.code == 304:
            return None
        raise


def fetch(cfg: Config, name: str, url: str, filename: str, transform=None) -> tuple[Path, bool]:
    """Download url to downloads/filename. Returns (path, changed)."""
    cfg.paths.downloads.mkdir(parents=True, exist_ok=True)
    meta = _load_meta(cfg)
    dest = cfg.paths.downloads / filename
    prev = meta.get(name) if dest.exists() else None
    resp = _open(url, prev)
    if resp is None:
        print(f"  {name}: unchanged")
        return dest, False
    tmp = dest.with_suffix(dest.suffix + ".part")
    with resp:
        if transform:
            transform(resp, tmp)
        else:
            with open(tmp, "wb") as f:
                shutil.copyfileobj(resp, f)
        info = {"etag": resp.headers.get("ETag"), "last_modified": resp.headers.get("Last-Modified")}
    digest = hashlib.sha256(tmp.read_bytes()).hexdigest()
    changed = not prev or prev.get("sha256") != digest
    tmp.replace(dest)
    meta[name] = {**info, "sha256": digest, "url": url}
    _save_meta(cfg, meta)
    print(f"  {name}: {'updated' if changed else 'same content'}")
    return dest, changed


def _deck_lemmas(cfg: Config) -> set[str]:
    """Lemmas we write content for, and lemma targets of overrides: an infinitive
    such as "preferir" can be rare as a bare form, yet its entry holds the
    conjugation table."""
    out: set[str] = set()
    root = cfg.paths.root
    entries = root / "data" / "cache" / "entries.json"
    if entries.exists():
        data = json.loads(entries.read_text(encoding="utf-8"))
        out |= set(data.get("entries", data))
    overrides = root / "data" / "lemma_overrides.yaml"
    if overrides.exists():
        import yaml
        out |= {v for v in (yaml.safe_load(overrides.read_text(encoding="utf-8")) or {}).values() if isinstance(v, str)}
    return out


def _filter_key(cfg: Config, freq_path: Path) -> str:
    return hashlib.sha256("\n".join(sorted(_deck_lemmas(cfg))).encode()).hexdigest()[:16] + \
        hashlib.sha256(freq_path.read_bytes()).hexdigest()[:16]


def _wiktionary_filter(cfg: Config, freq_path: Path):
    """Return a transform that keeps only dump lines for words in the frequency list."""
    words = set()
    with open(freq_path, encoding="utf-8") as f:
        for i, line in enumerate(f):
            if i >= cfg.frequency_top_n:
                break
            words.add(line.split(" ")[0])
    words |= _deck_lemmas(cfg)

    def transform(resp, tmp: Path):
        kept = 0
        with gzip.open(tmp, "wt", encoding="utf-8") as out:
            for raw in resp:
                line = raw.decode("utf-8")
                w = json.loads(line).get("word", "")
                if w in words or w.lower() in words:
                    out.write(line)
                    kept += 1
        print(f"    kept {kept} Wiktionary entries")

    return transform


def fetch_all(cfg: Config) -> dict[str, bool]:
    """Fetch every source. Returns {name: changed}."""
    print("Fetching sources")
    changed = {}
    freq, changed["frequency"] = fetch(cfg, "frequency", cfg.sources["frequency"], "es_50k.txt")
    for name, rel in TATOEBA_FILES.items():
        _, changed[name] = fetch(cfg, name, f"{cfg.sources['tatoeba_base']}/{rel}", Path(rel).name)
    # the word filter changed (new frequency list or new deck lemmas) -> fresh Wiktionary pass
    key = _filter_key(cfg, freq)
    meta = _load_meta(cfg)
    if meta.get("wiktionary", {}).get("filter") != key:
        meta.pop("wiktionary", None)
        _save_meta(cfg, meta)
    _, changed["wiktionary"] = fetch(
        cfg, "wiktionary", cfg.sources["wiktionary"], "wiktionary_es.jsonl.gz",
        transform=_wiktionary_filter(cfg, freq),
    )
    meta = _load_meta(cfg)
    meta.setdefault("wiktionary", {})["filter"] = key
    _save_meta(cfg, meta)
    return changed


if __name__ == "__main__":
    c = fetch_all(Config.load())
    print(json.dumps(c))
    sys.exit(0)
