"""The bars of a trial and a watch beside the judge, and one comparison turn on made-up readings."""

from __future__ import annotations

import datetime
import json
import shutil
import subprocess
import sys
import unittest

import test_teach_round as T

sys.path.insert(0, str(T.VIDEO / "teach"))

import compare
import rules

B = rules.R["beside"]


def reading(seen: float, **more: object) -> dict:
    same = {"complete": True, "ran": True, "minutes": 20, "seen": seen}
    return {**same, **dict.fromkeys(rules.WRONG, 1.0), **more}


def games(*gains: float, **new: object) -> list[dict]:
    return [{"old": reading(40), "new": reading(40 + gain, **new)} for gain in gains]


class Exam(unittest.TestCase):
    def test_numbers_agree_as_well_as_today_or_reach_the_bar(self) -> None:
        new = ["401871", "402100"]
        for old, value, holds in (
            (93.11, 94.9, True),
            (93.11, 93.11, True),
            (93.11, 93.1, False),
            (96.0, 95.0, True),
            (96.0, 94.9, False),
            (None, 96.0, False),
            (93.0, None, False),
        ):
            self.assertIs(rules.agrees(new, old, value), holds, (old, value))

    def test_the_games_that_refused_a_reader_keep_the_bar_itself(self) -> None:
        for games in (["398912", "398917"], ["398917", "402100"]):
            self.assertIs(rules.agrees(games, 93.11, 94.9), False)
            self.assertIs(rules.agrees(games, 93.11, 95.0), True)


class Bars(unittest.TestCase):
    def test_the_trial_says_yes_early_only_to_a_clear_gain_in_every_game(self) -> None:
        for n in (2, 3):
            gain = B["early"][str(n)]
            self.assertEqual(compare.trial("puck", games(*[gain] * n))[0], "passed")
            self.assertEqual(compare.trial("puck", games(*[gain - 0.1] * n))[0], "on")
        self.assertEqual(compare.trial("puck", games(20, 0))[0], "on")
        self.assertEqual(compare.trial("puck", games(9, 9, wrong_fast=50.0))[0], "failed")

    def test_the_trial_ends_early_when_it_cannot_or_will_not_make_it(self) -> None:
        self.assertEqual(compare.trial("puck", games(1, -B["puck"]["fall"] - 1))[0], "failed")
        self.assertEqual(compare.trial("puck", games(-1, -1, -1))[0], "failed")
        self.assertEqual(compare.trial("puck", games(-B["lost"], -B["lost"]))[0], "failed")
        self.assertEqual(compare.trial("puck", games(1, -1, 1))[0], "on")

    def test_the_trial_at_its_end(self) -> None:
        self.assertEqual(compare.trial("puck", games(1, 1, 1, -1, -1))[0], "passed")
        self.assertEqual(compare.trial("puck", games(1, 1, -1, -1, -1))[0], "failed")

    def test_the_watch_takes_back_at_once_or_at_its_end(self) -> None:
        self.assertEqual(compare.watch("puck", games(-3, -3))[0], "back")
        self.assertEqual(compare.watch("puck", games(-2.5, -2.5))[0], "on")
        lost = games(-B["back"]["early"], -B["back"]["early"])
        self.assertIn("early loss", compare.watch("puck", lost, early=True)[1])
        self.assertEqual(compare.watch("puck", games(2, 2, 2, 2, -5))[0], "held")
        self.assertEqual(compare.watch("puck", games(1, -2, 1, -2, 1))[0], "back")

    def test_a_missing_value_holds_no_bar_of_a_trial(self) -> None:
        some = games(1, 1, 1, 1, 1)
        some[0]["new"]["seen"] = None
        self.assertEqual(compare.trial("puck", some)[0], "failed")
        self.assertEqual(compare.watch("puck", some)[0], "on")


@unittest.skipUnless(T.INSTALLED, "Needs what teaching needs installed (teach/requirements.txt)")
class Turn(unittest.TestCase):
    def setUp(self) -> None:
        self.made = T.Rounds("setUp")
        self.made.setUp()
        self.addCleanup(self.made.doCleanups)
        self.made.puck_files()
        self.root = self.made.root
        old = self.root / "old"
        self.made.puck_game(old)
        net = T.digest(self.root / "today.onnx")
        head = {"parts": {"puck": {}}, "versions": {"puck": 1}, "nets": {"puck-judge": net}}
        (old / "head.json").write_text(json.dumps(head))
        shutil.copytree(old, self.root / "new")

    def turn(self, made: str) -> tuple[int, dict]:
        at = self.root / f"turn-{made}"
        for name in ("lessons", "work"):
            (at / name).mkdir(parents=True)
        onnx, weights = self.root / "today.onnx", self.root / "today.safetensors"
        base = {"file": str(weights), "sha256": T.digest(weights), "onnx": str(onnx),
                "onnx_sha256": T.digest(onnx), "taught": []}  # fmt: skip
        game = self.made.game("398905", "teach") | {"folder": str(self.root / "old")}
        readings = {"old": {"net": T.digest(onnx), "made": "a", "minutes": 20},
                    "new": {"net": T.digest(onnx), "made": made, "minutes": 21,
                            "onnx": str(onnx)}}  # fmt: skip
        until = datetime.datetime.now(datetime.UTC) + datetime.timedelta(hours=2)
        order = {
            "v": 1, "round": "puck-1", "part": "puck", "do": "compare", "night": "2026-11-01",
            "until": until.isoformat(), "chip": False, "code": str(T.VIDEO), "base": base,
            "games": [game | {"again": str(self.root / "new")}], "history": [], "stock": [],
            "lessons": str(at / "lessons"), "work": str(at / "work"), "out": str(at / "out"),
            "beside": {"stage": "trial", "readings": readings},
        }  # fmt: skip
        (at / "order.json").write_text(json.dumps(order))
        done = subprocess.run(
            [sys.executable, "-B", str(self.root / "trial.py"), "puck", str(at / "order.json")],
            env={**T.os.environ, "LOG": str(at / "steps.jsonl")}, capture_output=True,
            text=True, timeout=600, check=False,
        )  # fmt: skip
        return done.returncode, json.loads((at / "out" / "result.json").read_text())

    def test_one_line_of_counts_for_each_network(self) -> None:
        code, said = self.turn("a")
        self.assertEqual((code, said["state"], said["verdict"]), (0, "counted", "on"), said)
        self.assertEqual(said["counts"]["old"]["seen"], said["counts"]["new"]["seen"])
        self.assertEqual((said["counts"]["new"]["ran"], said["counts"]["new"]["minutes"]), (True, 21))

    def test_readings_of_two_programs_are_not_compared(self) -> None:
        code, said = self.turn("b")
        self.assertEqual((code, said["state"]), (2, "refused"), said)


if __name__ == "__main__":
    unittest.main()
