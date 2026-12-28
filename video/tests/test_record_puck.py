"""The puck's path on made-up play: what the search keeps of the finders' lists."""

from __future__ import annotations

import math
import unittest
from pathlib import Path

import numpy as np
import tiny_onnx
from vision.record import search
from vision.record.form import Clock
from vision.record.puck import Moment, People, Places, find, minutes, only_in_play, worth_showing

LOOKS = 120
REAL = Path.home() / "hone-measure" / "weights" / "puck-judge.onnx"


def judge(answer: str = "Identity") -> bytes:
    """A made-up judge that says the search's own chance again, or with "Neg" the opposite."""
    cells: list[bytes] = [tiny_onnx.info(name, tiny_onnx.FLOAT, ["n", 12]) for name in "xys"]
    body = tiny_onnx.graph(
        "judge",
        [tiny_onnx.node(answer, ["s"], ["chance"])],
        [*cells, tiny_onnx.info("z", tiny_onnx.FLOAT, ["n", 12, 13])],
        [tiny_onnx.info("chance", tiny_onnx.FLOAT, ["n", 12])],
    )
    return tiny_onnx.model(body, ir=9, version=17)


def nobody(looks: int = LOOKS) -> list[People]:
    none = np.zeros(0)
    return [People(none.astype(np.int64), none, none, none, none)] * looks


def beside(x: list[float], y: float = 2.0) -> list[People]:
    """One skater who stays a stick's length from where the puck is."""
    return [
        People(np.array([7]), np.array([at]), np.array([y]), np.array([10.0]), np.zeros(1))
        for at in x
    ]


def places(*found: tuple[float, float, float]) -> Places:
    return Places(*(np.array([one[i] for one in found], float) for i in range(3)))


def slide(looks: int = LOOKS) -> list[float]:
    """A puck that crosses the ice at 10 ft/s and turns back at the far end."""
    return [-40 + abs((t + 80) % 160 - 80) for t in range(looks)]


def lists(xs: list[float]) -> list[Places | None]:
    """The puck, a mark that never moves and one stray place that is somewhere else each time."""
    rng = np.random.default_rng(1)
    return [places((x, 0.0, 0.99), (30.0, 30.0, 0.6), (*rng.uniform(-35, 35, 2), 0.2)) for x in xs]


class PuckPath(unittest.TestCase):
    def test_a_moving_puck_is_followed_and_a_standing_spot_is_not(self) -> None:
        xs = slide()
        way, _ = find(lists(xs), lists(xs), beside(xs), judge())
        right = [m for m, x in zip(way, xs, strict=True) if m and math.hypot(m.x - x, m.y) < 1]
        self.assertGreater(len(right), 0.9 * LOOKS)
        shown = [m for m in worth_showing(way) if m]
        self.assertTrue(all(abs(m.y) < 5 for m in shown))
        self.assertTrue(all(m.sure <= 0.9 for m in shown))
        seen = [m for m in shown if m.how == "s"]
        self.assertGreater(len(seen), 0.5 * LOOKS)
        self.assertTrue(any(m.who and m.who[0][0] == 7 for m in seen))
        self.assertAlmostEqual(float(np.median([m.speed for m in seen if m.speed])), 10, delta=1)

    def test_only_what_is_seen_has_a_speed_or_a_skater(self) -> None:
        xs = slide()
        way, _ = find(lists(xs), lists(xs), beside(xs), judge())
        for m in way:
            if m and m.how != "s":
                self.assertEqual((m.speed, m.who, m.free), (None, (), 1.0))

    def test_the_judge_has_the_last_word_on_each_place(self) -> None:
        xs = slide()
        way, _ = find(lists(xs), lists(xs), nobody(), judge("Neg"))
        self.assertLess(
            sum(m is not None and math.hypot(m.x - x, m.y) < 1 for m, x in zip(way, xs)),
            0.5 * LOOKS,
        )

    def test_nothing_is_said_where_a_finder_did_not_look(self) -> None:
        xs = slide()
        one = lists(xs)
        way, _ = find(one, [None] * LOOKS, nobody(), judge())
        self.assertEqual(way, [None] * LOOKS)

    def test_a_break_in_the_film_ends_the_path(self) -> None:
        xs = slide()
        one = lists(xs)
        one[50:70] = [None] * 20
        way, _ = find(one, one, beside(xs), judge())
        self.assertEqual(way[50:70], [None] * 20)
        first = next(m for m in way[70:] if m)
        self.assertTrue(first.begins)
        self.assertEqual(sum(m.begins for m in way if m), 1)

    def test_what_is_not_a_number_is_left_out(self) -> None:
        xs = slide()
        nan = float("nan")
        one = [places((x, 0.0, 0.9), (nan, 0.0, 0.9), (1.0, 1.0, nan)) for x in xs]
        way, _ = find(one, one, nobody(), judge())
        self.assertTrue(all(math.isfinite(m.x + m.y + m.sure) for m in way if m))
        self.assertTrue(any(way))

    def test_pieces_give_what_one_piece_gives(self) -> None:
        xs = slide(400)
        looks = [
            search.joined(*(np.array([p.x, p.y, p.score]).T for _ in range(2))) for p in lists(xs)
        ]
        x, y, s, _ = search.chances(looks, [np.zeros((0, 2))] * 400, None)
        whole = search._path(x, y, s, lambda: None)
        cut = search._path(x, y, s, lambda: None, piece=90)
        np.testing.assert_allclose(cut[0], whole[0], atol=0.01)
        np.testing.assert_allclose(cut[2], whole[2], atol=0.01)

    def test_a_break_is_told_by_the_first_moment_named_after_it(self) -> None:
        xs = slide()
        one = lists(xs)
        one[50:60] = [None] * 10
        one[60:64] = [places()] * 4  # Looked, and nothing found: not named.
        way, _ = find(one, one, beside(xs), judge())
        first = next(m for m in way[60:] if m)
        self.assertTrue(first.begins)
        self.assertEqual(sum(m.begins for m in way if m), 1)

    def test_seen_needs_both_finders(self) -> None:
        xs = slide()
        both, empty = lists(xs), [places()] * LOOKS
        for one, other in ((both, empty), (empty, both)):
            way, _ = find(one, other, beside(xs), judge())
            self.assertEqual(way, [None] * LOOKS)

    def test_a_very_weak_find_is_not_seen(self) -> None:
        xs = slide()
        weak = [places((x, 0.0, 0.05)) for x in xs]
        way, _ = find(weak, weak, beside(xs), judge("Neg"))  # A judge that takes it gladly.
        self.assertEqual([m for m in way if m and m.how == "s"], [])

    def test_a_weak_false_track_is_not_followed(self) -> None:
        self.follows_the_puck(judge("Neg"))  # A judge that takes the weak one more surely.

    @unittest.skipUnless(REAL.is_file(), "no model files")
    def test_a_weak_false_track_is_not_followed_by_the_real_judge(self) -> None:
        self.follows_the_puck(REAL.read_bytes())

    def follows_the_puck(self, data: bytes) -> None:
        xs = slide()
        one = [places((x, 0.0, 0.9), (-x, 20.0, 0.05)) for x in xs]
        way, _ = find(one, one, beside(xs), data)
        false = [m for m, x in zip(way, xs) if m and math.hypot(m.x + x, m.y - 20) < 3]
        right = [m for m, x in zip(way, xs) if m and math.hypot(m.x - x, m.y) < 3]
        self.assertEqual(false, [])
        self.assertGreater(len(right), 0.9 * LOOKS)
        # Alone, after a cut, the weak one is not named at all.
        after = [places((-x, 20.0, 0.05)) if t >= 60 else one[t] for t, x in enumerate(xs)]
        after[50:60] = [None] * 10
        way, _ = find(after, after, beside(xs), data)
        self.assertEqual(way[60:], [None] * (LOOKS - 60))

    def test_a_spot_with_nobody_near_is_no_puck(self) -> None:
        spot = [places((30.0, 30.0, 0.99))] * LOOKS
        self.assertEqual(find(spot, spot, nobody(), judge())[0], [None] * LOOKS)
        way, _ = find(spot, spot, beside([30.0] * LOOKS, 32.0), judge())
        self.assertTrue(any(way))  # The same beside a skater may be the puck.

    def test_a_film_of_two_seconds_counts_nothing_below_zero(self) -> None:
        look = np.array([[1.0, 1.0, 0.0, 0.0], [20.0, 5.0, 0.0, 0.0]])
        t, at = np.repeat(np.arange(20), 2), np.tile(look, (20, 1))
        for lo, hi, cell in ((30, 20, 0.6), (3, 20, 0.4)):
            share = search._spots(t, at, 20, np.ones(20, bool), lo, hi, cell)
            self.assertTrue((share >= 0).all())
            self.assertTrue((share <= 2).all())

    def test_no_puck_is_seen_outside_the_periods(self) -> None:
        one = Moment(1.0, 2.0, "s", 0.9, 0.1, ((7, 0.8),), 20.0, 0.99)
        way = [one, None, one, one, one]
        clock: Clock = {"periods": [{"from": 2, "to": 3, "left": None}], "stops": []}
        out = only_in_play(way, clock)
        self.assertEqual(out[1:4], [None, one, one])
        for m in (out[0], out[4]):
            assert m is not None
            self.assertEqual((m.x, m.y, m.how, m.speed, m.who, m.free), (1, 2, "w", None, (), 1))
            self.assertLess(m.sure, 0.5)
        self.assertEqual("".join(r["how"] for r in minutes(out, [])[0]["runs"]), "wssw")
        # Where nothing is known of play, all stays.
        self.assertEqual(only_in_play(way, None), way)
        self.assertEqual(only_in_play(way, {"periods": [], "stops": []}), way)
        # A film known to be a warm-up and nothing else has no puck that is seen.
        warm = only_in_play(way, {"periods": [], "stops": []}, warmup=True)
        self.assertEqual("".join(r["how"] for r in minutes(warm, [])[0]["runs"]), "wwww")

    def test_the_search_stops_when_the_time_is_up(self) -> None:
        def late() -> None:
            raise TimeoutError

        xs = slide()
        with self.assertRaises(TimeoutError):
            find(lists(xs), lists(xs), nobody(), judge(), check=late)

    def test_what_is_shown_never_jumps_or_flickers(self) -> None:
        def seen(x: float) -> Moment:
            return Moment(x, 0.0, "s", 0.9, 1.0, (), None, 0.99)

        shown = worth_showing([seen(x) for x in (0.0, 1.0, 2.0, 60.0, 61.0)] + [None, seen(5.0)])
        self.assertEqual([m.x if m else None for m in shown], [0, 1, 2, None, None, None, None])


if __name__ == "__main__":
    unittest.main()
