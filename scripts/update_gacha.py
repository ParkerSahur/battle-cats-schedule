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
import urllib.parse
import urllib.request
from pathlib import Path

import yaml

SOURCE_URL = "https://gitlab.com/godfat/battle-cats-rolls/-/raw/master/build/bc-en.yaml"
OUTPUT = Path(__file__).resolve().parent.parent / "data" / "gacha.json"

KEEP_ENDED_DAYS = 3      # keep banners this long after they end
PERMANENT_DAYS = 180     # anything running longer than this counts as permanent
UBER_RARITY = 4          # 2 = Rare, 3 = Super Rare, 4 = Uber Rare, 5 = Legend Rare

# Every cat pool in the source says which set it belongs to ('series_id').
# These are the titles shown on the cards. A set missing here keeps the source's own name.
SERIES_NAMES = {
    0: "Nekoluga Family", 1: "Dynamites", 2: "Wargods Vajiras", 3: "Galaxy Gals",
    4: "Dragon Emperors", 5: "Red Busters", 6: "Ultra Souls", 7: "Dark Heroes",
    9: "Xmas Gals", 18: "The Almighties", 19: "Uberfest", 22: "Air Busters",
    24: "Iron Legion", 27: "Epicfest", 28: "Girls & Monsters", 32: "Metal Busters",
    33: "Elemental Pixies", 35: "Best of the Best", 42: "Superfest", 45: "Wave Busters",
    50: "Royalfest", 56: "Colossus Busters",
}

# Fest exclusives. Uberfest has the first group, Epicfest the second, Superfest both.
UBERFEST_EXCLUSIVES = {270, 319, 381, 530, 586, 642, 691, 780, 838}  # Baby Gao, Miko Mitama, ...
EPICFEST_EXCLUSIVES = {334, 379, 442, 544, 610, 658, 706, 788, 860}  # Shadow Gao, Dark Mitama, ...
# Other limited cats that godfat's site also colors as exclusive (find_cat.rb): Pai-Pai, Emma, ...
OTHER_EXCLUSIVES = {284, 287, 398, 436, 485, 521, 560, 613, 687, 759, 784, 811, 874, 887, 889}
FEST_MIN_UBERS = 50      # Fests are huge; smaller sets that borrow exclusives do not count
FEST_MIN_EXCLUSIVES = 3
FEST_NAMES = {"uberfest": "Uberfest", "epicfest": "Epicfest", "superfest": "Superfest"}

# Seed tracking. Rates are out of 10000, and pool order matters: the game picks
# a cat by its position in the pool, so never sort or de-duplicate these lists.
RATE_BASE = 10000
POOL_NAMES = {2: "rare", 3: "super", 4: "uber", 5: "legend"}

CAPSULE_NAMES = ("Platinum Capsule", "Legend Capsule")

WIKI_API = "https://battlecats.miraheze.org/w/api.php"
USER_AGENT = "battle-cats-schedule/1.0"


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
                req = urllib.request.Request(SOURCE_URL, headers={"User-Agent": USER_AGENT})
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


def index_cats(cats):
    """Return {cat_id: {"name", "rarity"}} for every cat.

    Handles both layouts: {id: {name, rarity}} and {rarity: {id: {name}}}.
    """
    found = {}
    for key, value in cats.items():
        if not isinstance(value, dict):
            continue
        group = {key: value} if "name" in value else value
        for cat_id, cat in group.items():
            rarity = cat.get("rarity") if "name" in value else int(key)
            found[int(cat_id)] = {"name": cat_name(cat) or f"Cat {cat_id}", "rarity": rarity}
    return found


def index_ubers(cats):
    """Return {cat_id: name} for Uber Rares."""
    ubers = {i: c["name"] for i, c in index_cats(cats).items() if c["rarity"] == UBER_RARITY}
    if not ubers:
        raise SourceError("no Uber Rare cats found in 'cats'")
    return ubers


def pool_ids(pool):
    cats = pool.get("cats") if isinstance(pool, dict) else pool
    if isinstance(cats, dict):           # grouped by rarity
        cats = [c for group in cats.values() for c in (group or [])]
    return [int(c) for c in cats or []]


def seed_rates(event):
    """Drop rates out of 10000. Legend Rare is whatever the others leave over, as in godfat's code."""
    rare, supa, uber = (int(event.get(k) or 0) for k in ("rare", "supa", "uber"))
    return {"rare": rare, "super": supa, "uber": uber, "legend": RATE_BASE - rare - supa - uber}


def seed_pools(cat_ids, cats):
    """Split a pool by rarity, keeping the source's order.

    If any cat is unknown, positions cannot be trusted, so every pool is left empty
    (godfat's site also shows no tracks for such a banner).
    """
    pools = {name: [] for name in POOL_NAMES.values()}
    if all(c in cats for c in cat_ids):
        for c in cat_ids:
            if cats[c]["rarity"] in POOL_NAMES:
                pools[POOL_NAMES[cats[c]["rarity"]]].append(c)
    return pools


def cats_in(banners, cats):
    """{id: {name, rarity}} for the cats these banners use, so names are stored only once.

    Exclusive cats also get "exclusive": true.
    """
    used = {c for b in banners for pool in b["pools"].values() for c in pool}
    exclusive = UBERFEST_EXCLUSIVES | EPICFEST_EXCLUSIVES | OTHER_EXCLUSIVES
    return {str(c): {**cats[c], **({"exclusive": True} if c in exclusive else {})} for c in sorted(used)}


def clean(text):
    return re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", str(text or ""))).strip()


def fest_type(uber_ids, series_id):
    """Which Fest this is, judged by the exclusives in the pool."""
    ids = set(uber_ids)
    if len(ids) >= FEST_MIN_UBERS:
        light = len(ids & UBERFEST_EXCLUSIVES) >= FEST_MIN_EXCLUSIVES
        dark = len(ids & EPICFEST_EXCLUSIVES) >= FEST_MIN_EXCLUSIVES
        if light and dark:
            return "superfest"
        if light:
            return "uberfest"
        if dark:
            return "epicfest"
    return {19: "uberfest", 27: "epicfest", 42: "superfest"}.get(series_id)


def set_name(pool, uber_ids, pools, ubers):
    """The banner's set name, or None when the pool cannot be identified."""
    series = pool.get("series_id")
    if series in SERIES_NAMES:
        return SERIES_NAMES[series]
    if clean(pool.get("name")).isascii() and clean(pool.get("name")):
        return clean(pool.get("name"))
    # Unlabelled pool: borrow the name of the known set that shares most of its Ubers.
    ids = set(uber_ids)
    best, best_score = None, 0.6
    for other in pools.values():
        if not isinstance(other, dict) or other.get("series_id") not in SERIES_NAMES:
            continue
        theirs = {c for c in pool_ids(other) if c in ubers}
        score = len(ids & theirs) / len(ids | theirs) if ids | theirs else 0
        if score > best_score:
            best, best_score = SERIES_NAMES[other["series_id"]], score
    return best


def version_of(event):
    try:
        return int(event.get("version") or 0)
    except ValueError:
        return 0


def newest_records(events):
    """Drop repeats of one banner left over from older game versions.

    Only records with the same gacha ID, dates and options count as repeats.
    """
    newest = {}
    for key, event in events.items():
        if not isinstance(event, dict):
            continue
        same = tuple(str(event.get(f)) for f in
                     ("id", "start_on", "start_at", "end_on", "end_at", "guaranteed", "step_up", "platinum"))
        if same not in newest or version_of(event) >= version_of(newest[same][1]):
            newest[same] = (key, event)
    return newest.values()


def best_capsules(items):
    """Keep one Platinum and one Legend Capsule out of all the old versions.

    The winner has the most Ubers; ties go to the latest start, then the highest gacha ID.
    """
    best, others = {}, []
    rank = lambda b: (len(b["ubers"]), b["start_date"], b["gacha_id"])
    for banner in items:
        name = banner["name"]
        if name not in CAPSULE_NAMES:
            others.append(banner)
        elif name not in best or rank(banner) > rank(best[name]):
            best[name] = banner
    return others + list(best.values())


def extra_days(group, kind):
    """When Guaranteed or Step-Up starts and ends for entries of one banner, as (start, end).

    `kind` is "guaranteed" or "step_up". It ends when a later entry begins without it,
    or else with the banner. (None, None) if no entry has it.
    """
    starts = [b["start_date"] for b in group if b[kind]]
    if not starts:
        return None, None
    without = [b["start_date"] for b in group if not b[kind] and b["start_date"] > max(starts)]
    return min(starts), min(without, default=group[0]["end_date"])


def merge_same_ending(banners):
    """Show a banner once when several entries for it end at the same time.

    The entry with the most Ubers (then the highest gacha ID) wins. It takes the
    earliest start date of the group, and keeps Guaranteed / Step-Up if any had it,
    with the days that was true (often shorter than the banner's own run).
    Entries that end on different dates stay separate.
    """
    groups = {}
    for banner in banners:
        groups.setdefault((banner["name"].strip().casefold(), banner["end_date"]), []).append(banner)
    rank = lambda b: (len(b["ubers"]), b["gacha_id"], b["start_date"])
    merged = []
    for group in groups.values():
        banner = {**max(group, key=rank), "start_date": min(b["start_date"] for b in group)}
        for kind in ("guaranteed", "step_up"):
            banner[kind] = any(b[kind] for b in group)
            banner[f"{kind}_start"], banner[f"{kind}_end"] = extra_days(group, kind)
        merged.append(banner)
    return merged


def build(data, today):
    """Return (banners, permanent)."""
    cats = index_cats(data["cats"])
    ubers = index_ubers(data["cats"])
    pools = {str(k): v for k, v in data["gacha"].items()}
    cutoff = today - dt.timedelta(days=KEEP_ENDED_DAYS)
    banners, permanent, dated, missing_pool = [], [], 0, []

    for key, event in newest_records(data["events"]):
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
        pool = pool if isinstance(pool, dict) else {"cats": pool}
        uber_ids = list(dict.fromkeys(c for c in pool_ids(pool) if c in ubers))
        text = clean(event.get("name"))
        rate = event.get("uber")
        capsule = str(event.get("platinum") or "").lower()  # "platinum" / "legend" on ticket capsules

        if capsule:
            fest = None
            name = CAPSULE_NAMES[1] if "legend" in capsule else CAPSULE_NAMES[0]
        else:
            fest = fest_type(uber_ids, pool.get("series_id"))
            name = FEST_NAMES.get(fest) or set_name(pool, uber_ids, pools, ubers)
        name = name or text or f"Banner {event.get('id')}"
        banner = {
            "id": str(key),
            "gacha_id": int(event.get("id") or 0),
            "name": name,
            "description": text or name,
            "start_date": start.isoformat(),
            "end_date": end.isoformat(),
            "guaranteed": bool(event.get("guaranteed")),
            "guaranteed_start": start.isoformat() if event.get("guaranteed") else None,
            "guaranteed_end": end.isoformat() if event.get("guaranteed") else None,
            "step_up": bool(event.get("step_up")),
            "step_up_start": start.isoformat() if event.get("step_up") else None,
            "step_up_end": end.isoformat() if event.get("step_up") else None,
            "fest_type": fest,
            # Source rates are out of 10000; stored as a percentage.
            "uber_rate": round(rate / 100, 2) if isinstance(rate, (int, float)) else None,
            "ubers": list(dict.fromkeys(ubers[c] for c in uber_ids)),
            "banner_image": None,
            "rates": seed_rates(event),
            "pools": seed_pools(pool_ids(pool), cats),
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
    return sorted(merge_same_ending(banners), key=order), sorted(best_capsules(permanent), key=order)


# ---------- banner artwork ----------

def wiki_images(gacha_id):
    """Files on the wiki whose names start with Gatya_bnr{gacha_id}."""
    query = urllib.parse.urlencode({
        "action": "query", "format": "json", "list": "allimages",
        "aiprefix": f"Gatya bnr{gacha_id}", "aiprop": "url", "ailimit": 50,
    })
    req = urllib.request.Request(f"{WIKI_API}?{query}", headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=30) as res:
        return json.load(res)["query"]["allimages"]


def pick_image(files, gacha_id):
    """Prefer the English banner, then the unsuffixed one. None if neither exists."""
    for suffix in (r"[ _-]en", ""):
        # The exact pattern stops id 94 from matching the files of id 940.
        pattern = rf"gatya[ _]bnr{gacha_id}{suffix}\.(?:png|jpg|webp)"
        for file in files:
            if re.fullmatch(pattern, file.get("name", ""), re.I) and str(file.get("url", "")).startswith("https://"):
                return file["url"]
    return None


def add_images(banners, old, fetch=wiki_images):
    """Fill in banner_image.

    Images already in gacha.json are reused. If the wiki cannot be reached, the
    rest stay null, so an outage never changes the file.
    """
    known = {b.get("gacha_id"): b["banner_image"]
             for b in (old or {}).get("banners", []) + (old or {}).get("permanent", [])
             if b.get("banner_image")}
    reachable = True
    for banner in banners:
        gacha_id = banner["gacha_id"]
        if gacha_id not in known and reachable:
            try:
                known[gacha_id] = pick_image(fetch(gacha_id), gacha_id)
                time.sleep(0.2)  # be gentle with the wiki
            except (OSError, ValueError, KeyError, TypeError) as err:
                print(f"Warning: banner artwork lookup failed: {err}", file=sys.stderr)
                reachable = False
        banner["banner_image"] = known.get(gacha_id)


# ---------- writing ----------

def to_json(data):
    """Valid JSON with one line per banner and per cat: small, and easy to read in a diff."""
    line = lambda value: json.dumps(value, ensure_ascii=False, separators=(",", ":"))
    parts = []
    for key, value in data.items():
        if isinstance(value, dict) and value:
            body = ",\n".join(f"{line(k)}:{line(v)}" for k, v in value.items())
            value = "{\n" + body + "\n}"
        elif isinstance(value, list) and value:
            value = "[\n" + ",\n".join(line(v) for v in value) + "\n]"
        else:
            value = line(value)
        parts.append(f"{line(key)}:{value}")
    return "{\n" + ",\n".join(parts) + "\n}\n"


def unchanged(old, banners, permanent, cats, today):
    """True when a write would bring no new information.

    Banners that merely aged out are ignored: the page hides them by itself, and
    rewriting the file just to drop them (or their cats) would cost a Netlify deploy.
    """
    if not old:
        return False
    cutoff = (today - dt.timedelta(days=KEEP_ENDED_DAYS)).isoformat()
    fresh = lambda items: [b for b in items if b["end_date"] >= cutoff]
    old_cats = old.get("cats", {})
    return (bool(old.get("last_updated"))
            and all(old_cats.get(key) == cat for key, cat in cats.items())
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
        cats = cats_in(banners + permanent, index_cats(data["cats"]))
    except (SourceError, OSError, yaml.YAMLError) as err:
        print(f"ERROR: {err}\ngacha.json was not touched. Try --inspect to see the source.", file=sys.stderr)
        return 1

    try:
        old = json.loads(args.output.read_text("utf-8"))
    except (FileNotFoundError, json.JSONDecodeError):
        old = None

    add_images(banners + permanent, old)
    print(f"Parsed {len(banners)} banners and {len(permanent)} permanent ones.")
    if unchanged(old, banners, permanent, cats, today):
        print("No banner changes. File left alone.")
        return 0

    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(to_json({
        "last_updated": now.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "cats": cats,
        "banners": banners,
        "permanent": permanent,
    }), "utf-8")
    for b in banners + permanent:
        print(f"  {b['start_date']} to {b['end_date']}  {b['name']} ({len(b['ubers'])} Ubers)")
    print(f"Wrote {args.output}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
