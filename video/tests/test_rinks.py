"""Drawn rinks through known lenses: which map, if any, a clear picture belongs to."""

from __future__ import annotations

import tempfile
import unittest
from dataclasses import replace
from math import pi, radians
from pathlib import Path
from unittest.mock import patch

import cv2 as cv
import numpy as np
from test_rinkmap import _camera, _clicks, _draw, _miss

from vision.media import Image
from vision.rinkmap import SPOTS, Camera, Rink, read, seen, seen_turned, survey
from vision.rinks import MAPS, find, maps, text

SIZE = (2256, 864)
ONE = _camera(SIZE)
TWO = Camera(3, -52, 19, 0.03, -0.4, -0.008, 0.9 * pi / SIZE[0], 0.47 * SIZE[1], ONE.column)
THIRD = Camera(-6, -45, 12, -0.03, -0.29, 0.004, 1.03 * pi / SIZE[0], 0.5 * SIZE[1], ONE.column)


def _map(name: str, camera: Camera) -> Rink:
    return survey(name, _clicks(camera), SIZE)


def _turned(camera: Camera, pixels: float, roll: float = 0) -> Camera:
    turn = pixels * camera.pixel
    return replace(
        camera,
        yaw=camera.yaw + turn,
        pitch=camera.pitch + turn / 2,
        roll=camera.roll + roll,
    )


def _as_marked(rink: Rink) -> Image:
    """Ice with each mark's paint or pipes exactly where the map's marks say it was seen."""
    wide, high = rink.picture
    out: Image = np.full((high, wide, 3), 215, np.uint8)
    for mark in rink.marks:
        x, y = (float(a[0]) for a in rink.camera.feet(np.array([mark.u]), np.array([mark.v])))
        if mark.name.endswith(("dot-far", "dot-near")):
            turn = np.linspace(0, 2 * pi, 40)
            u, v = rink.camera.picture(x + np.cos(turn), y + np.sin(turn))
        elif "-post-" in mark.name:
            continue
        elif not mark.name.endswith("end") and mark.name != "center-dot":
            half = 1 / 12 if "goal" in mark.name else 0.5
            along = np.array([-half, half, half, -half])
            u, v = rink.camera.picture(x + along, y + np.array([-2.5, -2.5, 2.5, 2.5]))
        else:
            continue
        at = np.round(np.stack([u, v], 1) * 16).astype(np.int32)
        cv.fillPoly(out, [at], (60, 50, 190), cv.LINE_AA, 4)
    for mark in rink.marks:
        if "-post-" in mark.name:
            x, y = (float(a[0]) for a in rink.camera.feet(np.array([mark.u]), np.array([mark.v])))
            half = -3.1 if mark.name.endswith("far") else 3.1
            u, v = rink.camera.picture(
                np.full(3, x), np.array([y, y, y + half]), np.array([0, 4.1, 4.1])
            )
            at = np.round(np.stack([u, v], 1) * 16).astype(np.int32)
            cv.polylines(out, [at], False, (60, 50, 90), 4, cv.LINE_AA, 4)
    return out


class FindTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.known = [_map("one", ONE), _map("two", TWO)]
        cls.image = _draw(ONE, SIZE)

    def test_the_right_one_of_two(self) -> None:
        for name, camera in (("one", ONE), ("two", TWO)):
            with self.subTest(name):
                rink = find(_draw(camera, SIZE), self.known)
                assert rink is not None
                self.assertEqual(rink.sheet_id, name)
                self.assertLess(max(_miss(rink, camera)), 0.35)

    def test_a_camera_shifted_a_little_is_followed(self) -> None:
        for pixels, roll in ((4, 0), (-6, 0.001)):
            with self.subTest(pixels=pixels):
                camera = _turned(ONE, pixels, roll)
                image = np.asarray(cv.convertScaleAbs(_draw(camera, SIZE), alpha=0.8), np.uint8)
                rink = find(image, self.known)
                assert rink is not None
                self.assertEqual(rink.sheet_id, "one")
                self.assertGreater(max(_miss(self.known[0], camera)), 0.5)
                self.assertLess(max(_miss(rink, camera)), 0.4)

    def test_a_third_rink_or_a_camera_moved_too_far_gives_none(self) -> None:
        hung = replace(ONE, x=ONE.x + 1.5, height=ONE.height + 1)
        far = replace(ONE, pitch=ONE.pitch + radians(4))
        for name, camera in (("third", THIRD), ("turned", far), ("hung", hung)):
            with self.subTest(name):
                self.assertIsNone(find(_draw(camera, SIZE), self.known))

    def test_a_camera_that_sank_or_was_pushed_is_followed_to_three_degrees(self) -> None:
        for yaw, pitch, roll in ((0, 1.1, 0), (0, -2.7, 0.5), (2.6, 2, -0.8), (-2.8, -1, 0)):
            with self.subTest(yaw=yaw, pitch=pitch, roll=roll):
                camera = replace(
                    ONE,
                    yaw=ONE.yaw + radians(yaw),
                    pitch=ONE.pitch + radians(pitch),
                    roll=ONE.roll + radians(roll),
                )
                image = _draw(camera, SIZE)
                gray = np.asarray(cv.cvtColor(image, cv.COLOR_BGR2GRAY), np.uint8)
                self.assertIsNone(seen(self.known[0], gray))
                rink = find(image, self.known)
                assert rink is not None
                self.assertEqual(rink.sheet_id, "one")
                self.assertLess(max(_miss(rink, camera)), 0.4)

    def test_a_turned_camera_may_have_one_mark_elsewhere_and_no_more(self) -> None:
        camera = replace(ONE, pitch=ONE.pitch + radians(2))
        image, turn = _draw(camera, SIZE), np.linspace(0, 2 * pi, 40)
        for x, away, there in ((-20, -1, True), (20, 1, False)):
            for at, size, color in ((x, 1.2, (215, 215, 215)), (x + away, 1, (60, 50, 190))):
                u, v = camera.picture(at + size * np.cos(turn), -22 + size * np.sin(turn))
                corners = np.round(np.stack([u, v], 1) * 16).astype(np.int32)
                cv.fillPoly(image, [corners], color, cv.LINE_AA, 4)
            with self.subTest(x=x):
                self.assertEqual(find(image, self.known) is not None, there)

    def test_faint_paint_counts_only_where_the_clear_paint_says_it_is(self) -> None:
        v, u = np.mgrid[0 : SIZE[1], 0 : SIZE[0]].astype(float)
        x, y = ONE.feet(u, v)
        for at, there in ((69, True), (68.5, False)):
            image = _draw(ONE, SIZE)
            image[np.hypot(x - 69, y - 22) < 2] = 215
            image[np.hypot(x - at, y - 22) < 1] = 208
            # Its goal line is there in red, and would speak for this end as well.
            image[(np.abs(x - 89) < 1) & (np.abs(y) < 31)] = 215
            with self.subTest(at=at):
                gray = np.asarray(cv.cvtColor(image, cv.COLOR_BGR2GRAY), np.uint8)
                self.assertIsNone(seen(self.known[0], gray))
                rink = find(image, self.known)
                self.assertEqual(rink is not None, there)
                if rink is not None:
                    self.assertLess(max(_miss(rink, ONE)), 0.35)

    def test_goal_lines_too_thin_for_gray_are_found_by_their_red(self) -> None:
        v, u = np.mgrid[0 : SIZE[1], 0 : SIZE[0]].astype(float)
        x, y = ONE.feet(u, v)
        for at, there in ((89, True), (86, False)):
            image = _draw(ONE, SIZE)
            image[(np.abs(x - 89) < 1) & (np.abs(y) < 31)] = 215
            image[np.hypot(x - 69, y + 22) < 2] = 215
            # As light as the ice, only redder.
            image[(np.abs(x - at) < 0.25) & (np.abs(y) < 31)] = (200, 205, 236)
            with self.subTest(at=at):
                gray = np.asarray(cv.cvtColor(image, cv.COLOR_BGR2GRAY), np.uint8)
                self.assertIsNone(seen(self.known[0], gray))
                self.assertIsNone(seen_turned(self.known[0], gray))
                rink = find(image, self.known)
                self.assertEqual(rink is not None, there)
                if rink is not None:
                    self.assertEqual(rink.sheet_id, "one")
                    self.assertLess(max(_miss(rink, ONE)), 0.35)

    def test_faint_paint_alone_does_not_speak_for_an_end(self) -> None:
        v, u = np.mgrid[0 : SIZE[1], 0 : SIZE[0]].astype(float)
        x, y = ONE.feet(u, v)
        for near, there in ((208, False), (150, True)):
            image = _draw(ONE, SIZE)
            image[x > 40] = 215
            for across, paint in ((22, 208), (-22, near)):
                image[np.hypot(x - 69, y - across) < 1] = paint
            with self.subTest(near=near):
                self.assertEqual(find(image, self.known) is not None, there)

    def test_a_far_look_ends_with_its_time_and_is_not_made_twice(self) -> None:
        def late() -> None:
            raise TimeoutError

        image = _draw(THIRD, SIZE)
        self.assertIsNotNone(find(self.image, self.known, late))
        with patch("vision.rinks.seen_turned", wraps=seen_turned) as far:
            for check, looks in ((late, 1), (lambda: None, 3), (late, 3)):
                with self.subTest(looks=looks):
                    if looks == 1:
                        self.assertRaises(TimeoutError, find, image, self.known, check)
                    else:
                        self.assertIsNone(find(image, self.known, check))
                    self.assertEqual(far.call_count, looks)
            # Another map may still fit the same picture.
            self.assertIsNone(find(image, self.known[:1]))
            self.assertEqual(far.call_count, 4)

    def test_a_camera_hung_again_says_it_is_less_sure_or_gives_none(self) -> None:
        near = find(_draw(replace(ONE, x=ONE.x + 0.25), SIZE), self.known)
        assert near is not None
        self.assertGreater(near.errors["ends"] or 0, 0.3)
        for name, hung in (
            ("sideways", replace(ONE, x=ONE.x + 0.5)),
            ("back", replace(ONE, y=ONE.y + 0.5)),
            ("higher", replace(ONE, height=ONE.height + 0.5)),
        ):
            with self.subTest(name):
                self.assertIsNone(find(_draw(hung, SIZE), self.known))

    def test_a_dark_empty_or_other_sized_picture_gives_none(self) -> None:
        rng = np.random.default_rng(3)
        for name, image in (
            ("dark", np.zeros_like(self.image)),
            ("empty", np.full_like(self.image, 215)),
            ("noise", rng.integers(0, 255, self.image.shape, np.uint8)),
            ("faint", np.asarray(cv.convertScaleAbs(self.image, alpha=0.02), np.uint8)),
            ("small", self.image[::2, ::2]),
        ):
            with self.subTest(name):
                self.assertIsNone(find(image, self.known))

    def test_two_maps_that_fit_alike_give_none(self) -> None:
        twin = replace(self.known[0], sheet_id="twin")
        self.assertIsNone(find(self.image, [self.known[0], twin]))
        beside = _map("beside", _turned(ONE, 8))
        rink = find(self.image, [beside, self.known[0]])
        assert rink is not None
        self.assertEqual(rink.sheet_id, "one")


class MapTests(unittest.TestCase):
    def test_every_map_reads_back_and_holds_paint_and_camera_only(self) -> None:
        files = sorted(MAPS.glob("*.json"))
        self.assertTrue(files)
        for file in files:
            with self.subTest(file.name):
                rink = read(file.read_bytes())
                self.assertTrue(rink.go, rink.refused)
                self.assertEqual(file.stem, rink.sheet_id)
                self.assertRegex(rink.sheet_id, r"^r[0-9a-f]{1,8}$")
                self.assertTrue({m.name for m in rink.marks} <= set(SPOTS))
                self.assertEqual(file.read_text(), text(rink))

    def test_the_home_map_is_found_from_paint_where_its_marks_are(self) -> None:
        home = next(r for r in maps() if r.sheet_id == "r1")
        self.assertEqual((len(home.marks), home.picture), (19, (3840, 1920)))
        self.assertLess(home.errors["middle"] or 9, 0.3)
        self.assertLess(home.errors["ends"] or 9, 0.45)
        rink = find(_as_marked(home))
        assert rink is not None
        self.assertEqual(rink.sheet_id, "r1")
        self.assertIsNone(find(_draw(_camera(home.picture), home.picture)))

    def test_each_other_kept_map_is_found_from_paint_and_on_no_other_sheet(self) -> None:
        for sheet, marks, high, middle, ends in (
            ("r4", 21, 960, 0.3, 0.3),
            ("r5", 19, 1920, 0.3, 0.5),
        ):
            with self.subTest(sheet):
                kept = next(r for r in maps() if r.sheet_id == sheet)
                self.assertEqual((len(kept.marks), kept.picture), (marks, (3840, high)))
                self.assertLess(kept.errors["middle"] or 9, middle)
                self.assertLess(kept.errors["ends"] or 9, ends)
                rink = find(_as_marked(kept))
                assert rink is not None
                self.assertEqual(rink.sheet_id, sheet)
                self.assertIsNone(find(_draw(_camera(kept.picture), kept.picture)))

    def test_a_rink_seen_by_two_lenses_is_found_and_no_other_taken_for_it(self) -> None:
        pair = next(r for r in maps() if r.camera.halves)
        self.assertLess(pair.errors["middle"] or 9, 0.5)
        self.assertLess(pair.errors["ends"] or 9, 1.0)
        turned = {k: getattr(pair.camera, k) + d for k, d in (("yaw", 0.003), ("pitch", -0.002))}
        moved = replace(pair.camera, **turned)
        marks = [
            replace(m, u=float(u[0]), v=float(v[0]))
            for m in pair.marks
            for x, y in [pair.camera.feet(np.array([m.u]), np.array([m.v]))]
            for u, v in [moved.picture(x, y)]
        ]
        for camera, image in (
            (pair.camera, _as_marked(pair)),
            (moved, _as_marked(replace(pair, camera=moved, marks=tuple(marks)))),
        ):
            rink = find(image)
            assert rink is not None
            self.assertEqual(rink.sheet_id, pair.sheet_id)
            x, y = np.array([-89.0, -30, 0, 30, 89]), np.array([10.0, -20, 25, -20, 10])
            off = np.hypot(*np.subtract(rink.camera.picture(x, y), camera.picture(x, y)))
            self.assertLess(off.max(), 2)
        for other in maps():
            if other.sheet_id != pair.sheet_id:
                own = other.onto(pair.picture[1])
                self.assertIsNone(find(_as_marked(own), [pair]))
                self.assertIsNone(find(_as_marked(pair), [own]))

    def test_only_the_newest_map_of_a_sheet_that_gives_positions_counts(self) -> None:
        rink = _map("r2", ONE)
        with tempfile.TemporaryDirectory() as folder:
            for name, one in (
                ("a", rink),
                ("b", replace(rink, version=3)),
                ("c", replace(rink, version=4, refused="ends off")),
            ):
                (Path(folder) / f"{name}.json").write_text(text(one))
            self.assertEqual(maps(Path(folder)), [replace(rink, version=3)])


if __name__ == "__main__":
    unittest.main()
