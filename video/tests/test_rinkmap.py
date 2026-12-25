"""A drawn rink through a known lens, clicked a few pixels off. No media I/O."""

from __future__ import annotations

import json
import unittest
from dataclasses import replace
from math import pi

import cv2 as cv
import numpy as np

from vision.media import Image
from vision.rinkmap import (
    SPOTS,
    Camera,
    Mark,
    Rink,
    Sheet,
    check_camera,
    check_faceoffs,
    clear_picture,
    moments,
    patches,
    read,
    survey,
)

NHL = Sheet()
SIZES = ((3840, 1920), (2256, 864))


def _camera(size: tuple[int, int]) -> Camera:
    wide, high = size
    return Camera(
        -0.8, -47.8, 14.9, -0.0145, -0.33, 0.0103, 0.98 * pi / wide, 0.49 * high, (wide - 1) / 2
    )


def _draw(camera: Camera, size: tuple[int, int], sheet: Sheet = NHL) -> Image:
    """Colors by the place each pixel shows. Independent of the module's own drawing."""
    wide, high = size
    v, u = np.mgrid[0:high, 0:wide].astype(float)
    x, y = camera.feet(u, v)
    a, across = np.abs(x), np.abs(y)
    dx, dy = (
        np.maximum(0, a - sheet.length / 2 + 28),
        np.maximum(0, across - sheet.width / 2 + 28),
    )
    ice = np.hypot(dx, dy) <= 28
    out: Image = np.full((high, wide, 3), 70, np.uint8)
    out[ice] = 215
    out[ice & (a < 0.5)] = (60, 50, 190)
    out[ice & (np.abs(a - sheet.blue) < 0.5)] = (170, 90, 40)
    out[ice & (np.abs(a - sheet.length / 2 + 11) < 1 / 12)] = (60, 50, 190)
    for at in (sheet.blue - 5.5, sheet.length / 2 - 31):
        out[np.hypot(a - at, across - 22) < 1] = (60, 50, 190)
    return np.asarray(cv.GaussianBlur(out, (3, 3), 0), dtype=np.uint8)


def _clicks(camera: Camera, off: float = 0, seed: int = 1, sheet: Sheet = NHL) -> list[Mark]:
    rng, marks = np.random.default_rng(seed), []
    for name, spot in SPOTS.items():
        x, y = spot(sheet)
        # A person clicks a line wherever it is clear.
        y = (28.0 if name.endswith("far") else -20.0) if y is None else y
        u, v = camera.picture(np.array([x]), np.array([y]))
        du, dv = rng.uniform(-off, off, 2)
        marks.append(Mark(name, float(u[0] + du), float(v[0] + dv)))
    return marks


def _miss(rink: Rink, camera: Camera) -> tuple[float, float]:
    """The worst place in the middle and at the ends, in feet."""
    x, y = (a.ravel() for a in np.meshgrid(np.arange(-85.0, 86, 10), np.arange(-32.0, 33, 8)))
    a, b = rink.camera.feet(*camera.picture(x, y))
    e = np.hypot(a - x, b - y)
    return float(e[np.abs(x) < 30].max()), float(e[np.abs(x) > 60].max())


class SurveyTests(unittest.TestCase):
    def test_exact_clicks_give_exact_feet_at_both_picture_sizes(self) -> None:
        for size in SIZES:
            with self.subTest(size=size):
                camera = _camera(size)
                rink = survey("sheet", _clicks(camera), size)
                self.assertTrue(rink.go)
                self.assertEqual(rink.freed, ())
                self.assertLess(max(_miss(rink, camera)), 0.02)

    def test_clicks_a_few_pixels_off_stay_near_and_paint_brings_them_nearer(self) -> None:
        for size in SIZES:
            camera = _camera(size)
            image = _draw(camera, size)
            for seed in range(3):
                with self.subTest(size=size, seed=seed):
                    marks = _clicks(camera, 3, seed)
                    clicked = survey("sheet", marks, size)
                    snapped = survey("sheet", marks, size, image)
                    self.assertTrue(snapped.go, snapped.refused)
                    dots = [m for m in snapped.marks if "-dot-" in m.name]
                    self.assertTrue(all(m.snapped for m in dots))
                    middle, ends = _miss(snapped, camera)
                    self.assertLess(middle, 0.3)
                    self.assertLess(ends, 0.8)
                    self.assertLess(middle + ends, sum(_miss(clicked, camera)))

    def test_every_error_comes_from_a_fit_without_that_mark(self) -> None:
        size = SIZES[0]
        marks = _clicks(_camera(size))
        i = [m.name for m in marks].index("left-neutral-dot-near")
        marks[i] = replace(marks[i], u=marks[i].u + 60)
        rink = survey("sheet", marks, size)
        self.assertEqual(rink.refused, "click again: left-neutral-dot-near")
        self.assertGreater(rink.marks[i].error_ft or 0, 1.5)

    def test_a_sheet_of_another_size_is_measured(self) -> None:
        size = SIZES[0]
        camera = _camera(size)
        for sheet, freed in (
            (Sheet(width=98), ("width",)),
            (Sheet(length=188, width=85, blue=23), ("width", "length", "blue")),
        ):
            with self.subTest(sheet=sheet):
                rink = survey("sheet", _clicks(camera, sheet=sheet), size)
                self.assertTrue(rink.go, rink.refused)
                self.assertEqual(rink.freed, freed)
                self.assertAlmostEqual(rink.sheet.width, sheet.width, delta=0.2)
                self.assertAlmostEqual(rink.sheet.length, sheet.length, delta=0.2)
                self.assertAlmostEqual(rink.sheet.blue, sheet.blue, delta=0.2)

    def test_a_lens_the_formula_does_not_know_gives_no_positions(self) -> None:
        size = SIZES[0]
        middle = (size[0] - 1) / 2
        marks = [
            replace(m, u=middle + (m.u - middle) * (1 - 0.15 * ((m.u - middle) / middle) ** 2))
            for m in _clicks(_camera(size))
        ]
        rink = survey("sheet", marks, size)
        self.assertFalse(rink.go)
        self.assertTrue(np.isnan(rink.place(np.array([1900.0]), np.array([1000.0]))[0]).all())

    def test_too_few_marks_or_an_empty_end_is_not_a_survey(self) -> None:
        marks = _clicks(_camera(SIZES[0]))
        for some in (
            marks[:15],
            [m for m in marks if not m.name.startswith("left")],
            [*marks, marks[0]],
        ):
            with self.assertRaises(ValueError):
                survey("sheet", some, SIZES[0])

    def test_feet_end_at_the_boards_and_boxes_stand_on_their_skates(self) -> None:
        camera = _camera(SIZES[0])
        rink = survey("sheet", _clicks(camera), SIZES[0])
        x, y = rink.place(
            *camera.picture(np.array([0.0, 0, 99, 95]), np.array([40.0, 50, 0, 40]))
        )
        self.assertEqual(np.isnan(x).tolist(), [False, True, False, True])
        self.assertEqual(np.isnan(y).tolist(), np.isnan(x).tolist())
        u, v = camera.picture(np.array([10.0]), np.array([5.0]))
        box = np.array([[round(u[0]) - 20, round(v[0]) - 98, 40, 100]])
        a, b = rink.place_boxes(box)
        self.assertLess(np.hypot(a[0] - 10, b[0] - 5), 0.5)

    def test_faceoffs_away_from_the_dots_refuse_the_sheet(self) -> None:
        rink = survey("sheet", _clicks(_camera(SIZES[0])), SIZES[0])
        self.assertTrue(check_faceoffs(rink, [(0, 1.0)] * 5 + [(69, 2.5)] * 5).go)
        self.assertEqual(check_faceoffs(rink, [(69, 3.5)] * 5).refused, "faceoffs ends off")
        self.assertTrue(check_faceoffs(rink, [(69, 3.5)] * 4).go)


class CameraTests(unittest.TestCase):
    def setUp(self) -> None:
        self.size = SIZES[0]
        self.camera = _camera(self.size)
        self.image = _draw(self.camera, self.size)
        self.rink = survey("sheet", _clicks(self.camera), self.size)
        self.known = patches(self.rink, self.image)

    def _turned(self, pixels: float, roll: float = 0) -> Camera:
        turn = pixels * self.camera.pixel
        return replace(
            self.camera,
            yaw=self.camera.yaw + turn,
            pitch=self.camera.pitch + turn / 2,
            roll=self.camera.roll + roll,
        )

    def test_the_same_view_keeps_its_record(self) -> None:
        moved = check_camera(self.rink, self.known, self.image)
        self.assertIs(moved.rink, self.rink)
        self.assertIsNone(moved.reason)

    def test_a_small_turn_is_corrected(self) -> None:
        for pixels, roll in ((5, 0), (-9, 0.001)):
            with self.subTest(pixels=pixels):
                camera = self._turned(pixels, roll)
                image = cv.convertScaleAbs(_draw(camera, self.size), alpha=0.8)
                moved = check_camera(self.rink, self.known, np.asarray(image, np.uint8))
                assert moved.rink is not None, moved.reason
                self.assertGreater(max(_miss(self.rink, camera)), 1)
                self.assertLess(max(_miss(moved.rink, camera)), 0.35)

    def test_a_large_turn_another_place_or_another_picture_gives_no_positions(self) -> None:
        hung = replace(self.camera, x=self.camera.x + 1.5, height=self.camera.height + 1)
        for name, image in (
            ("turned", _draw(self._turned(30), self.size)),
            ("hung elsewhere", _draw(hung, self.size)),
            ("dark", np.zeros_like(self.image)),
            ("small", self.image[::2, ::2]),
        ):
            with self.subTest(name):
                moved = check_camera(self.rink, self.known, np.asarray(image, np.uint8))
                self.assertIsNone(moved.rink)
                self.assertIsNotNone(moved.reason)


class PictureTests(unittest.TestCase):
    def test_people_leave_and_the_rink_stays(self) -> None:
        rink = np.random.default_rng(2).integers(0, 255, (150, 200, 3), np.uint8)
        frames = []
        for i in range(30):
            frame = rink.copy()
            frame[40:120, i * 6 : i * 6 + 20] = 0
            frames.append(frame)
        np.testing.assert_array_equal(clear_picture(frames), rink)
        with self.assertRaises(ValueError):
            clear_picture(frames[:5])
        with self.assertRaises(ValueError):
            clear_picture([*frames[:20], rink[1:]])

    def test_moments_are_inside_the_film(self) -> None:
        self.assertEqual(moments(60_000, 3), [10_000, 30_000, 50_000])


class RecordTests(unittest.TestCase):
    def test_a_record_reads_back_and_a_broken_one_is_refused(self) -> None:
        rink = survey("sheet", _clicks(_camera(SIZES[0]), 1), SIZES[0], bench="near")
        text = rink.write()
        self.assertEqual(read(text), rink)
        for change in (
            {"kind": "other"},
            {"extra": 1},
            {"picture": [0, 0]},
            {"camera": {**json.loads(text)["camera"], "height": float("nan")}},
            {"sheet": {"length": 200, "width": 8500, "blue": 25.5}},
            {"sheet": {"length": 10**400, "width": 85, "blue": 25.5}},
            {"camera": {**json.loads(text)["camera"], "x": float("inf")}},
            {"marks": [{"name": "elsewhere", "u": 1, "v": 1, "snapped": False, "error_ft": 0}]},
            {"marks": None},
            {"version": True},
            {"errors": {}},
            {"freed": ["height"]},
        ):
            with self.subTest(change=change), self.assertRaises(ValueError):
                read(json.dumps({**json.loads(text), **change}))
        for broken in ("[]", "{", "1", " " * 70_000):
            with self.assertRaises(ValueError):
                read(broken)


if __name__ == "__main__":
    unittest.main()
