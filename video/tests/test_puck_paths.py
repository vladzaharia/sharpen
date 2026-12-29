"""Synthetic camera measurements and private status publication. No sockets or footage."""

from __future__ import annotations

import json
import unittest
from copy import deepcopy
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Condition
from unittest.mock import Mock, patch

from app import asking
from processor.asks import Asks
from processor.bodies import BodiesJob
from processor.contract import JobError
from processor.count import CountJob
from processor.director import Observation
from processor.puck_paths import PuckPath, puck_paths
from processor.saving import SaveJob
from processor.server import Handler, Server
from reviewer import review
from reviewer.contract import Record, settings
from test_reviewer import PAIR_LIMIT
from vision.iceplane import plane
from vision.tracking import Observer

US = 1_000_000


def transit(
    start: int = 0, count: int = 5, score: float = 50, source: int = 0, step: int = 200_000
) -> Record:
    dx = 40 if count <= 40 else 10
    return {
        "source": source,
        "score": score,
        "points": [[start + step * i, 1300.25 + i * dx, 857.45] for i in range(count)],
    }


def observations(row: Record) -> list[Observation]:
    return [(row["source"], p[0] / US, [], False) for p in row["points"]]


def mapped(*parts: tuple[float, float]) -> Record:
    return {
        "version": 1,
        "seconds": 14_400,
        "lens": [0, 20, 0],
        "parts": [{"start": start, "seconds": duration} for start, duration in parts],
    }


class PuckPaths(unittest.TestCase):
    def setUp(self) -> None:
        self.row = transit(10_100_001, source=1)
        self.index = mapped((10.100001, 0.4), (10.500001, 0.400001))
        self.sources = [1, 1]
        self.planes = frozenset({1})
        self.frames = observations(self.row)

    def export(self, rows: object) -> list[PuckPath]:
        return puck_paths(rows, self.index, self.sources, self.planes, self.frames)

    def test_subpixel_projection_and_exact_exposures_across_a_file_boundary(self) -> None:
        before = deepcopy((self.row, self.index, self.frames))
        (path,) = self.export([self.row])
        self.assertEqual((self.row, self.index, self.frames), before)
        self.assertEqual(path[0], [10_100_001, 1300, 857, -353, 110])
        self.assertNotEqual(path[0][3:], [round(v) for v in plane(1300, 857)])
        for point, (stamp, u, v) in zip(path, self.row["points"], strict=True):
            self.assertTrue(all(type(value) is int for value in point))
            self.assertEqual(point, [stamp, round(u), round(v), *map(round, plane(u, v))])
        self.assertEqual(json.loads(json.dumps(path)), path)

    def test_half_open_edges_and_a_single_microsecond_missing_between_exposures(self) -> None:
        for parts in (
            [(10.100002, 0.4), (10.500002, 0.4)],
            [(10.100001, 0.4), (10.500001, 0.4)],
            [(10.100001, 0.25), (10.350002, 0.55)],
            [(10.100001, 0.25), (10.3500011, 0.55)],
            [(10.100001, 0.25), (10.35, 0.55)],
        ):
            with self.subTest(parts=parts):
                self.index = mapped(*parts)
                self.assertEqual(self.export([self.row]), [])

    def test_a_short_flat_interval_or_camera_swap_cannot_hide_between_measurements(
        self,
    ) -> None:
        self.index = mapped((10.100001, 0.25), (10.350001, 0.01), (10.360001, 0.540001))
        self.planes = frozenset({0, 1})
        other = dict(self.row, source=0, score=99)
        self.frames.extend(observations(other))
        self.sources = [1, 0, 1]
        self.assertEqual(self.export([self.row, other]), [])
        self.sources = [1, 1, 1]
        self.index["parts"][1]["plain"] = True
        self.assertEqual(self.export([self.row, other]), [])
        del self.index["parts"][1]["plain"]
        self.assertEqual(self.export([self.row, other]), self.export([self.row]))
        self.assertEqual(len(self.export([self.row])), 1)
        self.assertEqual(self.export([other]), [])

    def test_independent_camera_paths_survive_a_gap_and_a_broken_neighbor(self) -> None:
        self.index = mapped((0, 1), (1.000001, 1))
        self.sources, self.planes = [0, 1], frozenset({0, 1})
        before, after = transit(score=20), transit(1_000_001, score=90, source=1)
        self.frames = observations(before) + observations(after)
        paths = self.export([after, before])
        self.assertEqual([p[0][0] for p in paths], [0, 1_000_001])
        # A malformed clock on the second source cannot qualify its own
        # path, or erase clear measurements on the first camera.
        self.frames.append(self.frames[-1])
        self.assertEqual(self.export([before, after]), paths[:1])

    def test_rounding_cannot_bring_an_outside_center_back_onto_the_ice(self) -> None:
        # Both centers round to the same pixels and the same rink coordinate.
        self.row["points"][2][1:] = [1920, 735.1]
        self.assertEqual(self.export([self.row])[0][2][1:], [1920, 735, -19, 425])
        self.row["points"][2][2] = 735.0
        self.assertEqual(self.export([self.row]), [])

    def test_no_survey_or_mapped_replay_no_paths(self) -> None:
        for planes in (frozenset(), frozenset({0}), frozenset({True})):
            self.planes = planes
            self.assertEqual(self.export([self.row]), [])
        self.planes = frozenset({1})
        self.sources = [1]
        self.assertEqual(self.export([self.row]), [])
        self.sources = [1, 1]
        for field in ("lens", "parts"):
            value = self.index.pop(field)
            self.assertEqual(self.export([self.row]), [])
            self.index[field] = value
        self.assertEqual(
            puck_paths([self.row], None, self.sources, self.planes, self.frames), []
        )
        self.index["parts"][0]["plain"] = True
        self.assertEqual(self.export([self.row]), [])

    def test_every_point_requires_the_original_camera_and_a_consecutive_measured_clock(
        self,
    ) -> None:
        replacements: list[list[Observation]] = [
            [],
            [(0, 10.500001, [], False)],
            [(1, 10.500001, [], True)],
            [(1, 10.500002, [], False)],
            [(1, 10.5000011, [], False)],
            [(1, 10.45, [], True), self.frames[2]],
            [(1, 10.45, [], False), self.frames[2]],
            [self.frames[2], self.frames[2]],
        ]
        for replacement in replacements:
            with self.subTest(replacement=replacement):
                frames = self.frames[:2] + replacement + self.frames[3:]
                self.assertEqual(
                    puck_paths([self.row], self.index, self.sources, self.planes, frames), []
                )

    def test_exact_cadence_limits_including_zero_and_near_thirty_fps(self) -> None:
        self.index, self.sources = mapped((0, 2)), [1]
        allowed = (198_000, 200_200, 202_000, 264_667, 266_933, 268_667)
        for step in (197_999, 202_001, 233_567, 264_666, 268_668, *allowed):
            with self.subTest(step=step):
                row = transit(source=1, step=step)
                self.frames = observations(row)
                paths = self.export([row])
                self.assertEqual(bool(paths), step in allowed)
                if paths:
                    self.assertEqual([p[0] for p in paths[0]], [i * step for i in range(5)])

    def test_malformed_and_off_ice_paths_are_skipped_whole_before_ranking(self) -> None:
        expected = self.export([self.row])
        invalid: list[object] = [
            None,
            {},
            dict(self.row, score=100, actor=1),
            dict(self.row, points=self.row["points"][:4]),
            *[
                dict(self.row, score=s)
                for s in (-1, 101, True, "88", float("nan"), float("inf"))
            ],
            *[dict(self.row, source=s) for s in (-1, 12, True, 1.0, "1", [1])],
        ]
        at = 10_500_001
        for point in (
            None,
            [at, 1300],
            [at, 1300, 857, 1],
            [float(at), 1300, 857],
            [at, True, 857],
            [at, 1300, "857"],
            [at, float("nan"), 857],
            [at, 1300, float("inf")],
            [at, -1, 857],
            [at, 3840, 857],
            [at, 1300, 1920],
            [at, 0, 0],  # Above the horizon.
            [at, 1920, 730],  # Beyond the boards.
            [at, 150, 1112],  # Inside the rectangle but outside its rounded corner.
        ):
            bad = deepcopy(self.row)
            bad.update(score=100)
            bad["points"][2] = point
            invalid.append(bad)
        for rows in (None, self.row, (), invalid):
            self.assertEqual(self.export(rows), [])
        self.assertEqual(self.export([*invalid, self.row]), expected)

    def batch(self, rows: list[Record], ticks: int) -> list[PuckPath]:
        parts = [(i, 20) for i in range(0, (ticks + 4) // 5, 20)]
        frames: list[Observation] = [(0, i / 5, [], False) for i in range(ticks)]
        return puck_paths(rows, mapped(*parts), [0] * len(parts), frozenset({0}), frames)

    def test_overlapping_endpoints_rank_before_chronological_export(self) -> None:
        rows = [transit(0, score=0), transit(800_000, score=100), transit(1_800_000)]
        chosen = self.batch(rows[::-1], 14)
        self.assertEqual([p[0][0] for p in chosen], [800_000, 1_800_000])
        self.assertEqual(self.batch(rows + rows, 14), chosen)

    def test_512_best_valid_paths_then_chronological_order(self) -> None:
        rows = [transit(i * US) for i in range(514)]
        rows[-1]["score"] = 95
        invalid = dict(rows[0], source=1, score=100)
        paths = self.batch([invalid] * 513 + rows[::-1], 514 * 5)
        self.assertEqual([p[0][0] // US for p in paths], [*range(511), 513])

    def test_4096_points_no_truncation_and_no_169_point_path(self) -> None:
        lengths = [169, *([168] * 24), 65, 64, 5]
        rows, tick = [], 0
        for i, count in enumerate(lengths):
            rows.append(transit(tick * 200_000, count=count, score=100 - i))
            tick += count
        paths = self.batch(rows[::-1], tick)
        self.assertEqual([len(p) for p in paths], [*([168] * 24), 64])
        self.assertEqual(sum(map(len, paths)), 4096)


def status(server: Server) -> Record:
    # Exercise /status serialization without constructing a socket.
    handler = Handler.__new__(Handler)
    handler.server = server
    handler.path = "/status"
    body = BytesIO()
    handler.wfile = body
    with patch.object(handler, "_headers") as headers:
        handler.do_GET()
        headers.assert_called_once_with(200, len(body.getvalue()), "application/json")
    result: Record = json.loads(body.getvalue())
    return result


class Publication(unittest.TestCase):
    def process(
        self,
        *,
        kind: str = "game",
        level: str = "own",
        early: bool = False,
        flat: bool = False,
        surveyed: bool = True,
        swap: bool = False,
        fail: bool = False,
    ) -> Record:
        job: Record = {
            "level": level,
            "kind": kind,
            "expectedSide": "home",
            "startsAt": 0,
            "endsAt": 1,
            "upgrade": False,
            "maxClips": 1,
            "openaiMicros": PAIR_LIMIT,
        }
        if early:
            job["archiveFirst"] = True
        master: Record = {
            "version": 1,
            "seconds": 1,
            "parts": [{"start": 0, "seconds": 0.5}, {"start": 0.5, "seconds": 0.5}],
        }
        snapshots: list[Record] = []
        server = Server.__new__(Server)
        server.lock = Condition()
        server.asks = Asks(server.lock)
        server.staging = set()
        server.worker = None
        server.film = None
        row = transit(123_456)

        def build(
            inputs: list[Record],
            job: Record,
            clips: list[Record],
            dest: Path,
            *,
            sources: list[int],
            deadline: float | None = None,
        ) -> Record:
            sources.extend([0, 1 if swap else 0])
            return deepcopy(master)

        def scan(
            inputs: list[Record],
            work: Path,
            options: Record,
            *,
            observe: Observer | None = None,
            ended: object = None,
            **_: object,
        ) -> Record:
            snapshots.append(status(server))
            if observe:
                for frame in observations(row):
                    observe(*frame)
            return {
                "clips": [],
                "coverage": {
                    "complete": False,
                    "mode": "clips",
                    "seconds": 1,
                    "sampledFrames": 5,
                    "intervals": [{"start": 0, "end": 1}],
                },
                "icePlanes": [0] if surveyed else [1, False],
                "transits": [row],
            }

        def staged(*args: object) -> None:
            # The projection has been computed, but the result isn't committed yet.
            snapshots.append(status(server))
            if fail:
                raise JobError("late_failure")

        transport = Mock(side_effect=AssertionError("unexpected review"))
        with (
            TemporaryDirectory() as directory,
            patch("socket.socket", side_effect=AssertionError("offline")),
            patch("processor.job.validate", side_effect=settings),
            patch("processor.job.acquire", return_value=[{"angle": "rink", "path": "0"}] * 2),
            patch("processor.job.cameras", return_value=(set(), set()) if flat else ({0, 1}, {0, 1})),
            patch("processor.replay_delivery.build_replay", side_effect=build),
            patch("vision.process", side_effect=scan),
            patch("reviewer.review", asking(review, transport)),
            patch("processor.job.annotate", side_effect=staged),
        ):
            server.root = Path(directory)
            (server.root / "raw").mkdir()
            server.bodies = BodiesJob(server)
            server.saving = SaveJob(server)
            server.counting = CountJob(server)
            self.assertEqual(server.start(job), 202)
            assert server.worker is not None
            server.worker.join()
            final = status(server)
            transport.assert_not_called()
            running: Record = {"state": "running"}
            if early:
                running.update(master=master, downloads=0)
            # The recording is kept beside the search, and is there before the result.
            searching, finishing = snapshots
            self.assertIn(searching, ({"state": "running"}, running), final)
            self.assertEqual(finishing, running, final)
            self.assertEqual(final["state"], "failed" if fail else "complete", final)
            self.assertNotIn("anthropicMicros", final)
            self.assertEqual(final["openaiMicros"], 0)
            if fail:
                self.assertNotIn("verificationMicros", final)
            else:
                self.assertEqual(final["verificationMicros"], 0)
            self.assertEqual("lens" in final["replay"], not flat)
            self.assertNotIn("puckPaths", final["replay"])
            if "puckPaths" in final:
                measured = set()
                for i, part in enumerate(final["replay"]["parts"]):
                    ticks = json.loads((server.root / f"out/replay/{i}.json").read_bytes())
                    for j, tick in enumerate(ticks):
                        if tick[4] is not None:
                            at = tick[5] if len(tick) == 6 else j * 200_000
                            measured.add(round(part["start"] * US) + at)
                self.assertTrue({p[0] for path in final["puckPaths"] for p in path} <= measured)
            for field in ("transits", "icePlanes", "points", "source", "score"):
                self.assertNotIn(f'"{field}"', json.dumps(final))
            return final

    def test_complete_own_status_only_without_any_review_or_coaching_read(self) -> None:
        for kind, early in (("game", True), ("playoff", False), ("scrimmage", True)):
            with self.subTest(kind=kind):
                result = self.process(kind=kind, early=early)
                self.assertEqual((result["reviewed"], result["clips"]), (0, []))
                self.assertIs(result["coverage"]["complete"], False)
                self.assertNotIn("highlights", result)
                (path,) = result["puckPaths"]
                self.assertEqual(
                    [p[0] for p in path], [123_456 + i * 200_000 for i in range(5)]
                )
                self.assertEqual(path[0][1:], [1300, 857, -353, 110])

    def test_late_failure_preserves_only_the_authorized_replay(self) -> None:
        result = self.process(early=True, fail=True)
        self.assertEqual(result["error"], "late_failure")
        self.assertIn("lens", result["replay"])
        self.assertNotIn("puckPaths", result)

    def test_practice_scouts_flat_unsurveyed_and_switched_replays_omit_paths(self) -> None:
        for level, kind in (("own", "practice"), ("medium", "game"), ("deep", "playoff")):
            with self.subTest(level=level, kind=kind):
                self.assertNotIn("puckPaths", self.process(kind=kind, level=level))
        self.assertNotIn("puckPaths", self.process(early=True, flat=True))
        self.assertNotIn("puckPaths", self.process(early=True, surveyed=False))
        self.assertNotIn("puckPaths", self.process(swap=True))
