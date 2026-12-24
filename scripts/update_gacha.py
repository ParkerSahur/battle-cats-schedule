#!/usr/bin/env python3
"""Build data/gacha.json from godfat's bc-en.yaml.

Usage:
  python scripts/update_gacha.py                 download, parse, write if changed
  python scripts/update_gacha.py --inspect       print the YAML's structure, write nothing
  python scripts/update_gacha.py --file x.yaml   use a local file instead of downloading

Exit codes: 0 = fine (changed or not), 1 = problem (gacha.json is left untouched).
"""
import argparse
import datetime as dt
import json
import os
import re
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

import yaml

SOURCE_URL = "https://gitlab.com/godfat/battle-cats-rolls/-/raw/master/build/bc-en.yaml"
OUTPUT = Path(__file__).resolve().parent.parent / "data" / "gacha.json"

KEEP_ENDED_DAYS = 3      # keep banners this long after they end
PERMANENT_DAYS = 180     # anything running longer than this counts as permanent
UBER_RARITY = 4          # 2 = Rare, 3 = Super Rare, 4 = Uber Rare, 5 = Legend Rare

# The source gives long marketing text. These give a card its short title.
KNOWN_BANNERS = [
    (r"platinum\s+capsules?", "Platinum Capsules"),
    (r"legend\s+capsules?", "Legend Capsules"),
    (r"uber\s?fest", "Uberfest"),
    (r"epic\s?fest", "Epicfest"),
    (r"super\s?fest", "Superfest"),
    (r"royal\s?fest", "Royal Fest"),
    (r"dynasty\s?fest", "Dynasty Fest"),
    (r"best of the best", "Best of the Best"),
    (r"nekoluga", "Tales of the Nekoluga"),
    (r"dynamites", "The Dynamites"),
    (r"vajiras", "Sengoku Wargods Vajiras"),
    (r"galaxy gals", "Cyber Academy Galaxy Gals"),
    (r"dragon emperors", "Lords of Destruction Dragon Emperors"),
    (r"ultra souls", "Ancient Heroes Ultra Souls"),
    (r"dark heroes", "Justice Strikes Back! Dark Heroes"),
    (r"almighties", "The Almighties"),
    (r"iron legion", "Frontline Assault Iron Legion"),
    (r"elemental pixies", "Nature's Guardians Elemental Pixies"),
    (r"girls\s*(?:&|and)\s*monsters", "Girls & Monsters: Angels of Terror"),
    (r"red busters", "Red Busters"),
    (r"air busters", "Air Busters"),
    (r"metal busters", "Metal Busters"),
    (r"wave busters", "Wave Busters"),
    (r"colossus busters", "Colossus Busters"),
]
# "...excluding Uberfest cats" must not turn a banner into an Uberfest.
EXCLUSION = re.compile(r"\b(?:exclud\w+|except\w*|without|not\s+includ\w+|does not|do not)\b[^.!?\n]*", re.I)


class SourceError(Exception):
    """The YAML does not look the way this script expects."""


# ---------- loading ----------

def download():
    """Download to a temp file and return its path. The caller deletes it."""
    fd, path = tempfile.mkstemp(suffix=".yaml")
    os.close(fd)
    try:
        for attempt in range(1, 4):
            try:
                req = urllib.request.Request(SOURCE_URL, headers={"User-Agent": "battle-cats-schedule/1.0"})
                with urllib.request.urlopen(req, timeout=90) as res, open(path, "wb") as out:
                    while chunk := res.read(1 << 16):
                        out.write(chunk)
                return path
            except OSError as err:
                print(f"Download attempt {attempt} failed: {err}", file=sys.stderr)
                if attempt == 3:
                    raise
                time.sleep(5 * attempt)
    except BaseException:
        os.unlink(path)
        raise


def load_source(local_file=None):
    path = local_file or download()
    try:
        with open(path, "rb") as f:
            # The C loader is ~10x faster; fall back when it is not available.
            data = yaml.load(f, Loader=getattr(yaml, "CSafeLoader", yaml.SafeLoader))
    finally:
        if not local_file:
            os.unlink(path)
    if not isinstance(data, dict):
        raise SourceError("the top level is not a mapping")
    for key in ("cats", "gacha", "events"):
        if not isinstance(data.get(key), dict) or not data[key]:
            raise SourceError(f"missing or empty '{key}' (found: {list(data)[:10]})")
    return data


def inspect(data):
    """Print a short outline, never the whole file."""
    for key in ("events", "gacha", "cats"):
        section = data[key]
        print(f"\n== {key}: {len(section)} entries")
        items = list(section.items())
        for k, v in (items[-2:] if key == "events" else items[:2]):
            print(f"  {k!r}: {str(v)[:600]}")


# ---------- parsing ----------

def to_date(value):
    if isinstance(value, dt.datetime):
        return value.date()
    if isinstance(value, dt.date):
        return value
    if isinstance(value, str):
        try:
            return dt.date.fromisoformat(value.strip()[:10])
        except ValueError:
            pass
    return None


def cat_name(cat):
    name = cat.get("name") if isinstance(cat, dict) else cat
    if isinstance(name, list):           # one name per form; the first is the normal form
        name = next((n for n in name if n), None)
    return str(name).strip() if name else None


def index_ubers(cats):
    """Return {cat_id: name} for Uber Rares.

    Handles both layouts: {id: {name, rarity}} and {rarity: {id: {name}}}.
    """
    ubers = {}
    for key, value in cats.items():
        if not isinstance(value, dict):
            continue
        if "name" in value:
            if value.get("rarity") == UBER_RARITY and cat_name(value):
                ubers[int(key)] = cat_name(value)
        elif str(key) == str(UBER_RARITY):
            for cat_id, cat in value.items():
                if cat_name(cat):
                    ubers[int(cat_id)] = cat_name(cat)
    if not ubers:
        raise SourceError("no Uber Rare cats found in 'cats'")
    return ubers


def pool_ids(pool):
    cats = pool.get("cats") if isinstance(pool, dict) else pool
    if isinstance(cats, dict):           # grouped by rarity
        cats = [c for group in cats.values() for c in (group or [])]
    return [int(c) for c in cats or []]


def clean(text):
    return re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", str(text or ""))).strip()


def fest_type(text):
    text = EXCLUSION.sub("", text)
    hits = [(m.start(), kind) for kind in ("uberfest", "epicfest", "superfest")
            if (m := re.search(kind.replace("fest", r"\s?fest"), text, re.I))]
    return min(hits)[1] if hits else None


def short_name(text):
    searchable = EXCLUSION.sub("", text)
    hits = [(m.start(), title) for pattern, title in KNOWN_BANNERS
            if (m := re.search(pattern, searchable, re.I))]
    if hits:
        return min(hits)[1]
    first = re.split(r"(?<=[.!?])\s|\s[(~]", text, maxsplit=1)[0]
    return first if len(first) <= 70 else first[:67].rsplit(" ", 1)[0] + "…"


def build(data, today):
    """Return (banners, permanent)."""
    ubers = index_ubers(data["cats"])
    pools = {str(k): v for k, v in data["gacha"].items()}
    cutoff = today - dt.timedelta(days=KEEP_ENDED_DAYS)
    banners, permanent, dated, missing_pool = [], [], 0, []

    for key, event in data["events"].items():
        if not isinstance(event, dict):
            continue
        start = to_date(event.get("start_on", event.get("start_at")))
        end = to_date(event.get("end_on", event.get("end_at")))
        if not start or not end:
            continue
        dated += 1
        if end < cutoff:
            continue

        pool = pools.get(str(event.get("id")))
        if pool is None:
            missing_pool.append(str(key))
        text = clean(event.get("name")) or clean(pool.get("name") if isinstance(pool, dict) else "")
        text = text or f"Banner {event.get('id')}"
        rate = event.get("uber")
        capsule = event.get("platinum")  # "platinum" / "legend" on ticket capsules

        name = short_name(text)
        if capsule:
            name = "Legend Capsules" if "legend" in str(capsule).lower() else "Platinum Capsules"
        banner = {
            "id": str(key),
            "name": name,
            "description": text,
            "start_date": start.isoformat(),
            "end_date": end.isoformat(),
            "guaranteed": bool(event.get("guaranteed")),
            "step_up": bool(event.get("step_up")),
            "fest_type": None if capsule else fest_type(text),
            # Source rates are out of 10000; stored as a percentage.
            "uber_rate": round(rate / 100, 2) if isinstance(rate, (int, float)) else None,
            "ubers": list(dict.fromkeys(ubers[c] for c in pool_ids(pool) if c in ubers)),
        }
        is_permanent = bool(capsule) or (end - start).days > PERMANENT_DAYS
        (permanent if is_permanent else banners).append(banner)

    if not dated:
        sample = next(iter(data["events"].values()))
        raise SourceError(f"no event has readable dates; first event: {str(sample)[:300]}")
    everything = banners + permanent
    if everything and not any(b["ubers"] for b in everything):
        raise SourceError("banners were found, but none could be matched to any Ubers")
    if missing_pool:
        print(f"Warning: no cat pool for {', '.join(missing_pool)}", file=sys.stderr)

    order = lambda b: (b["start_date"], b["end_date"], b["id"])
    return sorted(banners, key=order), sorted(permanent, key=order)


# ---------- writing ----------

def unchanged(old, banners, permanent, today):
    """True when a write would bring no new information.

    Banners that merely aged out are ignored: the page hides them by itself, and
    rewriting the file just to drop them would cost a Netlify deploy.
    """
    if not old:
        return False
    cutoff = (today - dt.timedelta(days=KEEP_ENDED_DAYS)).isoformat()
    fresh = lambda items: [b for b in items if b["end_date"] >= cutoff]
    return (bool(old.get("last_updated"))
            and fresh(old.get("banners", [])) == banners
            and fresh(old.get("permanent", [])) == permanent)


def main(argv=None):
    parser = argparse.ArgumentParser()
    parser.add_argument("--file", help="read this YAML instead of downloading")
    parser.add_argument("--inspect", action="store_true", help="print the structure and stop")
    parser.add_argument("--output", type=Path, default=OUTPUT)
    parser.add_argument("--today", type=dt.date.fromisoformat, help="pretend it is this date (testing)")
    args = parser.parse_args(argv)
    now = dt.datetime.now(dt.timezone.utc)
    today = args.today or now.date()

    try:
        data = load_source(args.file)
        if args.inspect:
            inspect(data)
            return 0
        banners, permanent = build(data, today)
    except (SourceError, OSError, yaml.YAMLError) as err:
        print(f"ERROR: {err}\ngacha.json was not touched. Try --inspect to see the source.", file=sys.stderr)
        return 1

    try:
        old = json.loads(args.output.read_text("utf-8"))
    except (FileNotFoundError, json.JSONDecodeError):
        old = None

    print(f"Parsed {len(banners)} banners and {len(permanent)} permanent ones.")
    if unchanged(old, banners, permanent, today):
        print("No banner changes. File left alone.")
        return 0

    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps({
        "last_updated": now.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "banners": banners,
        "permanent": permanent,
    }, ensure_ascii=False, indent=1) + "\n", "utf-8")
    for b in banners + permanent:
        print(f"  {b['start_date']} to {b['end_date']}  {b['name']} ({len(b['ubers'])} Ubers)")
    print(f"Wrote {args.output}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
