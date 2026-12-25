"""Cat stats updater tests, using made-up cats. No network needed."""
import contextlib
import io
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
import update_cat_stats as cs  # noqa: E402

CURVES = [[20, 20]]


def row(**changes):
    base = {
        "health_point": "100", "knockbacks": "3", "speed": "10", "range": "140", "price": "50", "cd": "150",
        "preswing_1": "8", "preswing_2": "0", "preswing_3": "0",
        "attack_power_1": "8", "attack_power_2": "0", "attack_power_3": "0",
        "time_between_attacks": "30", "backswing": "10", "attack_frequency": "37", "attack_type": "1",
        "trait": "0", "ability_enabled": "4", "long_distance_1": "", "long_distance_2": "",
        "immunity": "0", "ability": "",
    }
    return {**base, **changes}


def english(*names, **changes):
    stat = {"health": 100, "knockbacks": 3, "speed": 10, "range": 140, "cost": 50, "damage_0": 8}
    return {"name": list(names), "stat": [stat] * len(names), "max_level": 50, **changes}


def info(**changes):
    return {"rarity": "2", "level_curve": "0", "egg_id": "", "talents": "", **changes}


def build(names, infos, forms):
    with contextlib.redirect_stderr(io.StringIO()):
        return cs.build(names, (infos, forms, CURVES))["cats"]


class BuildTests(unittest.TestCase):
    def test_ids_move_up_by_one_and_japan_only_cats_and_forms_are_left_out(self):
        cats = build({1: english("Cat")}, [info(), info()], [[row(), row()], [row()]])
        self.assertEqual(list(cats), ["1"])
        self.assertEqual([f["n"] for f in cats["1"]["forms"]], ["Cat"])

    def test_spirits_are_named_after_their_summoner(self):
        cats = build({1: english("Sage"), 2: english("2_1"), 3: english("ネコ")}, [info()] * 3,
                     [[row(ability="43&1")], [row()], [row()]])
        self.assertEqual(cats["1"]["forms"][0]["ab"], [[43, 2]])
        self.assertEqual(cats["2"]["forms"][0]["n"], "Sage (Spirit)")
        self.assertEqual(cats["3"]["forms"][0]["n"], "Cat 3 (Form 1)")

    def test_stops_when_the_sources_do_not_line_up(self):
        with self.assertRaises(cs.ug.SourceError):
            build({1: english("Cat")}, [info()], [[row(health_point="999")]])


class ParseTests(unittest.TestCase):
    def test_abilities(self):
        self.assertEqual(cs.parse_abilities("28&|2&50|21@20!50!120"), [[28], [2, 50], [21, 20, 50, 120]])

    def test_empty_values_are_left_out(self):
        form = cs.parse_form(row(long_distance_1="250", long_distance_2="-500"), "Cat")
        self.assertEqual((form["atk"], form["ld"]), ([8], [[250, -500]]))
        self.assertFalse({"trait", "imu", "ab", "abHits"} & set(form))

    def test_unexpected_attack_timing_is_an_error(self):
        with self.assertRaises(cs.ug.SourceError):
            cs.parse_form(row(attack_frequency="99"), "Cat")

    def test_talents_not_in_english_yet_are_left_out(self):
        health = [32, 10, 2, 20, 0, 0, 0, 0, 0, 0, 27, 8, -1, 0]
        ultra = [53, 0, 0, 0, 0, 0, 0, 0, 0, 0, 65, 9, -1, 1]
        text = "|".join(map(str, [4] + health + ultra))
        one, two = {"a": {"max_level": 10}}, {"a": {"max_level": 10}, "b": {}}
        self.assertEqual(cs.parse_talents(text, one), {"trait": 4, "list": [[32, 10, 0, 2, 20]]})
        self.assertEqual(cs.parse_talents(text, two)["list"][1], [53, 1, 1])
        self.assertIsNone(cs.parse_talents(text, None))


if __name__ == "__main__":
    unittest.main()
