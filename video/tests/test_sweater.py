"""Color and number must be seen on the same sweater, in this recording."""

from __future__ import annotations

import unittest
from collections.abc import Sequence
from fractions import Fraction
from pathlib import Path
from unittest.mock import patch

import cv2 as cv
import numpy as np

from vision.detection import Player
from vision.media import Image, Source
from vision.sweater import Color, classify, measure, name_of, neutral_frame, side_colors, trunks
from vision.tracking import Sample, _session_colors
from vision.windows import Proposal


def fabric(hex_color: str, *, gain: float = 1, label: int = 235) -> Image:
    swatch = np.asarray(list(bytes.fromhex(hex_color)), np.float64)
    grid = np.full((22, 14, 3), 228.0)
    for y in range(4, 11):
        grid[y, 3:11] = swatch * (0.92 + 0.07 * np.sin(y))
    grid[6:9, 6:8] = label
    grid[11:15, 3:11] = 22
    pixels = np.clip(grid * gain, 0, 255).astype(np.uint8)
    return np.asarray(cv.cvtColor(pixels, cv.COLOR_RGB2LAB), dtype=np.uint8)


def player(x: int, shade: int, number: str | None = "0") -> Player:
    p = Player((x, 40, 42, 66), (128, 128, 128), None, number, 90)
    p.sweater = shade
    return p


class Sweaters(unittest.TestCase):
    def setUp(self) -> None:
        self.enterContext(patch("socket.socket", side_effect=AssertionError("offline")))

    def test_sixteen_real_fabric_hues_independent_of_lettering_and_exposure(self) -> None:
        shades = [
            "ececee",
            "151718",
            "797e84",
            "ce0e2d",
            "fe7917",
            "ffe728",
            "007e42",
            "008484",
            "1258cf",
            "162b51",
            "61428d",
            "ed6aad",
            "78132d",
            "74c3e9",
            "e9ad27",
            "a0e321",
        ]
        for gain in (0.72, 1.0):
            for ink in (17, 235):
                with self.subTest(gain=gain, ink=ink):
                    observations = [fabric(color, gain=gain, label=ink) for color in shades]
                    self.assertEqual(classify(observations), list(range(1, 17)))

    def test_a_long_hem_requires_two_shoulders_and_a_visible_break_at_the_pants(self) -> None:
        ice = np.full(3, 228, np.float32)
        for color, code in (("61428d", Color.PURPLE), ("74c3e9", Color.LIGHT_BLUE)):
            shirt = fabric(color)
            shirt[11:13] = shirt[9:11]
            self.assertEqual(measure(shirt, ice), code)
            panel = shirt.copy()
            panel[13:16] = shirt[4]
            self.assertEqual(measure(panel, ice), Color.UNKNOWN)
            bare = shirt.copy()
            bare[13:16] = shirt[0]
            self.assertEqual(measure(bare, ice), Color.UNKNOWN)
            one_sleeve = shirt.copy()
            one_sleeve[3:6, 7:] = shirt[0, 7:]
            self.assertEqual(measure(one_sleeve, ice), Color.UNKNOWN)

    def test_no_color_from_a_crease_or_unreliable_reference(self) -> None:
        flat = np.full((22, 14, 3), (205, 128, 128), np.uint8)
        self.assertEqual(classify([]), [])
        self.assertEqual(classify([flat] * 15), [0] * 15)
        self.assertEqual(classify([fabric("1258cf")] * 3), [0] * 3)
        for sample in [0, 255]:
            self.assertIsNone(neutral_frame(np.full((240, 320, 3), sample, np.uint8)))
        a, b = fabric("61428d"), fabric("ce0e2d")
        mixed = a.copy()
        mixed[:, 7:] = b[:, 7:]
        pants = a.copy()
        pants[5:13] = b[4:5]
        ice = np.full(3, 228, np.float32)
        self.assertEqual(measure(mixed, ice), 0)
        self.assertEqual(measure(pants, ice), 0)

    def test_review_session_samples_color_on_each_unobstructed_number_without_roster(
        self,
    ) -> None:
        frame = np.full((180, 320, 3), 228, np.uint8)
        for x, hex_code in [(15, "74c3e9"), (144, "61428d")]:
            crop = cv.cvtColor(fabric(hex_code), cv.COLOR_LAB2BGR)
            frame[40:106, x : x + 42] = cv.resize(
                crop, (42, 66), interpolation=cv.INTER_NEAREST
            )
        pair = [player(15, 0), player(144, 0)]
        _session_colors(frame, pair)
        self.assertEqual([p.sweater for p in pair], [Color.LIGHT_BLUE, Color.PURPLE])
        pair = [player(15, 0), player(26, 0, None), player(144, 0, None)]
        _session_colors(frame, pair)
        self.assertEqual([p.sweater for p in pair], [0, 0, 0])

    def test_require_joint_distinct_exposures_even_for_number_zero(self) -> None:
        src = Source(0, Path("ignored"), "rink", 0, 3000, 320, 180, Fraction(1, 1000), 30, 0)
        frames = [
            Sample(i, i, {1: player(15, 14), 2: player(144, 11)}, {}, [], bytes([j]), False)
            for j, i in enumerate((0, 200, 400, 600))
        ]
        p = Proposal(src, 800, frames[1], frames, [1, 2], 1, b"", "")
        self.assertNotIn("sweater", p.evidence(None, True)[0])
        src.review_sweaters = True
        frames[1].players[1].number = None
        frames[2].players[1].sweater = 0
        a, b = p.evidence(None, True)
        self.assertEqual(
            (a["number"], a["sweater"], b["number"], b["sweater"]), ("0", 14, "0", 11)
        )
        self.assertIsNone(a["side"])
        self.assertEqual(a["sweaterEvidence"], [0, 0.6])
        self.assertEqual(b["sweaterEvidence"], [0, 0.2, 0.4, 0.6])
        frames[3].signature = frames[0].signature
        self.assertNotIn("sweater", p.evidence(None, True)[0])
        frames[3].signature = b"new"
        frames[2].players[1].sweater = 11
        self.assertNotIn("sweater", p.evidence(None, True)[0])
        frames[3].players[1].number = "80"
        self.assertNotIn("sweater", p.evidence(None, True)[0])


class SideColors(unittest.TestCase):
    def read(self, hexes: tuple[str, str], per: int = 5) -> tuple[list[int], dict[int, list]]:
        """Both kits named as main names them, and each look's trunk under its path."""
        grids = [fabric(h, gain=g) for h in hexes for g in (0.82, 0.9, 1.0) for _ in range(per)]
        codes = classify(grids)
        worn: dict[int, list] = {}
        for i, (code, trunk) in enumerate(zip(codes, trunks(grids), strict=True)):
            worn.setdefault(i % per + 1 + per * (i // (3 * per)), []).append((code, trunk))
        return [codes[0], codes[3 * per]], worn

    def rows(self, paths: int, kind: str = "skater") -> list[tuple]:
        return [(i, kind, 1.0, "a" if i <= 5 else "b", 1.0, 0, 9) for i in range(1, paths + 1)]

    def ice(self, *together: Sequence[int]) -> list[tuple]:
        return [(float(n), [[i] for i in here]) for n, here in enumerate(together)]

    def test_close_kits_stay_two_sides_each_with_its_own_color(self) -> None:
        for hexes, names in (
            (("151718", "1f4d33"), [Color.BLACK, Color.GREEN]),
            (("151718", "2e2146"), [Color.BLACK, Color.PURPLE]),
            (("797e84", "74c3e9"), [Color.GRAY, Color.LIGHT_BLUE]),
        ):
            codes, worn = self.read(hexes)
            self.assertEqual(codes, names, hexes)
            sides = dict(zip("ab", codes))
            found = side_colors(sides, self.rows(10), self.ice(range(1, 11)), worn)
            self.assertEqual(set(found), {"a", "b"}, hexes)
            self.assertNotEqual(found["a"], found["b"], hexes)
            for value in found.values():
                self.assertRegex(value, "^#[0-9a-f]{6}$")

    def test_a_look_without_a_name_keeps_its_cloth_and_colors_no_side(self) -> None:
        grids = [fabric(h, gain=g) for h in ("353a44", "74c3e9") for g in (0.82, 0.9, 1.0) * 5]
        codes, cloth = classify(grids), trunks(grids)
        self.assertEqual(set(codes), {Color.UNKNOWN, Color.LIGHT_BLUE})
        dark, blue = (np.median(some, axis=0) for some in (cloth[:15], cloth[15:]))
        self.assertLess(dark.max(), 0.1)
        self.assertGreater(blue[2], 0.4)
        code, rows = Color.LIGHT_BLUE, self.rows(5)
        ice = self.ice(range(1, 6))
        named = {i: [(code, cloth[15 + i])] for i in range(1, 6)}
        both = {i: [*some, *((0, trunk) for trunk in cloth[:15])] for i, some in named.items()}
        self.assertEqual(
            side_colors({"a": code}, rows, ice, both), side_colors({"a": code}, rows, ice, named)
        )

    def test_a_middle_color_has_the_name_its_looks_have(self) -> None:
        for shade in ("151718", "797e84", "74c3e9", "61428d", "1f4d33"):
            grids = [fabric(shade, gain=g) for g in (0.82, 0.9, 1.0) * 5]
            middle = np.median([t for t in trunks(grids) if t], axis=0)
            self.assertEqual(name_of(middle), classify(grids)[0], shade)

    def test_needs_a_moment_with_five_skaters_of_the_side(self) -> None:
        codes, worn = self.read(("74c3e9", "61428d"))
        sides = dict(zip("ab", codes))
        rows, all_on = self.rows(10), self.ice(range(1, 11))
        both = side_colors(sides, rows, all_on, worn)
        self.assertEqual(set(both), {"a", "b"})
        # Five paths, but never more than four at once: maybe fewer than five people.
        turns = self.ice(range(1, 5), range(2, 6), range(6, 11))
        self.assertEqual(set(side_colors(sides, rows, turns, worn)), {"b"})
        # A goalie is not one of the five, and nor is a look of the other name.
        goalie = [(1, "goalie", *rows[0][2:]), *rows[1:]]
        self.assertEqual(set(side_colors(sides, goalie, all_on, worn)), {"b"})
        other = worn | {1: [(codes[1], trunk) for _, trunk in worn[1]]}
        self.assertEqual(set(side_colors(sides, rows, all_on, other)), {"b"})
        unsure = {"a": None, "b": codes[1]}
        self.assertEqual(side_colors(unsure, rows, all_on, worn), {"b": both["b"]})

    def test_one_skater_in_many_paths_weighs_no_more_than_the_others(self) -> None:
        theirs, odd = (0.07, 0.2, 0.4), (0.3, 0.3, 0.3)
        rows = [(i, "skater", 1.0, "a", 1.0, 0, 9) for i in range(1, 40)]
        worn = {i: [(14, odd if i <= 35 else theirs)] for i in range(1, 40)}
        # One skater, lost and found 35 times, beside the same four.
        looks = self.ice(*((n, 36, 37, 38, 39) for n in range(1, 36)))
        alone = {i: [(14, theirs)] for i in range(1, 40)}
        self.assertEqual(
            side_colors({"a": 14}, rows, looks, worn), side_colors({"a": 14}, rows, looks, alone)
        )
