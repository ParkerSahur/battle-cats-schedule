#!/usr/bin/env python3
"""Build data/cat-stats.json: the raw stats of every cat in the English game.

Usage:
  python scripts/update_cat_stats.py                download, parse, write if changed
  python scripts/update_cat_stats.py --names x.yaml --stats folder
                                                    use local copies instead of downloading

Two sources are joined:
  - battlecatsinfo (MIT): stats, abilities and talents, from cat.tsv, catstat.tsv and units_scheme.json
  - godfat's bc-en.yaml: English names, and which cats, forms and talents the English game has

Cat IDs: battlecatsinfo counts from 0 and godfat from 1. This file uses godfat's, the same as
gacha.json, so battlecatsinfo's 25 is our 26. The icon folders keep battlecatsinfo's number.

Exit codes: 0 = fine (changed or not), 1 = problem (cat-stats.json is left untouched).
"""
import argparse
import json
import re
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

import yaml

import update_gacha as ug

STATS_URL = "https://raw.githubusercontent.com/battlecatsinfo/battlecatsinfo.github.io/HEAD/data/"
STATS_FILES = ("cat.tsv", "catstat.tsv", "units_scheme.json")
OUTPUT = Path(__file__).resolve().parent.parent / "data" / "cat-stats.json"

CONJURE = 43             # ability whose value is another cat's ID (the spirit)
TALENT_FIELDS = 14       # numbers per talent in cat.tsv
MAX_MISMATCH = 0.05      # more forms than this disagreeing with godfat means the join is wrong


# ---------- loading ----------

def download_stats(folder):
    """Save battlecatsinfo's three data files into `folder`."""
    for name in STATS_FILES:
        req = urllib.request.Request(STATS_URL + name, headers={"User-Agent": ug.USER_AGENT})
        for attempt in range(1, 4):
            try:
                with urllib.request.urlopen(req, timeout=60) as res:
                    (Path(folder) / name).write_bytes(res.read())
                break
            except OSError as err:
                print(f"Download attempt {attempt} for {name} failed: {err}", file=sys.stderr)
                if attempt == 3:
                    raise
                time.sleep(5 * attempt)


def read_tsv(path, needed):
    lines = path.read_text("utf-8").rstrip("\n").split("\n")
    header = lines[0].rstrip("\r").split("\t")
    if missing := set(needed) - set(header):
        raise ug.SourceError(f"{path.name} has no column {sorted(missing)}")
    return [dict(zip(header, line.rstrip("\r").split("\t"))) for line in lines[1:]]


def read_stats(folder):
    """Return (cats, forms, curves). Both lists are in battlecatsinfo's order, counting from 0."""
    folder = Path(folder)
    cats = read_tsv(folder / "cat.tsv", ("rarity", "level_curve", "egg_id", "talents"))
    rows = read_tsv(folder / "catstat.tsv", ("id", "health_point", "attack_frequency", "ability", "cd"))
    forms = [[] for _ in cats]
    for row in rows:
        forms[int(row["id"])].append(row)
    curves = json.loads((folder / "units_scheme.json").read_text("utf-8"))["levelcurves"]
    return cats, forms, curves


# ---------- parsing ----------

def number(text):
    value = float(text or 0)
    return int(value) if value.is_integer() else value


def trim(values):
    """Drop zeros from the end, so [8, 0, 0] is stored as [8]."""
    values = list(values)
    while values and not values[-1]:
        values.pop()
    return values


def parse_abilities(text):
    """'28&|21@20!50!120' becomes [[28], [21, 20, 50, 120]]: the ability number, then its values."""
    found = []
    for part in filter(None, text.split("|")):
        key, values = re.fullmatch(r"(\d+)[&@](.*)", part).groups()
        ability = [int(key)] + [number(v) for v in values.split("!") if v]
        if ability[0] == CONJURE:
            ability[1] += 1              # the spirit's ID, in our numbering
        found.append(ability)
    return found


def parse_form(row, name):
    """One form. Anything that is 0 or empty is left out. cat-stats-engine.js lists the keys."""
    get = lambda key: number(row[key])
    pre = [get(f"preswing_{i}") for i in (1, 2, 3)]
    # The engine works this out itself, so make sure the rule still holds.
    cycle = max(pre) + max(get("backswing"), get("time_between_attacks") - 1)
    if cycle != get("attack_frequency"):
        raise ug.SourceError(f"{name}: attack frequency is {get('attack_frequency')}, expected {cycle}")
    starts, lengths = ([number(v) for v in row[f"long_distance_{i}"].split("|") if v] for i in (1, 2))
    form = {
        "n": name,
        "hp": get("health_point"),
        "atk": trim(get(f"attack_power_{i}") for i in (1, 2, 3)),
        "pre": trim(pre),
        "back": get("backswing"),
        "tba": get("time_between_attacks"),
        "range": get("range"),
        "ld": [list(pair) for pair in zip(starts, lengths)],
        "speed": get("speed"),
        "kb": get("knockbacks"),
        "cost": get("price"),
        "cd": get("cd"),
        "type": get("attack_type"),
        "trait": get("trait"),
        "imu": get("immunity"),
        "ab": parse_abilities(row["ability"]),
        "abHits": get("ability_enabled"),
    }
    if form["abHits"] == 4:              # only the first hit: the usual case
        del form["abHits"]
    return {key: value for key, value in form.items() if value}


def parse_talents(text, english):
    """{"trait": bits, "list": [[number, max level, ultra, min1, max1, min2, max2...]]}, or None.

    Japan gets new talents first and they come last in the list, so only as many
    as the English game has are kept.
    """
    if not text or not english:
        return None
    values = [int(v) for v in text.split("|")]
    talents = []
    for i in range(1, len(values) - TALENT_FIELDS + 1, TALENT_FIELDS):
        t = values[i:i + TALENT_FIELDS]
        if t[0]:
            talents.append(t[:1] + [t[1] or 1, int(t[13] == 1)] + trim(t[2:10]))
    talents = talents[:len(english)]
    levels = [t.get("max_level", 1) if isinstance(t, dict) else 1 for t in english.values()]
    if [t[1] for t in talents] != levels:
        raise ug.SourceError(f"talents do not line up with the English ones: {talents} / {english}")
    return {"trait": values[0], "list": talents}


def is_real_name(name):
    """godfat fills gaps with names like '730_1', or leaves them in Japanese."""
    name = (name or "").strip()
    return bool(name) and not re.fullmatch(r"\d+_\d+|.*[\u3040-\u30ff\u4e00-\u9fff].*", name)


def name_spirits(cats):
    """Spirits (summoned by Conjure) have no name in the source: call them after their summoner."""
    for cat in list(cats.values()):
        for form in cat["forms"]:
            for ability in form.get("ab", []):
                spirit = cats.get(str(ability[1])) if ability[0] == CONJURE else None
                for target in spirit["forms"] if spirit else []:
                    target["n"] = target["n"] or f"{form['n']} (Spirit)"
    for cat_id, cat in cats.items():
        for i, form in enumerate(cat["forms"], 1):
            form["n"] = form["n"] or f"Cat {cat_id} (Form {i})"


def mismatches(form, english):
    """Names of the stats where the two sources disagree."""
    pairs = {"hp": "health", "cost": "cost", "range": "range", "kb": "knockbacks", "speed": "speed"}
    wrong = [ours for ours, theirs in pairs.items() if form.get(ours, 0) != english.get(theirs, 0)]
    if form.get("atk", [0])[0] != english.get("damage_0", 0):
        wrong.append("atk")
    return wrong


def build(names, stats):
    """Return {"curves", "cats"} for every cat in the English game.

    `names` is the 'cats' section of bc-en.yaml, `stats` comes from read_stats().
    """
    infos, all_forms, curves = stats
    cats, checked, differing, skipped = {}, 0, [], []
    for cat_id, english in sorted(names.items()):
        index = cat_id - 1
        if index >= len(infos) or not all_forms[index]:
            skipped.append(cat_id)
            continue
        info = infos[index]
        forms = []
        for row, name, theirs in zip(all_forms[index], english["name"], english.get("stat", [])):
            form = parse_form(row, name.strip() if is_real_name(name) else "")
            form.setdefault("n", "")
            checked += 1
            if wrong := mismatches(form, theirs):
                differing.append(f"{cat_id} {name}: {', '.join(wrong)}")
            forms.append(form)
        cat = {
            "rarity": int(info["rarity"]),
            "max": english["max_level"],
            "curve": int(info["level_curve"] or 0),
            "forms": forms,
        }
        if info["egg_id"]:               # Ancient Eggs share their first pictures
            cat["egg"] = [int(e) for e in info["egg_id"].split(",")]
        if talents := parse_talents(info["talents"], english.get("talent")):
            cat["talents"] = talents
        cats[str(cat_id)] = cat

    if not cats:
        raise ug.SourceError("no cat is in both sources")
    if skipped:
        print(f"Warning: no stats yet for cats {skipped}", file=sys.stderr)
    if differing:
        print(f"Warning: {len(differing)} forms differ from godfat's stats:", *differing[:20],
              sep="\n  ", file=sys.stderr)
    if len(differing) > checked * MAX_MISMATCH:
        raise ug.SourceError("too many stats disagree. Did one source renumber its cats?")
    name_spirits(cats)
    return {"curves": {str(i): curve for i, curve in enumerate(curves)}, "cats": cats}


def main(argv=None):
    parser = argparse.ArgumentParser()
    parser.add_argument("--names", help="read this bc-en.yaml instead of downloading")
    parser.add_argument("--stats", help="read battlecatsinfo's data files from this folder")
    parser.add_argument("--output", type=Path, default=OUTPUT)
    args = parser.parse_args(argv)

    try:
        names = ug.load_source(args.names)["cats"]
        if args.stats:
            stats = read_stats(args.stats)
        else:
            with tempfile.TemporaryDirectory() as folder:
                download_stats(folder)
                stats = read_stats(folder)
        data = build(names, stats)
    except (ug.SourceError, OSError, yaml.YAMLError, KeyError, ValueError, AttributeError) as err:
        print(f"ERROR: {err!r}\ncat-stats.json was not touched.", file=sys.stderr)
        return 1

    # No date in the file: the same data always gives the same text, so comparing the text is enough.
    text = ug.to_json(data)
    forms = sum(len(cat["forms"]) for cat in data["cats"].values())
    print(f"Parsed {len(data['cats'])} cats with {forms} forms.")
    if args.output.exists() and args.output.read_text("utf-8") == text:
        print("No stat changes. File left alone.")
        return 0
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(text, "utf-8")
    print(f"Wrote {args.output} ({len(text.encode()) / 1024:.0f} KB)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
