"""Updater tests, using made-up banners. No network needed."""
import datetime as dt
import sys
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
import update_gacha as ug  # noqa: E402

TODAY = dt.date(2030, 1, 10)


def event(gacha_id, start=10, **extra):
    return {"id": gacha_id, "start_on": dt.date(2030, 1, start), "end_on": dt.date(2030, 1, 20),
            "name": "Fun new cats added!", "uber": 500, "version": "100", **extra}


def build(events, gacha):
    ids = {c for pool in gacha.values() for c in pool["cats"]}
    cats = {c: {"name": [f"Cat {c}"], "rarity": 4} for c in ids}
    return ug.build({"cats": cats, "gacha": gacha, "events": events}, TODAY)[0]


class NameTests(unittest.TestCase):
    def test_set_name_comes_from_pool_not_tagline(self):
        banner, = build({"a": event(1)}, {1: {"cats": [1], "series_id": 9, "name": "x"}})
        self.assertEqual((banner["name"], banner["description"]), ("Xmas Gals", "Fun new cats added!"))

    def test_fests_are_told_apart_by_exclusives(self):
        filler = list(range(1000, 1060))
        light, dark = list(ug.UBERFEST_EXCLUSIVES), list(ug.EPICFEST_EXCLUSIVES)
        for cats, expected in ((light, "uberfest"), (dark, "epicfest"), (light + dark, "superfest")):
            banner, = build({"a": event(1)}, {1: {"cats": filler + cats}})
            self.assertEqual(banner["fest_type"], expected)
            self.assertEqual(banner["name"], ug.FEST_NAMES[expected])


class MergeTests(unittest.TestCase):
    pools = {1: {"cats": [1], "series_id": 9}, 2: {"cats": [1, 2], "series_id": 9}}

    def test_same_name_and_end_date_become_one_banner(self):
        events = {"early": event(1), "late": event(2, start=12), "g": event(1, start=14, guaranteed=True)}
        banner, = build(events, self.pools)
        self.assertEqual((banner["id"], banner["start_date"], len(banner["ubers"])), ("late", "2030-01-10", 2))
        self.assertTrue(banner["guaranteed"])

    def test_different_end_dates_stay_separate(self):
        events = {"first half": event(1, end_on=dt.date(2030, 1, 15)), "second half": event(1, guaranteed=True)}
        self.assertEqual(len(build(events, self.pools)), 2)


class CapsuleTests(unittest.TestCase):
    def test_only_the_biggest_of_each_capsule_is_kept(self):
        gacha = {1: {"cats": [1, 2, 3]}, 2: {"cats": [1, 2]}, 3: {"cats": [1, 2, 3]}, 4: {"cats": [1]}}
        events = {"big": event(1, platinum="platinum"), "small": event(2, start=12, platinum="platinum"),
                  "tie": event(3, start=11, platinum="platinum"), "legend": event(4, platinum="legend")}
        cats = {c: {"name": [f"Cat {c}"], "rarity": 4} for c in (1, 2, 3)}
        permanent = ug.build({"cats": cats, "gacha": gacha, "events": events}, TODAY)[1]
        self.assertEqual(sorted(b["id"] for b in permanent), ["legend", "tie"])


class ImageTests(unittest.TestCase):
    files = [{"name": "Gatya_bnr94.png", "url": "https://x/94"},
             {"name": "Gatya_bnr940.png", "url": "https://x/plain"},
             {"name": "Gatya_bnr940_en.png", "url": "https://x/en"}]

    def test_english_first_then_plain(self):
        self.assertEqual(ug.pick_image(self.files, 940), "https://x/en")
        self.assertEqual(ug.pick_image(self.files[:2], 940), "https://x/plain")
        self.assertIsNone(ug.pick_image(self.files[:1], 940))

    def test_outage_keeps_known_images(self):
        def down(_):
            raise OSError("offline")

        banners = [{"gacha_id": 1}, {"gacha_id": 2}]
        with mock.patch("sys.stderr"):
            ug.add_images(banners, {"banners": [{"gacha_id": 1, "banner_image": "https://x/1"}]}, down)
        self.assertEqual([b["banner_image"] for b in banners], ["https://x/1", None])


if __name__ == "__main__":
    unittest.main()
