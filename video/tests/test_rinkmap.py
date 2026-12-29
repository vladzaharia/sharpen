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
    Half,
    Mark,
    Rink,
    Sheet,
    clear_picture,
    moments,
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
                    # From this low a net is a few pixels wide: no paint, and nothing to snap to.
                    marks = [m for m in _clicks(camera, 3, seed) if "-post-" not in m.name]
                    clicked = survey("sheet", marks, size)
                    snapped = survey("sheet", marks, size, image)
                    self.assertTrue(snapped.go, snapped.refused)
                    dots = [m for m in snapped.marks if "-dot-" in m.name]
                    self.assertTrue(all(m.snapped for m in dots))
                    middle, ends = _miss(snapped, camera)
                    self.assertLess(middle, 0.3)
                    self.assertLess(ends, 0.8)
                    self.assertLess(middle + ends, sum(_miss(clicked, camera)))

    def test_what_is_asked_of_paint_grows_with_rough_ice_and_never_jumps(self) -> None:
        size, name = SIZES[1], "left-end-dot-near"
        camera = _camera(size)
        clicks = _clicks(camera)
        i = [m.name for m in clicks].index(name)
        v, u = np.mgrid[0 : size[1], 0 : size[0]].astype(float)
        x, y = camera.feet(u, v)
        at, across = SPOTS[name](NHL)
        assert across is not None
        dot = np.hypot(x - at, y - across) < 1
        rough = np.random.default_rng(1).normal(0, 1, dot.shape)
        rough = cv.GaussianBlur(rough, (5, 5), 0)
        rough /= rough.std()
        # The ice there is 4.4 and 4.5 levels off its middle: in whole levels 4 and 5, so a
        # dot too faint for the first would count, and one clear enough for the second not.
        for off, paint, there in ((6.0, 12.25, False), (6.0, 13.5, True), (6.2, 13.5, True)):
            with self.subTest(off=off, paint=paint):
                gray = np.round(180 + off * rough - paint * dot).clip(0, 255).astype(np.uint8)
                rink = survey("sheet", clicks, size, cv.cvtColor(gray, cv.COLOR_GRAY2BGR))
                self.assertEqual(rink.marks[i].snapped, there)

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


class Halves(unittest.TestCase):
    """A camera of two lenses side by side, each with its own bend."""

    SIZE = (3840, 1536)
    PAIR = Camera(
        -0.144467, -53.8046, 12.6318, -0.0641275, -0.38927, 0, 0.000770751, 897.693, 1919.5,
        halves=(
            Half(-0.782288, -0.0274411, -0.0115282, 0.000770751, 897.693, 964, 0.779554, (0.0801008, 0.143531, 0.148903, 0.0102788), (-0.126301, -0.355557)),
            Half(0.782288, 0.0274411, 0.0398537, 0.000761419, 748.839, 2884, 0.837052, (0.076426, -0.0703693, 0.129918, -0.19899), (0.16786, -0.00166954)),
        ),
        seam=1930,
    )  # fmt: skip
    X, Y = (a.ravel() for a in np.meshgrid(np.arange(-99.0, 100, 6), np.arange(-49.0, 50, 7)))

    def test_there_and_back(self) -> None:
        for tall in (1.0, 1.25):
            camera = replace(self.PAIR, tall=tall)
            for z in (0.0, 4.0):
                u, v = camera.picture(self.X, self.Y, z)
                seen = replace(camera, height=camera.height - z).feet(u, v)
                np.testing.assert_allclose(seen, (self.X, self.Y), atol=1e-6)

    def test_each_side_of_the_seam_is_its_own_lens(self) -> None:
        u, _ = self.PAIR.picture(self.X, self.Y)
        left, right = self.X[u < self.PAIR.seam], self.X[u >= self.PAIR.seam]
        self.assertLess(left.max(), 12)
        self.assertGreater(right.min(), -12)
        first, second = self.PAIR.halves or ()
        off = replace(self.PAIR, halves=(first, replace(second, yaw=second.yaw + 0.01)))
        moved = np.abs(off.picture(self.X, self.Y)[0] - u)
        self.assertEqual(moved[u < self.PAIR.seam - 40].max(), 0)
        self.assertGreater(moved[u > self.PAIR.seam + 40].min(), 3)

    def test_the_canvas_changes_no_place(self) -> None:
        own = replace(survey("s", _clicks(_camera(self.SIZE)), self.SIZE), camera=self.PAIR)
        canvas = own.onto(1920)
        self.assertEqual(read(canvas.write()), canvas)
        u, v = own.camera.picture(self.X, self.Y)
        a, b = canvas.camera.picture(self.X, self.Y)
        np.testing.assert_allclose((a, b), (u, v * 1920 / 1536), atol=1e-6)
        np.testing.assert_allclose(canvas.place(a, b), own.place(u, v), atol=1e-6)

    def test_what_a_pixel_covers_is_told_at_each_place(self) -> None:
        c = self.PAIR
        for x, y in ((-20.0, 5.0), (-88.0, -10.0), (80.0, -30.0), (60.0, 40.0)):
            with self.subTest(x=x, y=y):
                look = np.array([x - c.x, y - c.y, -c.height])
                far = np.linalg.norm(look)
                side = np.cross(look, [0, 0, 1])
                side /= np.linalg.norm(side)
                up = np.cross(side, look / far)
                ends = [s * a * far * 0.005 + [x, y, 0] for a in (side, up) for s in (1, -1)]
                u, v = c.picture(*np.array(ends).T)
                across, high = np.hypot(u[0] - u[1], v[0] - v[1]), np.hypot(u[2] - u[3], v[2] - v[3])
                told = np.asarray(c.covers(np.array([x]), np.array([y])))
                self.assertAlmostEqual(float(told[0] * np.sqrt(across * high)), 0.01, 4)
        self.assertEqual(replace(c, halves=None).covers(np.zeros(2), np.zeros(2)), c.pixel)

    def test_what_is_behind_or_far_beside_is_outside_the_picture(self) -> None:
        x, y = np.array([5.0, -400, 400, 0]), np.array([-400.0, -90, -90, -300])
        u, v = self.PAIR.picture(x, y)
        inside = (u >= 0) & (u < self.SIZE[0]) & (v >= 0) & (v < self.SIZE[1])
        self.assertFalse(inside.any())

    def test_a_record_says_it_only_where_it_is_so(self) -> None:
        one = survey("s", _clicks(_camera(SIZES[0])), SIZES[0])
        self.assertFalse({"halves", "seam"} & set(json.loads(one.write())["camera"]))
        pair = replace(one, camera=self.PAIR)
        self.assertEqual(read(pair.write()), pair)
        half = json.loads(pair.write())["camera"]["halves"][0]
        for wrong in (
            [half], [half] * 3, "ab", 1, [half, {**half, "bend": [0, 0, 0]}], [half, {**half, "row": "1"}],
            [half, {**half, "upright": 0}], [half, {**half, "more": 1}], [half, None],
        ):  # fmt: skip
            raw = json.loads(pair.write())
            raw["camera"]["halves"] = wrong
            with self.subTest(wrong=wrong), self.assertRaises(ValueError):
                read(json.dumps(raw))
        for wrong in ({"seam": 0}, {"seam": 3840}, {"seam": None}, {"halves": None}):
            raw = json.loads(pair.write())
            raw["camera"] |= wrong
            with self.subTest(wrong=wrong), self.assertRaises(ValueError):
                read(json.dumps(raw))


if __name__ == "__main__":
    unittest.main()
