"""Offline Pano map checks on generated exposure sequences."""

from __future__ import annotations

import json
import math
import tempfile
import unittest
from itertools import pairwise
from pathlib import Path
from typing import Any

from processor.director import DEFAULT_LENS, Observation, _Camera, direct_replay


def group(x: int, y: int = 840, count: int = 6) -> list[list[int]]:
    return [[90000000 + n, x + n * 60, y, 48, 108] for n in range(count)]


def manifest(*spans: tuple[float, float]) -> dict[str, Any]:
    return {
        "version": 1,
        "seconds": max(t + d for t, d in spans),
        "parts": [{"start": t, "seconds": d} for t, d in spans],
    }


def _exposure(i: int, start: int = 450, cut: bool = False, source: int = 0) -> Observation:
    group = [[100 + k, start + k * 65 + i * 15, 820, 52, 115] for k in range(6)]
    return source, i / 5, group, cut


class CameraDirector(unittest.TestCase):
    def setUp(self) -> None:
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)

    def maps(self, index: dict[str, Any], frames: list[Observation]) -> list[list[list[Any]]]:
        direct_replay(index, frames, self.root, pano=True)
        parts = []
        for i, part in enumerate(index["parts"]):
            data = (self.root / f"{i}.json").read_bytes()
            self.assertLess(len(data), 240 * 1024)
            ticks = json.loads(data)
            count = math.ceil(part["seconds"] * 5 - 1e-7)
            if len(ticks[0]) == 6:
                stamps = [t[5] for t in ticks]
                self.assertTrue(all(type(at) is int for at in stamps))
                self.assertEqual(stamps, sorted(set(stamps)))
                self.assertGreaterEqual(stamps[0], 0)
                self.assertLess(stamps[-1], round(part["seconds"] * 1e6))
                self.assertLessEqual(len(ticks), count * 2 + 1)
            else:
                self.assertEqual(len(ticks), count)
                self.assertTrue(all(len(t) == 5 for t in ticks))
            for tick in ticks:
                yaw, pitch, field, support, spots = tick[:5]
                self.assertTrue(-90 <= yaw <= 90 and -10 <= pitch <= 75 and 23 <= field <= 94)
                self.assertTrue(0 <= support <= 100)
                if spots is not None:
                    self.assertLessEqual(len(spots), 32)
                    self.assertEqual(len({p[0] for p in spots}), len(spots))
            parts.append(ticks)
        return parts

    def test_native_measurements_are_neither_dropped_nor_shifted_to_the_part_clock(self) -> None:
        # Real exposures are selected on the source clock. Movie splits can
        # land on any frame, including between two observations at 24 fps.
        for fps in (24, 30):
            with self.subTest(fps=fps):

                def stamp(n: int, rate: int = fps) -> int:
                    return round(n * 1_000_000 / rate)

                total = 350 * fps
                stride = fps * 20 - 1
                boundaries = [*range(0, total, stride), total]
                parts = [
                    (stamp(a) / 1e6, (stamp(b) - stamp(a)) / 1e6) for a, b in pairwise(boundaries)
                ]
                frames = [n for n in range(total) if n * 5 // fps > (n - 1) * 5 // fps]
                observations: list[Observation] = [
                    (0, stamp(n) / 1e6, [[4, i + 20, 850, 42, 118]], False)
                    for i, n in enumerate(frames)
                ]
                direct_replay(manifest(*parts), observations, self.root, pano=True)
                received = []
                for part, first in enumerate(boundaries[:-1]):
                    ticks = json.loads((self.root / f"{part}.json").read_bytes())
                    offsets = [t[5] if len(t) == 6 else j * 200_000 for j, t in enumerate(ticks)]
                    self.assertEqual(offsets, sorted(set(offsets)))
                    self.assertLess(offsets[-1], stamp(boundaries[part + 1]) - stamp(first))
                    for delta, tick in zip(offsets, ticks, strict=True):
                        if tick[4]:
                            received.append((stamp(first) + delta, tick[4][0][1]))
                self.assertEqual(len(received), 1750)
                for i, (n, actual) in enumerate(zip(frames, received, strict=True)):
                    self.assertEqual(actual, (stamp(n), i + 41))

    def test_two_observations_in_one_bin_retain_both_and_respect_the_cut(self) -> None:
        # No existing late observation may be overwritten by a new earlier one.
        rows: list[Observation] = [
            (0, 1.193, group(212), True),
            (0, 1.010, group(204), False),
            (0, 1.403, group(228), False),
        ]
        direct_replay(manifest((1, 0.45)), rows, self.root, pano=True)
        ticks = json.loads((self.root / "0.json").read_bytes())
        seen = [row for row in ticks if row[4]]
        self.assertEqual([row[5] for row in seen], [10_000, 193_000, 403_000])
        self.assertEqual([row[4][0][1] for row in seen], [228, 236, 252])
        self.assertEqual(seen[1][4][0][9], 0)
        self.assertNotEqual(seen[1][4][0][0], seen[0][4][0][0])

    def test_a_lower_picture_says_its_span_and_is_followed_inside_it(self) -> None:
        index = manifest((0, 3))
        direct_replay(index, [(0, 0, group(900), False)], self.root, pano=True, view=(180, 45))
        self.assertEqual(index["view"], [180, 45])
        for tick in json.loads((self.root / "0.json").read_bytes()):
            # Sixteen by nine inside 45 degrees of height is a little over 70 wide.
            self.assertLess(tick[2], 75)
        direct_replay(index, [], self.root, pano=True)
        self.assertNotIn("view", index)

    def test_only_verified_panorama_gets_maps(self) -> None:
        index = manifest((0, 3))
        index["lens"] = [0, 20, 0]
        direct_replay(index, [(0, 0, group(900), False)], self.root, pano=False)
        self.assertNotIn("lens", index)
        self.assertFalse(list(self.root.iterdir()))
        blank = self.maps(index, [])[0]
        self.assertEqual(index["lens"], [0, 20, 0])
        self.assertTrue(all(t[0:2] == [0, 20] and t[2] >= 80 and t[3:] == [0, None] for t in blank))

    def test_exact_half_open_game_clock_and_empty_exposures(self) -> None:
        index = manifest((0.1, 0.2), (4.03, 0.61), (105.21, 0.40000000000001))
        ticks = self.maps(
            index,
            [
                (0, 0.099999, group(100), False),
                (0, 0.3, group(200), True),
                (0, 4.029999, group(600), True),
                (0, 4.03, [], False),
                (0, 4.23, group(900), False),
                (0, 4.63, group(920), False),
                (0, 4.64, group(3000), False),
                (0, 105.41, group(2200), False),
                (0, 105.21, group(2150), False),
            ],
        )
        self.assertEqual(ticks[0][0][-1], None)
        self.assertEqual(ticks[1][0][-1], [])
        self.assertEqual(ticks[1][1][-1][0][1], 924)
        self.assertIsNone(ticks[1][2][-1])
        self.assertEqual(ticks[1][3][-1][0][1], 944)
        self.assertEqual([t[-1][0][1] for t in ticks[2]], [2174, 2224])

    def test_no_context_from_unretained_clock_or_adjacent_scout_cut(self) -> None:
        index = manifest((1, 1), (2, 1), (3.01, 1))
        before = [(0, i / 5, group(140), False) for i in range(10)]
        visible = [(0, 2 + i / 5, group(3200), i == 0) for i in range(5)]
        after = [(0, 3.01 + i / 5, group(100), False) for i in range(5)]
        original = self.maps(index, visible)[1]
        self.assertEqual(self.maps(index, before + visible + after)[1], original)
        self.assertTrue(all(spot[9] == 0 for spot in original[0][4]))
        self.assertTrue(all(t[0] > 30 for t in original))
        # A neighboring clip must also be independent of this one.
        self.assertEqual(self.maps(index, before)[0], self.maps(index, before + visible)[0])

    def test_scout_ids_do_not_count_the_duration_of_other_windows(self) -> None:
        visible = [(0, 20 + i / 5, group(850), i == 0) for i in range(5)]
        short = self.maps(manifest((10, 1), (20, 1)), visible)[1]
        long = self.maps(manifest((0, 20), (20, 1)), visible)[1]
        self.assertEqual(short, long)

    def test_bottom_right_marker_is_a_pixel_inside_the_image(self) -> None:
        tick = self.maps(manifest((0, 0.2)), [(0, 0, [[8, 3839, 1880, 1, 40]], False)])[0][0]
        self.assertEqual(tick[4][0][1:5], [3839, 1919, 1, 40])

    def test_ids_survive_order_and_normal_part_split_only(self) -> None:
        index = manifest((0, 0.4), (0.4, 1.4))
        first, rest = self.maps(
            index,
            [
                (0, 0, group(516), False),
                (0, 0.2, group(533)[::-1], False),
                (0, 0.4, group(550), False),
                (0, 0.6, group(568), False),
                (0, 0.8, group(575), True),
                (1, 1.0, group(589), False),
                (1, 1.4, group(604), False),
                (1, 1.6, group(2600), False),
            ],
        )
        ids = [p[0] for p in first[0][4]]
        self.assertEqual(ids[::-1], [p[0] for p in first[1][4]])
        self.assertEqual(ids, [p[0] for p in rest[0][4]])
        self.assertTrue(all(p[9] == 1 and p[7] == 2 for p in rest[1][4]))
        self.assertIsNone(rest[4][4])
        for i in (2, 3, 5, 6):  # cut, new source, dropout, impossible jump
            self.assertTrue(all(p[9] == p[7] == 0 for p in rest[i][4]))
            current = [p[0] for p in rest[i][4]]
            self.assertTrue(set(current).isdisjoint(ids))
            ids = current

    def test_lost_track_does_not_resume_through_other_people(self) -> None:
        ticks = self.maps(
            manifest((0, 0.6)),
            [
                (0, 0, group(900), False),
                (0, 0.2, group(912)[1:], False),
                (0, 0.4, group(924), False),
            ],
        )[0]
        start, _, end = [t[4] for t in ticks]
        self.assertNotEqual(start[0][0], end[0][0])
        self.assertEqual(end[0][9], 0)
        self.assertEqual([p[0] for p in start[1:]], [p[0] for p in end[1:]])

    def test_all_contacts_including_offscreen_are_anonymous(self) -> None:
        rows = [
            (0, i / 5, group(420 + i * 20) + [[90001000, 3600, 796, 48, 104]], False)
            for i in range(24)
        ]
        ticks = self.maps(manifest((0, 4.8)), rows)[0]
        self.assertLess(ticks[10][0], -30)
        self.assertGreater(_Camera(DEFAULT_LENS).angles(3624, 900)[0], 60)
        for (_, _, boxes, _), (_, _, _, _, spots) in zip(rows, ticks, strict=True):
            self.assertEqual(len(spots), len(boxes))
            for (raw, x, y, w, h), s in zip(boxes, spots, strict=True):
                self.assertNotEqual(s[0], raw)
                self.assertEqual(s[1:7], [x + w // 2, y + h, w, h, None, None])
                self.assertEqual([s[8], *s[10:]], [0, 0, 0])
        changed = [
            (source, at, [[key + 98301, *box] for key, *box in boxes], cut)
            for source, at, boxes, cut in rows
        ]
        self.assertEqual(self.maps(manifest((0, 4.8)), changed)[0], ticks)
        self.assertNotIn(b"90001000", (self.root / "0.json").read_bytes())

    def test_maximum_part_and_track_count(self) -> None:
        frames = [(7, i / 5, group(1000, 1320, 34), True) for i in range(101)]
        ticks = self.maps(manifest((0, 20.1)), frames)[0]
        self.assertEqual(len(ticks), 101)
        self.assertTrue(all(len(t[4]) == 32 for t in ticks))

    def test_invalid_inputs_fail_before_any_publication(self) -> None:
        for index in (
            manifest((0, 20.11)),
            manifest((0, 5), (4, 1)),
            manifest((0, 0)),
            manifest((-1, 3)),
            manifest((0, math.inf)),
            manifest((0, 1)) | {"version": True},
            manifest((0, 1)) | {"lens": [1, 2, math.nan]},
        ):
            with self.subTest(index=index), self.assertRaisesRegex(ValueError, "^invalid_replay$"):
                direct_replay(index, [], self.root, pano=True)
        invalid: list[Any] = [
            (False, 0, [], False),
            (0, math.nan, [], False),
            (0, 0, [], "false"),
            (0, 0, [[], []], False),
            (0, 0, [[1, 3839, 0, 5, 5]], False),
            (0, 0, [[1, 15, 0, 1, -6]], False),
            (0, 0, group(0) + group(80), False),
            (0, 0, [[1, 11, 12, 13, 14, 15]], False),
            (0, 0, [[1, math.nan, 1, 1, 1]], False),
            (0, 0, [["person", 0, 0, 5, 5]], False),
        ]
        for frame in invalid:
            index = manifest((0, 1))
            with self.subTest(frame=frame), self.assertRaisesRegex(ValueError, "^invalid_replay$"):
                direct_replay(index, [frame], self.root, pano=True)
            self.assertNotIn("lens", index)
        self.assertFalse(list(self.root.iterdir()))

    def test_rays_use_downward_pitch_rolled_source_and_full_pano(self) -> None:
        generic = _Camera(DEFAULT_LENS)
        for x, y, yaw, pitch in (
            (1919.5, 959.5, 0, 20),
            (1919.5, -0.5, 0, -25),
            (1919.5, 1919.5, 0, 65),
            (-0.5, 959.5, -90, 0),
            (3839.5, 959.5, 90, 0),
        ):
            a, b = generic.angles(x, y)
            self.assertAlmostEqual(a, yaw)
            self.assertAlmostEqual(b, pitch)
        lens = (-3.5, 19.0, 2.0)
        camera = _Camera(lens)
        self.assertAlmostEqual(camera.angles(1919.5, 959.5)[0], lens[0])
        self.assertAlmostEqual(camera.angles(1919.5, 959.5)[1], lens[1])
        self.assertGreater(camera.angles(2700, 960)[1], camera.angles(1140, 960)[1])
        index = manifest((0, 2)) | {"lens": list(lens)}
        self.assertEqual(self.maps(index, [])[0][0][:2], list(lens[:2]))
        self.assertEqual(index["lens"], list(lens))

    def test_viewport_edges_stay_on_source_after_pose_rounding(self) -> None:
        # Independently project the four edges, including between corners,
        # into the unrolled 20-degree-down source used for a new rink.
        camera = _Camera(DEFAULT_LENS)
        s = math.sin(math.radians(20))
        c = math.cos(math.radians(20))
        for yaw in (-88, -65, -55, 0, 55, 65, 88):
            for pitch in (-10, 8, 15, 39, 55, 75):
                for field in (43, 64, 86):
                    pan, tilt, fov = (
                        math.radians(round(a, 2)) for a in camera.bound(yaw, pitch, field)
                    )
                    w = math.tan(fov / 2)
                    h = w * 9 / 16
                    for j in range(49):
                        k = j / 24 - 1
                        for u, v in ((k * w, -h), (k * w, h), (-w, k * h), (w, k * h)):
                            f = math.cos(tilt) - v * math.sin(tilt)
                            y = math.sin(tilt) + v * math.cos(tilt)
                            z = f * math.cos(pan) - u * math.sin(pan)
                            self.assertGreater(z * c + y * s, 0)
                            latitude = (y * c - z * s) / math.sqrt(1 + u * u + v * v)
                            self.assertLess(abs(latitude), math.sin(math.radians(44.1)))

    def test_smooth_lead_in_both_directions_without_a_puck_signal(self) -> None:
        for direction in (-1, 1):
            frames = [(0, i / 5, group(1746 + direction * 30 * (i - 40)), False) for i in range(81)]
            ticks = self.maps(manifest((0, 8), (8, 8.2)), frames)
            path = ticks[0] + ticks[1]
            self.assertLess(direction * path[0][0], -40)
            self.assertGreater(direction * path[-1][0], 40)
            # At optical center, the moving group already has space ahead.
            self.assertGreater(direction * path[40][0], 0.2)
            self.assertLess(direction * path[40][0], 3)
            self.assertLess(path[40][2], 55)
            for previous, now in pairwise(path):
                for i, step in enumerate((6, 3, 3)):
                    self.assertLessEqual(abs(previous[i] - now[i]), step + 0.01)

    def test_moving_cluster_outweighs_stationary_detections_and_uncertainty_widens(self) -> None:
        run = manifest((0, 5))
        moving = [(0, i / 5, group(280 + 23 * i), False) for i in range(25)]
        still = [[47000 + i, 2890 + 60 * i, 820, 40, 110] for i in range(9)]
        both = [(s, t, tracks + still, cut) for s, t, tracks, cut in moving]
        tracked = self.maps(run, moving)[0][12]
        mixed = self.maps(run, both)[0][12]
        sparse = self.maps(run, [(s, t, tracks[:1], cut) for s, t, tracks, cut in moving])[0][12]
        self.assertLess(mixed[0], -25)
        self.assertGreater(mixed[2], tracked[2])
        self.assertLess(mixed[3], tracked[3])
        self.assertGreater(sparse[2], tracked[2])
        self.assertEqual(sparse[3], 0)
        self.assertEqual(len(sparse[4]), 1)
        self.assertEqual(len(mixed[4]), 15)

    def test_no_camera_reset_in_fractional_tail(self) -> None:
        obs = [_exposure(i) for i in range(100)]
        expected = self.maps(manifest((0, 20)), obs)[0]
        for edge in (6.033333, 6.066667, 6.1, 6.133333, 6.166667):
            with self.subTest(edge=edge):
                pieces = [(0, edge), (edge, 14.2 - edge), (14.2, 5.8)]
                groups = self.maps(manifest(*pieces), obs)
                # The final sample was at 14.0. It remains the actual last
                # exposure, with no invented blank between it and 14.2.
                self.assertEqual(groups[1][-1][5], round((14 - edge) * 1e6))
                self.assertEqual(len(groups[1]), 40)
                observed = [t for p in groups for t in p if t[4] is not None]
                self.assertEqual([t[:5] for t in observed], expected)
                self.assertTrue(all(s[9] == 1 for s in groups[2][0][4]))

    def test_fractional_tail_respects_access_and_real_discontinuities(self) -> None:
        for kind in ("access", "source", "gap", "dropped", "empty"):
            with self.subTest(kind=kind):
                parts = [(0, 1.1), (1.1, 1.1), (2.21, 2.19) if kind == "gap" else (2.2, 2.2)]
                before = [_exposure(i) for i in range(11)]
                after = [
                    _exposure(
                        i,
                        start=3030,
                        cut=kind == "access" and i == 11,
                        source=int(kind == "source"),
                    )
                    for i in range(11 + int(kind in ("gap", "dropped")), 22)
                ]
                if kind == "empty":
                    after[0] = (0, 2.2, [], False)
                a, b, c = self.maps(manifest(*parts), before + after)
                self.assertEqual([a, b], self.maps(manifest(*parts), before)[:2])
                self.assertEqual(c, self.maps(manifest(*parts), after)[2])
                self.assertEqual([t[5] for t in b], list(range(100_000, 1_100_000, 200_000)))
                self.assertTrue(all(t[4] for t in b))
                self.assertTrue(all(s[9] == 0 for s in next(t[4] for t in c if t[4])))

    def test_never_bridge_past_an_edit_in_the_same_bin(self) -> None:
        parts = [(0, 1.1), (1.1, 1.1), (2.2, 2.2)]
        before = [_exposure(i) for i in range(11)]
        before.append((0, 2.05, _exposure(10, 3100)[2], True))
        after = [_exposure(i, start=3030) for i in range(11, 22)]
        a, b, c = self.maps(manifest(*parts), before + after)
        self.assertEqual([a, b], self.maps(manifest(*parts), before)[:2])
        self.assertEqual(c, self.maps(manifest(*parts), after)[2])

    def test_whole_missing_tick_remains_unknown(self) -> None:
        parts = [(0, 3.2)]
        before = [_exposure(i) for i in range(7)]
        after = [_exposure(i, start=3040) for i in range(8, 16)]
        data = self.maps(manifest(*parts), before + after)[0]
        self.assertEqual(data[:8], self.maps(manifest(*parts), before)[0][:8])
        self.assertEqual(data[8:], self.maps(manifest(*parts), after)[0][8:])
        self.assertIsNone(data[7][4])
        self.assertEqual(data[7][3], 0)

    def test_source_switch_empty_and_missing_reset_anticipation(self) -> None:
        for boundary in ("source", "gap", "empty", "cut"):
            before = [(0, i / 5, group(160), False) for i in range(8)]
            after = [
                (int(boundary == "source"), i / 5, group(3300), boundary == "cut" and i == 8)
                for i in range(8, 16)
            ]
            if boundary == "gap":
                before.pop()
            elif boundary == "empty":
                before[-1] = (0, 1.4, [], False)
            index = manifest((0, 3.2))
            all_ticks = self.maps(index, before + after)[0]
            self.assertEqual(all_ticks[:8], self.maps(index, before)[0][:8])
            self.assertEqual(all_ticks[8:], self.maps(index, after)[0][8:])
