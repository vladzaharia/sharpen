"""A job's film, its rink and the record served beside the replay. Drawn films, no I/O."""

from __future__ import annotations

import gzip
import io
import json
import shutil
import subprocess
import tempfile
import unittest
from collections.abc import Callable
from contextlib import redirect_stderr, suppress
from dataclasses import replace
from math import radians
from pathlib import Path
from threading import Event
from threading import enumerate as enumerate_threads
from time import monotonic
from types import SimpleNamespace
from typing import Any
from unittest.mock import DEFAULT, Mock, patch

import numpy as np
from processor import evidence, game_record, replay_delivery, weights
from processor import job as job_module
from processor.located import _places
from processor.replay_delivery import OwnArchive
from reviewer.contract import Record, ReviewError
from rink_drawn import draw as draw_sheet
from test_board import _stored
from test_panorama import _movie
from test_processor import FEED, Local, Offline, request
from test_record_make import _draw, _skater, _times
from test_record_puck import judge
from test_rinkmap import _camera, _clicks
from test_rinkmap import _draw as _ice
from test_screen_clock import screened
from vision import Cutting
from vision.joins import End
from vision.media import VisionError, probe
from vision.record import build as record_build
from vision.record import form as record_form
from vision.record import make as record_make
from vision.record.build import _rink as _sheet_form
from vision.record.form import check_head, check_parts, unpack
from vision.record.make import solve
from vision.record.sightings import Finder, Sightings
from vision.rinkmap import METRIC, Rink, Sheet, read, survey
from vision.rinks import find
from vision.shape import CANVAS, Shape

PANO = {**FEED, "panorama": True}
SIZE = (2256, 864)
OWN = {"level": "own", "kind": "game", "startsAt": 0, "endsAt": 1800}


def _rink(size: tuple[int, int] = CANVAS) -> Rink:
    return survey("drawn", _clicks(_camera(size)), size)


class RinkOfTests(Offline):
    def test_a_drawn_film_is_told_by_its_rink(self) -> None:
        known = [_rink()]
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "ice.mp4"
            subprocess.run(
                [
                    "ffmpeg", "-nostdin", "-v", "error", "-f", "rawvideo", "-pix_fmt", "bgr24",
                    "-video_size", "3840x1920", "-framerate", "5", "-i", "pipe:0",
                    "-pix_fmt", "yuv420p", "-c:v", "libx264", "-preset", "ultrafast",
                    "-threads:v", "2", str(path),
                ],
                input=_ice(_camera(CANVAS), CANVAS).tobytes() * 10,
                check=True,
                timeout=120,
            )  # fmt: skip
            source = probe(0, {**PANO, "path": str(path)}, panorama=True)
            with patch("processor.game_record.maps", return_value=known):
                rink = game_record.rink_of(source, monotonic() + 60)
                assert rink is not None
                self.assertEqual(rink.sheet_id, "drawn")

                run = game_record._run
                asked: list[int] = []

                def broken(command: list[str], index: int, code: str, timeout: int) -> bytes:
                    asked.append(timeout)
                    if len(asked) == 2:
                        raise VisionError("invalid_video", index)
                    return run(command, index, code, timeout)

                with patch("processor.game_record._run", broken):
                    self.assertIsNotNone(game_record.rink_of(source, monotonic() + 60))
                self.assertEqual(len(asked), 12)
                self.assertLessEqual(max(asked), 15)
                # No time left: not one picture is read.
                asked.clear()
                with patch("processor.game_record._run", broken):
                    self.assertIsNone(game_record.rink_of(source, monotonic()))
                self.assertEqual(asked, [])
            with patch("processor.game_record.find", side_effect=RuntimeError):
                self.assertIsNone(game_record.rink_of(source, monotonic() + 60))
                # The fixed ice plane still brings the map of its camera.
                at_plane = game_record.rink_of(source, monotonic() + 60, plane=True)
                assert at_plane is not None
                self.assertEqual(at_plane.sheet_id, "r1")
            with (
                patch("processor.game_record.find", return_value=None),
                patch("processor.game_record.discover", return_value=(known[0], None)) as new,
            ):
                rink = game_record.rink_of(source, monotonic() + 60)
                assert rink is not None
                self.assertRegex(rink.sheet_id, r"^found-[0-9a-f]{12}$")
                self.assertEqual(rink.camera, known[0].camera)
                # Another part of the film, a hair off: the same sheet keeps its first map.
                new.return_value = (_turned(known[0], 0.0001), None)
                self.assertIs(game_record.rink_of(source, monotonic() + 60, made=[rink]), rink)
                new.return_value = (_turned(known[0], 0.05), None)
                self.assertIsNot(game_record.rink_of(source, monotonic() + 60, made=[rink]), rink)
                # A map known by its file is as good, and no second name is given.
                new.return_value = (_turned(known[0], 0.0001), None)
                self.assertIs(game_record.rink_of(source, monotonic() + 60, made=known), known[0])
            with (
                patch("processor.game_record.find", side_effect=[None, rink]) as told,
                patch("processor.game_record.discover") as new,
            ):
                self.assertIs(game_record.rink_of(source, monotonic() + 60, made=[rink]), rink)
                self.assertEqual(told.call_args.args[1], [rink])
                new.assert_not_called()
            # One sheet seen twice, by two cameras a hair apart, is still told by its paint.
            twice = [_turned(known[0], by, sheet_id="found-1") for by in (0, 0.0001)]
            with (
                patch("processor.game_record.maps", return_value=[]),
                patch("processor.game_record.discover") as new,
            ):
                rink = game_record.rink_of(source, monotonic() + 60, made=twice)
                assert rink is not None
                self.assertEqual(rink.sheet_id, "found-1")
                new.assert_not_called()
            with (
                patch("processor.game_record.find", return_value=None),
                patch("processor.game_record.discover") as new,
            ):

                def slow(image: Any, name: str, check: Callable[[], None]) -> None:
                    check()

                new.side_effect = slow
                stop = monotonic() - 1
                self.assertIsNone(game_record.rink_of(source, monotonic() + 60, stop=stop))
                # A known sheet is looked for further away no longer than that either.
                with (
                    patch("processor.game_record.find", find),
                    patch("vision.rinks.seen", return_value=None),
                    patch("vision.rinkmap._look") as look,
                ):
                    self.assertIsNone(game_record.rink_of(source, monotonic() + 60, stop=stop))
                    look.assert_not_called()
                for nothing in (
                    {"return_value": (None, "too few marks")},
                    {"side_effect": TimeoutError},
                ):
                    new.configure_mock(**nothing)
                    self.assertIsNone(game_record.rink_of(source, monotonic() + 60))


class LookAgainTests(Offline):
    """A film whose first look names no known rink is looked at twice more, each look alone."""

    length = 3_600_000

    @classmethod
    def setUpClass(cls) -> None:
        super().setUpClass()
        camera = _camera(CANVAS)
        cls.known = _rink()
        cls.clear = _ice(camera, CANVAS)
        v, u = np.mgrid[0 : CANVAS[1], 0 : CANVAS[0]].astype(float)
        x, y = camera.feet(u, v)
        # Enough paint without its goal lines, and with one dot fewer a mark short.
        cls.enough = cls.clear.copy()
        cls.enough[(np.abs(np.abs(x) - 89) < 1) & (np.abs(y) < 31)] = 215
        cls.short = cls.enough.copy()
        cls.short[np.hypot(x - 69, y - 22) < 2] = 215
        turned = replace(camera, yaw=camera.yaw + 0.15, pitch=camera.pitch - 0.05)
        cls.other = survey("other", _clicks(turned), CANVAS)
        cls.elsewhere = _ice(turned, CANVAS)
        cls.bare = np.full_like(cls.clear, 215)

    def look(
        self, *shown: Any, left: float = 60, slow: float = 0, **given: Any
    ) -> tuple[Rink | None, Mock]:
        """What a film is told by whose three looks show these pictures. A picture takes slow s."""
        first = game_record.moments(self.length, 12)
        finer = game_record.moments(self.length, 36)
        looks = [first, finer[::3], finer[2::3]]
        self.asked: list[int] = []
        self.clock = 0.0

        def read(command: list[str], *_: object) -> bytes:
            ms = round(float(command[command.index("-ss") + 1]) * 1000)
            self.asked.append(ms)
            self.clock += slow
            return shown[next(i for i, at in enumerate(looks) if ms in at)].tobytes()

        film = SimpleNamespace(
            panorama=Shape(CANVAS), duration_ms=self.length, local=(), path="film", index=0
        )
        self.said = io.StringIO()
        with (
            patch("processor.game_record._run", read),
            patch("processor.game_record.monotonic", lambda: self.clock),
            patch("processor.game_record.maps", return_value=[self.known, self.other]),
            patch("processor.game_record.discover", return_value=(None, "too few")) as new,
            redirect_stderr(self.said),
        ):
            rink = game_record.rink_of(film, left, **given)
        self.assertEqual(self.asked, [ms for at in looks for ms in at][: len(self.asked)])
        return rink, new

    def test_a_first_look_a_mark_short_is_made_good_by_another(self) -> None:
        alone, _ = self.look(self.enough, self.bare, self.bare)
        assert alone is not None
        self.assertEqual(len(self.asked), 12)
        for later in ((self.enough, self.short), (self.short, self.enough)):
            rink, new = self.look(self.short, *later)
            self.assertEqual(rink, alone)
            self.assertEqual(len(self.asked), 36)
            self.assertEqual(self.said.getvalue(), "")
            new.assert_not_called()
        # Marks are never added up: three looks that are each a mark short name nothing.
        rink, new = self.look(self.short, self.short, self.short)
        self.assertIsNone(rink)
        new.assert_called_once()

    def test_two_looks_that_name_two_rinks_name_none(self) -> None:
        for later in ((self.clear, self.elsewhere), (self.elsewhere, self.clear)):
            rink, new = self.look(self.short, *later)
            self.assertIsNone(rink)
            self.assertEqual(self.said.getvalue(), "record_no_rink paint\n")
            new.assert_not_called()

    def test_a_kept_map_is_told_by_a_later_look_too(self) -> None:
        kept = replace(self.known, sheet_id="found-1")
        with patch.object(type(self), "known", self.other):
            rink, new = self.look(self.short, self.enough, self.enough, kept=[kept])
        assert rink is not None
        self.assertEqual(rink.sheet_id, "found-1")
        new.assert_not_called()

    def test_an_unknown_rink_is_refused_once_and_in_time(self) -> None:
        rink, new = self.look(self.bare, self.bare, self.bare)
        self.assertIsNone(rink)
        self.assertEqual(len(self.asked), 36)
        self.assertEqual(self.said.getvalue(), "record_no_rink paint\n")
        new.assert_called_once()
        # The later looks end with half the time that is left, and a new sheet has the rest. One
        # look that names a rink does not count when there was no time for the other.
        for second in (self.bare, self.enough):
            rink, new = self.look(self.short, second, self.enough, left=100, slow=1, stop=50)
            self.assertIsNone(rink)
            self.assertEqual(self.clock, 12 + (50 - 12) / 2)
            self.assertEqual(self.said.getvalue(), "record_no_rink paint\n")
            new.assert_called_once()


class OtherPictureTests(Offline):
    """A film that is not 2:1: mapped in its own proportions, told on the canvas."""

    def _off(self, native: tuple[int, int]) -> float:
        """How far the places of this film's drawn sheet are from the truth, in feet."""
        drawn = draw_sheet(1101)
        own = CANVAS[0], 2 * round(native[1] * CANVAS[0] / native[0] / 2)
        x, y = (a.ravel() for a in np.meshgrid(np.arange(-80.0, 81, 20), np.arange(-20.0, 41, 10)))
        u, v = drawn.pixels(x, y)
        # A lower picture is the same camera's, cut to the rows around the ice.
        top = max(0, min(CANVAS[1] - own[1], round((v.min() + v.max() - own[1]) / 2)))
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "ice.mp4"
            subprocess.run(
                [
                    "ffmpeg", "-nostdin", "-v", "error", "-f", "rawvideo", "-pix_fmt", "bgr24",
                    "-video_size", f"{own[0]}x{own[1]}", "-framerate", "5", "-i", "pipe:0",
                    "-vf", f"scale={native[0]}:{native[1]}", "-pix_fmt", "yuv420p",
                    "-c:v", "libx264", "-preset", "ultrafast", "-threads:v", "2", str(path),
                ],
                input=drawn.image[top : top + own[1]].tobytes() * 10,
                check=True,
                timeout=120,
            )  # fmt: skip
            source = probe(0, {**PANO, "path": str(path)}, panorama=True, ordered=True)
            rink = game_record.rink_of(source, monotonic() + 90)
        assert rink is not None
        self.assertEqual(rink.picture, CANVAS)
        self.assertEqual(rink.camera.tall, CANVAS[1] / own[1])
        self.assertEqual(rink, read(rink.write()))
        seen = (v >= top) & (v < top + own[1])
        self.assertGreater(int(seen.sum()), len(seen) // 2)
        a, b = rink.place(u[seen], (v[seen] - top) * CANVAS[1] / own[1])
        # The drawing names its ends, and a found map may name them the other way round.
        return min(
            float(np.max(np.hypot(a - x[seen], b - y[seen]))),
            float(np.max(np.hypot(a + x[seen], b - y[seen]))),
        )

    def test_its_places_are_as_near_as_a_2_to_1_films(self) -> None:
        usual = self._off((3840, 1920))
        for native in ((4096, 1024), (3840, 1536)):
            with self.subTest(native=native):
                off = self._off(native)
                self.assertLess(off, max(usual, 0.3) + 0.2)

    def test_a_shapes_span_is_the_films_own_maps_to_refuse(self) -> None:
        # A lens only with a map of the film's own within 2 degrees of the span.
        for across, kept in ((179.7, {0}), (182.1, set()), (177.9, set()), (None, set())):
            pano, archive = {0}, SimpleNamespace(view=(180, 45), rinks={})
            camera = SimpleNamespace(pixel=radians(across or 0) / 3840)
            found = {} if across is None else {0: SimpleNamespace(camera=camera)}
            with (
                patch.object(game_record, "usual", return_value=False),
                patch.object(game_record, "find_rinks", return_value=found),
                redirect_stderr(io.StringIO()) as said,
            ):
                job_module._confirm_lens({}, [{"path": "x"}], archive, pano, None)
            self.assertEqual(pano, kept, across)
            self.assertEqual(said.getvalue(), "" if kept else "replay_no_lens span\n", across)

    def test_a_known_map_holds_for_its_own_shape_and_is_told_on_the_canvas(self) -> None:
        low = replace(_rink((3840, 1536)), sheet_id="low")
        source = SimpleNamespace(
            panorama=Shape((3840, 1536)), duration_ms=60_000, local=[], path="x", index=0
        )
        offered: list[str] = []

        def told(_: object, among: list[Rink], _check: object) -> Rink:
            offered.extend(m.sheet_id for m in among)
            return low

        with (
            patch("processor.game_record._run", return_value=bytes(3840 * 1536 * 3)),
            patch("processor.game_record.clear_picture", side_effect=lambda f: f[0]),
            patch("processor.game_record.maps", return_value=[_rink(), low]),
            patch("processor.game_record.find", side_effect=told),
        ):
            rink = game_record.rink_of(source, monotonic() + 60)
        self.assertEqual(rink, low.onto(CANVAS[1]))
        self.assertEqual(offered, ["low"])

    def test_a_film_of_no_listed_shape_is_left_out_with_a_word(self) -> None:
        with (
            patch.object(replay_delivery, "probe", return_value=SimpleNamespace(panorama=None)),
            redirect_stderr(io.StringIO()) as said,
        ):
            got = replay_delivery.cameras({"feeds": [PANO]}, [{"angle": "rink", "path": "x"}])
        self.assertEqual(got, (set(), set()))
        self.assertEqual(said.getvalue(), "record_no_rink flat\n")

    def test_our_own_rink_stands_in_for_a_2_to_1_film_only(self) -> None:
        job = {"feeds": []}
        for native, usual in (((3840, 1920), True), ((4096, 1024), False)):
            source = SimpleNamespace(panorama=Shape(native))
            with patch("processor.game_record.probe", return_value=source):
                self.assertIs(game_record.usual(job, [{}], 0), usual)


class JobRecordTests(Offline):
    pano: bytes
    narrow: bytes  # A shape the replay has no lens for.

    @classmethod
    def setUpClass(cls) -> None:
        super().setUpClass()
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "skater.mp4"
            _movie(path, size="640:320", count=40)
            cls.pano = path.read_bytes()
            path = Path(directory) / "narrow.mp4"
            _movie(path, size="564:216", count=40)
            cls.narrow = path.read_bytes()

    def setUp(self) -> None:
        super().setUp()
        self.find = self.enterContext(patch("processor.game_record.find", return_value=_rink()))
        # A film no map knows is a new sheet, and what it shows here is none.
        self.enterContext(
            patch("processor.game_record.discover", return_value=(None, "too few marks"))
        )

    def reviewed(self, api: Local, **fields: Any) -> Record:
        self.assertEqual(api.call("PUT", "/input/0", self.pano)[0], 204)
        self.assertEqual(api.run(request(feeds=[PANO], **fields)), 202)
        return api.finish()

    def served(self, api: Local, head: Record) -> None:
        for name, part in head["parts"].items():
            for n in range(part["files"]):
                code, data = api.call("GET", f"/record/{name}/{n}")
                self.assertEqual(code, 200)
                unpack(name, data, head)
            self.assertEqual(api.call("GET", f"/record/{name}/{part['files']}"), (404, b""))

    def test_a_drawn_film_ends_with_a_record_and_only_its_files_are_served(self) -> None:
        with self.service() as api:
            result = self.reviewed(api)
            self.assertEqual(result["state"], "complete", result)
            head = check_head(result["record"])
            # The drawn sweater has no number, so no row says one.
            self.assertEqual(result["numbers"], [])
            self.assertLessEqual({"places", "movement", "paths", "clock"}, head["parts"].keys())
            self.served(api, head)
            self.assertIsNotNone(_places(api.server.root / "out" / "replay" / "record"))
            for path in (
                "/record/head/0",
                "/record/places/00",
                "/record/places/../head.json",
                "/record/..%2F..%2Fstatus/0",
                "/record/places/0.gz",
                "/record/puck/0",
            ):
                with self.subTest(path=path):
                    self.assertEqual(api.call("GET", path), (404, b""))
            self.assertEqual(api.call("GET", "/record/places/0", auth="Bearer no")[0], 401)

    def test_the_boards_pictures_go_with_the_record_also_where_there_is_none(self) -> None:
        archive = OwnArchive(Path("nowhere"))
        for fails in (False, True):
            archive.boards = Mock()
            whole = patch("processor.job.whole_film", side_effect=[ValueError if fails else False])
            with whole, suppress(ValueError):
                job_module._record({}, archive, {}, [], [], set(), None)
            archive.boards.close.assert_called_once_with()

    def test_the_record_says_what_the_scoreboard_showed(self) -> None:
        def said(film: list[int], missing: str = "") -> tuple[Record, list[Any]]:
            data = _stored("segment", film)

            def ready(_: Path, name: str) -> weights.Model | None:
                board = weights.is_board(name) and name != missing
                return weights.Model(data, "") if board else None

            with self.service() as api, patch("processor.weights.ready", ready):
                result = self.reviewed(api)
                self.assertEqual(result["state"], "complete", result)
                head = check_head(result["record"])
                self.served(api, head)
                if "scoreboard" not in head["parts"]:
                    return head, []
                _, packed = api.call("GET", "/record/scoreboard/0")
            return head["parts"]["scoreboard"]["of"], [unpack("scoreboard", packed, head)["why"]]

        # The drawn film shows none of the wall that this rink's board hangs on.
        made, why = said([640, 320])
        self.assertEqual((why, len(made["board"])), (["not_found"], 64))
        made, why = said([1280, 640])
        self.assertEqual((why, "board" in made), (["no_board"], False))
        # With one rink's file missing nobody can say that this rink has none.
        head, _ = said([640, 320], "board-kent")
        self.assertNotIn("scoreboard", head["parts"])

    def test_a_film_without_a_lens_has_its_players_and_numbers(self) -> None:
        self.pano = self.narrow
        search, direct = job_module.vision.process, OwnArchive.direct
        directed: list[tuple] = []

        def numbered(inputs: object, work: Path, options: object, **hooks: Any) -> Any:
            hooks["ended"](0, [End(7, 1.0, "lost", (), (), ((1.0, 12, 0.9),))])
            return search(inputs, work, options, **hooks)

        def seen(archive: OwnArchive, pano: set[int], observations: list) -> None:
            directed.append((set(pano), list(observations), dict(archive.heard)))
            direct(archive, pano, observations)

        with (
            patch.object(job_module.vision, "process", numbered),
            patch.object(OwnArchive, "direct", seen),
            self.service() as api,
        ):
            result = self.reviewed(api)
        self.assertEqual(result["state"], "complete", result)
        self.assertNotIn("lens", result["replay"])
        ((pano, observations, heard),) = directed
        self.assertEqual(pano, set())
        self.assertTrue(observations)
        self.assertEqual(heard, {(0, 7): {1.0: (12, 0.9)}})

    def test_a_film_without_a_lens_keeps_the_same_time_back(self) -> None:
        self.pano = self.narrow
        self.test_the_screening_keeps_the_time_of_the_record_back()

    def test_a_map_the_program_made_names_the_record(self) -> None:
        found = replace(_rink(), sheet_id="found-0123456789ab")
        self.find.return_value = found
        with self.service() as api:
            status = self.reviewed(api)
        self.assertEqual(status["record"]["rink"]["id"], found.sheet_id)
        # Somebody sent this film: whose sheet it shows, nobody can be sure of.
        self.assertNotIn("rink", status)

    def test_without_a_map_there_are_only_numbers(self) -> None:
        self.find.return_value = None
        with self.service() as api:
            result = self.reviewed(api)
            self.assertEqual(result["state"], "complete", result)
            self.assertEqual(result["numbers"], [])
            self.assertNotIn("record", result)
            self.assertEqual(api.call("GET", "/record/places/0"), (404, b""))

    def test_a_fault_in_the_maker_leaves_the_review_whole(self) -> None:
        sheets = [{"skaters": [4], "goalies": [30]}, {"skaters": [5], "goalies": [31]}]
        fault = patch("processor.game_record.build", side_effect=RuntimeError)
        with fault as build, self.service() as api:
            result = self.reviewed(api, sheets=sheets)
            self.assertEqual(build.call_args.kwargs["sheets"], sheets)
            self.assertEqual(result["state"], "complete", result)
            self.assertIn("replay", result)
            self.assertFalse({"record", "numbers"} & result.keys())
            self.assertFalse((api.server.root / "out" / "replay" / "record").exists())

    def test_a_review_that_fails_keeps_the_record(self) -> None:
        self.review.side_effect = RuntimeError("mock")
        with self.service() as api:
            result = self.reviewed(api, archiveFirst=True)
            self.assertEqual(result["state"], "failed", result)
            self.served(api, check_head(result["record"]))
            self.assertIn("replay", result)
            self.assertEqual(api.call("GET", "/replay/0.mp4")[0], 200)

    def clock(self, still: bool = False) -> list[float]:
        """Seconds the job and the record see as passed, beyond the real ones or, if those
        stand still, alone."""
        passed, start = [0.0], monotonic()
        for name in ("processor.job.monotonic", "processor.game_record.monotonic"):
            self.enterContext(patch(name, lambda: (start if still else monotonic()) + passed[0]))
        return passed

    def test_a_review_that_runs_to_its_limit_has_a_record(self) -> None:
        passed = self.clock()
        done, record = Event(), job_module._record

        def made(*args: Any) -> None:
            record(*args)
            done.set()

        def to_the_limit(*_: object, **__: object) -> object:
            self.assertTrue(done.wait(120))
            passed[0] += 10_000
            return DEFAULT

        self.review.side_effect = to_the_limit
        with patch("processor.job._record", made), self.service() as api:
            result = self.reviewed(api, archiveFirst=True, windowSeconds=1000)
            self.assertEqual(result["state"], "complete", result)
            self.served(api, check_head(result["record"]))

    def slow(self, passed: list[float]) -> Any:
        """A maker that takes a second at a time until it is stopped."""

        def build(*_: object, check: Callable[[float], None], **__: object) -> None:
            for _ in range(1000):
                passed[0] += 1
                check(0)

        return patch("processor.game_record.build", build)

    def test_a_record_that_uses_up_its_time_leaves_a_normal_review(self) -> None:
        passed, real = self.clock(), game_record.build

        def late(*args: Any, **kwargs: Any) -> Any:
            passed[0] += 196
            return real(*args, **kwargs)

        with patch("processor.game_record.build", late), self.service() as api:
            result = self.reviewed(api, archiveFirst=True)
            self.assertEqual(result["state"], "complete", result)
            self.assertNotIn("record", result)
            self.assertIn("replay", result)
            self.review.assert_called_once()

    def test_the_plays_are_read_and_drawn_beside_the_record(self) -> None:
        """Neither waits for the other: each step here is held until the next has begun."""
        reading, drawn, real = Event(), Event(), game_record.build
        draw = job_module.stills.draw

        def build(*args: Any, **kwargs: Any) -> Any:
            self.assertTrue(drawn.wait(60))
            return real(*args, **kwargs)

        def begin(*_: object, **__: object) -> object:
            reading.set()
            return DEFAULT

        def one(*args: Any) -> Any:
            self.assertTrue(reading.is_set())
            made = draw(*args)
            drawn.set()
            return made

        self.review.side_effect = begin
        with (
            patch("processor.job._BESIDE_RECORD", 1),
            patch("processor.game_record.build", build),
            patch("processor.stills.draw", one),
            self.service() as api,
        ):
            result = self.reviewed(api, archiveFirst=True, windowSeconds=1000)
            self.assertEqual(result["state"], "complete", result)
            self.served(api, check_head(result["record"]))
        self.assertTrue(result["clips"])

    def test_with_few_processors_the_stills_wait_for_the_record(self) -> None:
        done, seen, real = Event(), [], job_module._record

        def record(*args: Any) -> None:
            real(*args)
            done.set()

        def one(*_: Any) -> list[Any]:
            seen.append(done.is_set())
            return []

        with (
            patch("processor.job._BESIDE_RECORD", 0),
            patch("processor.job._record", record),
            patch("processor.stills.draw", one),
            self.service() as api,
        ):
            self.reviewed(api, archiveFirst=True)
        self.assertEqual(set(seen), {True})

    def test_a_record_step_that_fails_leaves_the_paid_review(self) -> None:
        def fail(_: object, archive: Any, *__: object) -> None:
            (archive.dest / "record").mkdir()
            archive.record = {"record": {}}
            raise RuntimeError

        log = io.StringIO()
        with patch("processor.job._record", fail), self.service() as api:
            with redirect_stderr(log):
                result = self.reviewed(api, archiveFirst=True)
            self.assertEqual(result["state"], "complete", result)
            self.assertGreater(result["openaiMicros"], 0)
            self.assertTrue(result["clips"])
            self.assertIn("replay", result)
            self.assertNotIn("record", result)
            self.assertFalse((api.server.root / "out" / "replay" / "record").exists())
        self.assertEqual(log.getvalue().split().count("record_failed"), 1)
        self.assertFalse([t.name for t in enumerate_threads() if "ThreadPool" in t.name])

    def test_a_cut_that_fails_beside_the_reading_leaves_what_was_paid(self) -> None:
        reading = Event()

        def render(*_: object, **__: object) -> bool:
            self.assertTrue(reading.wait(60))
            raise VisionError("time_limit")

        def paid(clips: list[Record], _: object, options: Record, **__: object) -> None:
            reading.set()
            try:
                options["cut"](clips[0])
            except ReviewError as failure:
                failure.openaiMicros = 1900
                raise

        self.review.side_effect = paid
        with patch("vision.render", render), self.service() as api:
            result = self.reviewed(api, archiveFirst=True)
            self.assertEqual((result["state"], result["error"]), ("failed", "time_limit"))
            self.assertEqual((result["openaiMicros"], result["uncertain"]), (1900, False))
            self.assertNotIn("record", result)
            self.assertEqual({p.name for p in (api.server.root / "out").iterdir()}, {"replay"})

    def test_a_failed_cut_is_named_before_its_missing_files(self) -> None:
        """The files are gone before the cut has told of its failure."""
        gone, read, rmtree = Event(), Event(), shutil.rmtree

        def remove(path: Any, *args: Any, **kwargs: Any) -> None:
            rmtree(path, *args, **kwargs)
            if Path(path).name.startswith("vision-"):
                gone.set()
                self.assertTrue(read.wait(60))

        def paid(*_: object, **__: object) -> None:
            self.assertTrue(gone.wait(60))
            raise ReviewError("invalid_clip")

        stop = Cutting.stop

        def stopped(cutting: Cutting) -> None:
            if not read.is_set():
                self.assertIsNone(cutting.failure)
            stop(cutting)
            read.set()

        self.review.side_effect = paid
        with (
            patch("vision.render", side_effect=VisionError("time_limit")),
            patch("vision.shutil.rmtree", remove),
            patch.object(Cutting, "stop", stopped),
            self.service() as api,
        ):
            result = self.reviewed(api, archiveFirst=True)
        self.assertEqual((result["state"], result["error"]), ("failed", "time_limit"))

    def test_near_the_limit_the_record_takes_nothing_from_the_review(self) -> None:
        # A record that may take 480 s ends 150 s for delivery and 10 s before the window.
        self.enterContext(patch("processor.game_record.seconds", return_value=480))
        for window, most in ((400, 241), (350, 191)):
            with self.subTest(window=window):
                passed, start = self.clock(still=True), monotonic()
                with self.slow(passed), self.service() as api:
                    result = self.reviewed(api, archiveFirst=True, windowSeconds=window)
                self.assertEqual(result["state"], "complete", result)
                self.assertNotIn("record", result)
                self.assertGreaterEqual(passed[0], most - 2)
                self.assertLessEqual(passed[0], most)
                until = self.review.call_args.args[2]["reviewUntil"]
                self.assertAlmostEqual(until - start, window - 150, delta=5)

    def test_a_window_with_little_room_ends_the_search_for_the_review(self) -> None:
        # 150 s for delivery leaves 250: the search and clips end 195 s before that.
        self.clock()
        real = job_module.vision.process
        with (
            patch("processor.job.vision.process", wraps=real) as search,
            self.service() as api,
        ):
            self.reviewed(api, archiveFirst=True, windowSeconds=400)
        self.assertLessEqual(search.call_args.kwargs["export_in"], 400 - 150 - 195)

    def test_the_screening_keeps_the_time_of_the_record_back(self) -> None:
        game = request()
        seconds = game["endsAt"] - game["startsAt"]
        order = {k: screened("own", 1, seconds)[k] for k in ("screenWindows", "openaiMicros")}
        order |= {"maxClips": 1, "windowSeconds": 10_000}
        now = monotonic()  # The replay beside it keeps the real clock.
        left: list[float] = []

        def look(*given: Any, **_: Any) -> None:
            left.append(given[4]())
            raise RuntimeError

        for kept in (120, 480):
            with (
                patch("processor.job.monotonic", return_value=now),
                patch("processor.job.Screening", look),
                patch("processor.game_record.seconds", return_value=kept),
                self.service() as api,
            ):
                self.reviewed(api, archiveFirst=True, **order)
        self.assertEqual(
            # Beside one pair of 195 s, only the longer record needs more than a clip's time.
            [round(until - now) for until in left],
            [10_000 - 150 - 9, 10_000 - 150 - (480 - 195)],
        )

    def test_a_replay_without_a_lens_gets_none(self) -> None:
        index = {"version": 1, "seconds": 1, "parts": []}
        with patch("processor.game_record.record") as made:
            job_module._record(OWN, OwnArchive(Path("unused")), index, [], [], {0}, None)
            made.assert_not_called()
            made.return_value = {}
            lens = {**index, "lens": {}}
            job_module._record(OWN, OwnArchive(Path("unused")), lens, [], [], {0}, None)
            made.assert_called_once()

    def test_the_record_gets_only_time_delivery_does_not_need(self) -> None:
        index = {"version": 1, "seconds": 1, "parts": [], "lens": {}}
        archive = OwnArchive(Path("unused"))
        with patch("processor.game_record.record", return_value={}) as made:
            for deadline in (None, monotonic() + 10_000):
                job_module._record(OWN, archive, index, [], [], {0}, deadline)
                until = made.call_args.args[-1]
                self.assertAlmostEqual(until - monotonic(), game_record.SECONDS, delta=5)
            with patch.object(archive, "pucks", object()), patch.object(job_module, "_sightings"):
                job_module._record(OWN, archive, index, [], [], {0}, None)
            until = made.call_args.args[-1] - monotonic()
            self.assertAlmostEqual(until, game_record.SECONDS + record_build.PUCK_SECONDS, delta=5)
            job_module._record(OWN, archive, index, [], [], {0}, monotonic() + 160)
            self.assertAlmostEqual(made.call_args.args[-1] - monotonic(), 10, delta=5)
            made.reset_mock()
            job_module._record(OWN, archive, index, [], [], {0}, monotonic() + 100)
            made.assert_not_called()

    def test_a_record_beside_the_review_gets_at_least_the_time_of_a_pair(self) -> None:
        index = {"version": 1, "seconds": 1, "parts": [], "lens": {}}
        job = {**OWN, "endsAt": 45 * 60, "windowSeconds": 45 * 60}
        with patch("processor.game_record.record", return_value={}) as made:
            for more, seconds in (({}, 135), ({"archiveFirst": True}, 195)):
                archive = OwnArchive(Path("unused"))
                job_module._record({**job, **more}, archive, index, [], [], {0}, None)
                self.assertAlmostEqual(made.call_args.args[-1] - monotonic(), seconds, delta=5)

    def test_a_longer_game_gets_more_time_unless_its_window_is_short(self) -> None:
        for minutes, window, seconds in (
            (1, None, 120),
            (30, None, 120),
            (75, None, 480),
            (75, 6 * 3600, 480),
            (75, 3000, 150),
            (75, 1000, 120),
            (75, 600, 120),
        ):
            with self.subTest(minutes=minutes, window=window):
                job = {**OWN, "endsAt": minutes * 60}
                if window is not None:
                    job["windowSeconds"] = window
                self.assertAlmostEqual(game_record.seconds(job), seconds)

    def test_a_long_game_keeps_the_same_time_before_the_review_and_for_the_record(self) -> None:
        index = {"version": 1, "seconds": 1, "parts": [], "lens": {}}
        job = {**OWN, "endsAt": 75 * 60}
        with patch("processor.game_record.record", return_value={}) as made:
            job_module._record(job, OwnArchive(Path("unused")), index, [], [], {0}, None)
            self.assertAlmostEqual(made.call_args.args[-1] - monotonic(), 480, delta=5)

    def test_the_hints_of_the_replay_reach_the_record(self) -> None:
        real = replay_delivery.direct_replay

        def direct(*args: Any, **kwargs: Any) -> dict[int, list[int]]:
            return {**real(*args, **kwargs), 7: [1, 2, 3, 4]}

        with (
            patch("processor.replay_delivery.direct_replay", direct),
            patch("processor.game_record.build", side_effect=RuntimeError) as build,
        ):
            for first in (False, True):
                with self.subTest(archive_first=first), self.service() as api:
                    self.reviewed(api, **({"archiveFirst": True} if first else {}))
                    self.assertEqual(build.call_args.args[4][7], [1, 2, 3, 4])

    def test_versions_that_cannot_be_read_leave_only_the_map(self) -> None:
        with (
            patch("processor.evidence.versions", side_effect=OSError),
            patch("processor.weights.ran", return_value={"part": "ran"}),
            patch("processor.game_record.build", side_effect=RuntimeError) as build,
        ):
            index = {"version": 1, "seconds": 1, "lens": {}, "parts": [{"start": 0, "seconds": 1}]}
            archive = OwnArchive(Path("unused"))
            with patch("processor.game_record.find_rinks", return_value={0: _rink()}):
                job_module._record(OWN, archive, index, [0], [], {0}, None)
            self.assertEqual(build.call_args.args[3], {"map": "drawn.1"})

    def test_a_job_that_fails_after_the_record_keeps_none_without_a_kept_recording(
        self,
    ) -> None:
        with patch("processor.stills.cut", side_effect=RuntimeError), self.service() as api:
            result = self.reviewed(api)
            self.assertEqual(result["state"], "failed", result)
            self.assertNotIn("record", result)
            self.assertEqual(api.call("GET", "/record/places/0"), (404, b""))

    def test_a_scouting_film_gets_none(self) -> None:
        with self.service() as api:
            result = self.reviewed(api, level="medium", jerseyColors=None)
            self.assertFalse({"record", "numbers"} & result.keys())
        self.find.assert_not_called()


def _turned(rink: Rink, by: float = 0.0, **fields: Any) -> Rink:
    camera = replace(rink.camera, yaw=rink.camera.yaw + by)
    return replace(rink, camera=camera, **fields)


class CameraTests(Offline):
    def setUp(self) -> None:
        super().setUp()
        self.probe = self.enterContext(
            patch("processor.game_record.probe", side_effect=lambda i, raw, **_: i)
        )

    def rinks(
        self, found: dict[int, Rink | None], planes: frozenset[int], **job: Any
    ) -> dict[int, Rink]:
        def of(
            source: int,
            until: float,
            plane: bool,
            made: tuple[Rink, ...],
            stop: float,
            kept: list[Rink],
        ) -> Rink | None:
            self.asked.append((source, plane, [r.sheet_id for r in (*kept, *made)]))
            self.stops.append((until - stop, stop - monotonic()))
            return found[source]

        self.stops: list[tuple[float, float]] = []

        self.asked: list[tuple[int, bool, list[str]]] = []
        with patch("processor.game_record.rink_of", of):
            return game_record.find_rinks(
                {"feeds": [], **job}, [{}] * 4, set(found), planes, monotonic() + 60
            )

    def test_each_camera_is_searched_in_its_own_source(self) -> None:
        one, two = _rink(), _turned(_rink(), sheet_id="other")
        self.assertEqual(self.rinks({1: one, 3: two}, frozenset()), {1: one, 3: two})

    def test_a_known_camera_is_not_searched_again(self) -> None:
        one, two = _rink(), _turned(_rink(), sheet_id="other")
        with patch("processor.game_record.rink_of", lambda *_: two):
            got = game_record.find_rinks(
                {"feeds": []}, [{}] * 4, {0, 1}, frozenset(), monotonic() + 60, {0: one, 3: one}
            )
        self.assertEqual(got, {0: one, 1: two})
        self.assertEqual([c.args[0] for c in self.probe.call_args_list], [1])

    def test_a_made_map_gives_way_where_the_ice_plane_names_our_own_rink(self) -> None:
        made, ours = _turned(_rink(), sheet_id="found-1"), game_record.own_rink()
        with patch("processor.game_record.rink_of", lambda *_: ours):
            got = game_record.find_rinks(
                {"feeds": []},
                [{}] * 4,
                {0, 1},
                frozenset({0}),
                monotonic() + 60,
                {0: made, 1: made},
            )
        self.assertEqual(got, {0: ours, 1: made})

    def test_a_source_is_told_of_its_plane_and_of_the_maps_made_before_it(self) -> None:
        new = _turned(_rink(), 0.1, sheet_id="found-1")
        self.rinks({0: new, 1: _rink(), 2: None}, frozenset({2}))
        both = ["found-1", "drawn"]
        self.assertEqual(self.asked, [(0, False, []), (1, False, ["found-1"]), (2, True, both)])

    def test_the_kept_map_of_the_sheet_comes_before_those_of_this_job(self) -> None:
        kept, new = (_turned(_rink(), by, sheet_id=f"found-{by}") for by in (0.2, 0.1))
        found: dict[int, Rink | None] = {0: new, 1: None}
        self.rinks(found, frozenset(), rink=kept.write())
        first = ["found-0.2"]
        self.assertEqual([told for *_, told in self.asked], [first, [*first, "found-0.1"]])
        long, odd = kept.write() + " " * 16384, _turned(kept, sheet_id="found-a b").write()
        for broken in ("", "{}", "[" * 9000, '{"kind":"rink-map"}', long, odd):
            self.rinks(found, frozenset(), rink=broken)
            self.assertEqual([told for *_, told in self.asked], [[], ["found-0.1"]])

    def drawn(self, kept: Rink, fresh: Rink, finds: Any) -> tuple[dict[int, Rink], Any, Any]:
        """A film whose kept map does not fit: its rinks, the map it leaves, what was looked for."""
        film = SimpleNamespace(
            panorama=SimpleNamespace(native=CANVAS),
            duration_ms=1000,
            local=[],
            index=0,
            path="film",
        )
        self.probe.side_effect = lambda *_, **__: film
        job = {"feeds": [], "rink": kept.write()}
        with (
            patch("processor.game_record._run", return_value=b""),
            patch("processor.game_record.clear_picture"),
            patch("processor.game_record.maps", return_value=[]),
            patch("processor.game_record.find", side_effect=finds) as find,
            patch("processor.game_record.discover", return_value=(fresh, None)),
        ):
            rinks = game_record.find_rinks(job, [{}] * 2, {0, 1}, frozenset(), monotonic() + 60)
        head = {"rink": {"id": rinks[0].sheet_id}}
        return rinks, game_record._new_map(job, head, rinks.values()), find

    def test_a_kept_map_that_does_not_fit_gives_way_to_a_drawing_much_like_it(self) -> None:
        kept, fresh = _turned(_rink(), 0.0001, sheet_id="found-old"), _rink()
        nothing = lambda *_: None
        rinks, left, find = self.drawn(kept, fresh, nothing)
        self.assertEqual(rinks[0].camera, fresh.camera)
        self.assertEqual(read(left["rink"]), rinks[0])
        # The other half hour is the same camera, and the old map is asked no more, by any look.
        self.assertIs(rinks[1], rinks[0])
        self.assertEqual(
            [[m.sheet_id for m in c.args[1]] for c in find.call_args_list],
            [*[[], ["found-old"]] * 3, *[[], [rinks[0].sheet_id]] * 3],
        )

    def test_a_kept_map_that_breaks_the_search_is_as_none(self) -> None:
        def breaks(_: Any, known: list[Rink], *__: Any) -> None:
            if any(m.sheet_id == "found-old" for m in known):
                raise ArithmeticError

        rinks, left, _ = self.drawn(_turned(_rink(), 0.1, sheet_id="found-old"), _rink(), breaks)
        self.assertEqual([r.camera for r in rinks.values()], [_rink().camera] * 2)
        self.assertEqual(read(left["rink"]), rinks[0])

    def test_a_kept_map_of_another_picture_shape_is_replaced(self) -> None:
        kept = _turned(_rink((3840, 960)), sheet_id="found-old")
        rinks, left, find = self.drawn(kept, _rink(), lambda *_: None)
        self.assertEqual(read(left["rink"]), rinks[0])
        self.assertNotIn(kept, [m for c in find.call_args_list for m in c.args[1]])

    def test_only_a_map_drawn_from_the_recording_is_handed_out(self) -> None:
        new, other = (_turned(_rink(), by, sheet_id=f"found-{by}") for by in (0.1, 0.2))
        head = {"rink": {"id": new.sheet_id}}
        out = game_record._new_map({"feeds": []}, head, [other, new])
        self.assertEqual(read(out["rink"]), new)
        for job, name in (
            ({"feeds": [PANO]}, new.sheet_id),
            ({"feeds": [], "rink": new.write()}, new.sheet_id),  # It fits, and stays.
            ({"feeds": []}, "r1"),
        ):
            with self.subTest(job=list(job), name=name):
                self.assertEqual(game_record._new_map(job, {"rink": {"id": name}}, [new]), {})
        # The kept one fits no more: the new one takes its place.
        moved = {"feeds": [], "rink": other.write()}
        self.assertEqual(game_record._new_map(moved, head, [new]), out)

    def test_all_searches_together_leave_half_the_time_to_the_record(self) -> None:
        self.rinks({0: None, 1: None, 2: None}, frozenset())
        for left, search in self.stops:
            self.assertGreaterEqual(left, 29.9)
            self.assertLessEqual(search, 30)

    def test_a_camera_a_known_map_tells_later_has_one_name(self) -> None:
        near, far = (_turned(_rink(), by, sheet_id="found-1") for by in (0.0005, 0.1))
        self.assertEqual(self.rinks({0: near, 1: _rink()}, frozenset())[0], _rink())
        self.assertEqual(self.rinks({0: far, 1: _rink()}, frozenset())[0], far)

    def test_a_film_that_cannot_be_probed_costs_nothing(self) -> None:
        self.probe.side_effect = RuntimeError
        self.assertEqual(self.rinks({0: _rink()}, frozenset({0})), {})

    def test_only_a_whole_rink_is_searched(self) -> None:
        with patch("processor.game_record._run") as run:
            film = SimpleNamespace(panorama=None)
            self.assertIsNone(game_record.rink_of(film, monotonic() + 60))
        run.assert_not_called()

    def test_another_camera_gets_no_places(self) -> None:
        rink = _rink()
        index = {
            "parts": [
                {"start": 0, "seconds": 10},
                {"start": 10, "seconds": 1},
                {"start": 11, "seconds": 30},
                {"start": 41, "seconds": 5},
                {"start": 46, "seconds": 2},
            ]
        }
        # The first camera is turned away. The other two are one, with more film.
        rinks = {0: _turned(rink, 0.05), 1: rink, 2: _turned(rink, 0.001)}
        chosen, blind = game_record._one_camera(index, [0, 1, 2, 3, 0], rinks)
        self.assertEqual(chosen, rinks[1])
        self.assertEqual(blind, [(0, 10), (41, 46), (46, 48)])
        for other in (_turned(rink, sheet_id="other"), _turned(rink, version=2)):
            self.assertFalse(game_record._same(rink, other))

    def test_the_film_of_another_camera_reaches_the_maker_as_blind(self) -> None:
        parts = [{"start": 0, "seconds": 10}, {"start": 10, "seconds": 5}]
        rinks = {0: _rink(), 1: _turned(_rink(), sheet_id="other")}
        with patch("processor.game_record.build", side_effect=RuntimeError) as build:
            index = {"parts": parts}
            game_record.write(index, [0, 1], Path("unused"), rinks, {}, {}, {}, monotonic() + 60)
        self.assertEqual(build.call_args.kwargs["blind"], [(10, 15)])

    def test_each_probe_gets_only_the_time_left(self) -> None:
        with patch("processor.game_record.probe", side_effect=OSError) as probed:
            for left, most in ((60, 20), (5, 5)):
                game_record.find_rinks({"feeds": []}, [{}], {0}, frozenset(), monotonic() + left)
                self.assertEqual(probed.call_args.kwargs["timeout"], most)
            probed.reset_mock()
            game_record.find_rinks({"feeds": []}, [{}], {0}, frozenset(), monotonic())
            probed.assert_not_called()
        with patch("vision.media._run", side_effect=VisionError("time_limit")) as run:
            with self.assertRaises(VisionError):
                probe(0, {"path": __file__, "angle": "rink", "offset": 0}, timeout=7)
            self.assertEqual(run.call_args.args[3], 7)

    def test_blind_film_is_not_filled_in(self) -> None:
        looks = _draw({1: _skater(1, 0)}, _times(20))
        for blind in ((), ((9.0, 10.0),)):
            moments = solve(looks, _rink(), 20, blind)
            how = bytes(moments.how).decode()
            self.assertEqual("-" in how[90:100], bool(blind))
            if blind:
                self.assertEqual(how[90:100], "-" * 10)

    def test_the_batches_of_the_fit_change_nothing(self) -> None:
        looks = _draw({i: _skater(i, x) for i, x in enumerate((-20, 20), 1)}, _times(30))
        whole = solve(looks, _rink(), 30)
        with patch("vision.record.make._BATCH", 7):
            small = solve(looks, _rink(), 30)
        for name in ("x", "y", "off", "vx", "ax", "shake", "counted"):
            np.testing.assert_array_equal(getattr(whole, name), getattr(small, name))

    def test_time_used_up_and_long_film_write_nothing(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory)
            looks = _draw({1: _skater(1, 0)}, _times(20))
            (folder / "0.json").write_text(json.dumps([[0, 0, 0, 0, s] for _, s in looks]))
            index = {"version": 1, "seconds": 20, "parts": [{"start": 0, "seconds": 20}]}
            rinks = {0: _rink()}

            def made(until: float) -> Record:
                return game_record.write(index, [0], folder, rinks, {}, {}, {}, until)

            self.assertIn("record", made(monotonic() + 60))
            shutil.rmtree(folder / "record")
            self.assertEqual(made(monotonic() - 1), {})
            self.assertFalse((folder / "record").exists())
            # A head the Worker would refuse is not handed out.
            with patch("processor.game_record.check_head", side_effect=ValueError):
                self.assertEqual(made(monotonic() + 60), {})
            self.assertFalse((folder / "record").exists())
            long = {**index, "seconds": game_record.MAX_FILM + 1}
            with patch("processor.game_record.find_rinks") as search:
                got = game_record.record(
                    {}, [], {0}, frozenset(), long, [0], folder, {}, {}, {}, monotonic() + 60
                )
                self.assertEqual(got, {"numbers": []})
                search.assert_not_called()

    def test_only_a_leagues_game_is_built_as_one(self) -> None:
        """By the kind its order names. A film without a known one is like any other."""
        index = {"version": 1, "seconds": 20, "parts": [{"start": 0, "seconds": 20}]}
        for job, league in (
            ({"kind": "game"}, True),
            ({"kind": "playoff"}, True),
            ({"kind": "scrimmage"}, False),
            ({"kind": "practice", "openIce": True}, False),
            ({"kind": "other"}, False),
            ({}, False),
        ):
            with (
                self.subTest(job=job),
                patch("processor.game_record.find_rinks", return_value={0: _rink()}),
                patch("processor.game_record.build", side_effect=TimeoutError) as built,
                redirect_stderr(io.StringIO()),
            ):
                until = monotonic() + 60
                rest = Path("unused"), {}, {}, {}, until
                game_record.record(job, [], {0}, frozenset(), index, [0], *rest)
                self.assertIs(built.call_args.kwargs["league"], league)


class SheetTests(unittest.TestCase):
    def test_goals_and_dots_stand_where_the_sheets_own_book_has_them(self) -> None:
        for sheet, goals, dots in (
            (Sheet(), [[11, 42.5], [189, 42.5]], [31, 80, 100, 120, 169]),
            (METRIC, [[13.12, 49.215], [183.73, 49.215]], [32.81, 79.885, 98.425, 116.965, 164.04]),
        ):
            with self.subTest(metric=sheet.metric):
                form = _sheet_form(replace(_rink(), sheet=sheet))
                np.testing.assert_allclose(form["goals"], goals, atol=0.01)
                np.testing.assert_allclose(sorted({x for x, _ in form["dots"]}), dots, atol=0.01)
                far = 22.97 if sheet.metric else 22
                across = [y for x, y in form["dots"] if abs(x - dots[0]) < 0.01]
                middle = sheet.width / 2
                np.testing.assert_allclose(across, [middle - far, middle + far], atol=0.01)


class RulesTests(unittest.TestCase):
    def test_the_records_own_files_are_part_of_the_rules_hash(self) -> None:
        with patch("processor.evidence._code", return_value="x") as code:
            evidence.versions(False)
        hashed = {Path(p) for call in code.call_args_list for p in call.args}
        for file in (record_form.__file__, record_make.__file__, game_record.__file__):
            self.assertIn(Path(file), hashed)


class LongGameTests(Offline):
    def test_a_clock_that_cannot_be_made_is_left_out_with_a_word(self) -> None:
        looks = _draw({1: _skater(1, 0)}, _times(60))
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory)
            ticks = [[0, 0, 0, 0, spots] for _, spots in looks]
            (folder / "0.json").write_text(json.dumps(ticks))
            index = {"version": 1, "seconds": 12, "parts": [{"start": 0, "seconds": 12}]}
            log = io.StringIO()
            broken = patch("vision.record.build.clock", side_effect=RuntimeError("private"))
            with broken, redirect_stderr(log):
                made = game_record.write(
                    index, [0], folder, {0: _rink()}, {}, {}, {}, monotonic() + 60
                )
            self.assertEqual(log.getvalue(), "record_no_clock\n")
            self.assertIn("places", made["record"]["parts"])
            self.assertNotIn("clock", made["record"]["parts"])
            self.assertFalse((folder / "record" / "clock").exists())

    def test_the_puck_is_in_the_record_only_with_sightings_that_hold(self) -> None:
        looks = _draw({1: _skater(1, 0)}, _times(12))
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory)
            ticks = [[0, 0, 0, 0, spots] for _, spots in looks]
            (folder / "0.json").write_text(json.dumps(ticks))
            index = {"version": 1, "seconds": 12, "parts": [{"start": 0, "seconds": 12}]}
            # At the feet of the one skater, in every look.
            # A puck sliding past the one skater, seen ten times a second.
            _, u, v = looks[0][1][0][:3]
            found = [(k / 10, u + 4 * k, v + 20, 0.95) for k in range(120)]
            finder = Finder([(0, 12)], found)
            wrong = Finder([(0, 12)], [(1, -5, 0, 0.9)])

            def made(sightings: Sightings | None, left: float = 3600) -> tuple[dict, str]:
                log = io.StringIO()
                with redirect_stderr(log):
                    got = game_record.write(
                        index, [0], folder, {0: _rink()}, {}, {}, {}, monotonic() + left,
                        sightings=sightings,
                    )  # fmt: skip
                return got["record"]["parts"], log.getvalue()

            without, said = made(None)
            self.assertEqual((("puck" in without), said), (False, ""))
            full = Sightings(finder, finder, judge())
            for short in (Sightings(finder, wrong, judge()), Sightings(finder, None, judge())):
                self.assertEqual(made(short), (without, "record_no_puck\n"))
            self.assertEqual(made(Sightings(finder, finder)), (without, "record_no_puck\n"))
            # A slow search: it takes these seconds of the record's time, which has this much
            # left. The puck gives up with time to write; the record stands.
            for left, takes in ((3600, 300), (150, 121)):
                late = [0.0]

                def clock(late: list[float] = late) -> float:
                    return monotonic() + late[0]

                def slow(*args: object, takes: int = takes, late: list[float] = late) -> None:
                    late[0] = takes
                    args[-1]()  # The search's own look at the time.

                with (
                    patch("vision.record.build.find", slow),
                    patch("vision.record.build.monotonic", clock),
                    patch("processor.game_record.monotonic", clock),
                ):
                    self.assertEqual(made(full, left), (without, "record_no_puck\n"))
            parts, said = made(full)
            self.assertEqual(said, "")
            # The answers come from the puck, so they are there only with it.
            self.assertEqual(parts.keys() - without.keys(), {"puck", "plays", "answers"})
            self.assertEqual({k: parts[k] for k in without}, without)
            file = folder / "record" / record_form.record_file("puck", parts["puck"]["make"], 0, 1)
            minute = json.loads(gzip.decompress(file.read_bytes()))
            self.assertIn("s", "".join(run["how"] for run in minute["runs"]))
            self.assertEqual({row[2] for row in minute["who"]}, {1})

    def made_slowly(self, folder: Path, step: str, takes: float) -> tuple[Record, str]:
        """Two drawn minutes with 480 s for them, of which one step takes so many."""
        looks = _draw({i: _skater(i, x) for i, x in enumerate((-20, 20), 1)}, _times(120))
        parts = []
        for n in range(2):
            ticks = [[0, 0, 0, 0, spots] for _, spots in looks[n * 300 : (n + 1) * 300]]
            (folder / f"{n}.json").write_text(json.dumps(ticks))
            parts.append({"start": n * 60, "seconds": 60})
        index = {"version": 1, "seconds": 120, "parts": parts}
        real, passed, log = getattr(record_build, step), [0.0], io.StringIO()

        def slow(*args: Any, **more: Any) -> Any:
            passed[0] += takes
            return real(*args, **more)

        with (
            patch("processor.game_record.monotonic", lambda: passed[0]),
            patch.object(record_build, step, slow),
            redirect_stderr(log),
        ):
            rinks = {0: _rink(), 1: _rink()}
            made = game_record.write(index, [0, 1], folder, rinks, {}, {}, {}, 480)
        return made, log.getvalue()

    def test_without_time_for_the_shifts_the_replay_keeps_its_digits(self) -> None:
        # Two minutes of film need 4.8 s for their shifts.
        for takes, stands in ((475, True), (475.5, False), (1000, False)):
            with self.subTest(takes=takes), tempfile.TemporaryDirectory() as directory:
                made, log = self.made_slowly(Path(directory), "solve", takes)
                self.assertEqual("record" in made, stands)
                if not stands:
                    # Rows of numbers, even none, would have the digits cleared.
                    self.assertEqual((made, log), ({}, "record_no_time\n"))
                    self.assertFalse((Path(directory) / "record").exists())

    def test_a_record_too_late_for_its_shifts_is_not_begun(self) -> None:
        with (
            tempfile.TemporaryDirectory() as directory,
            patch.object(record_build, "solve", side_effect=AssertionError) as solved,
        ):
            made = self.made_slowly(Path(directory), "read_maps", 475.5)
            self.assertEqual(made, ({}, "record_no_time\n"))
            solved.assert_not_called()

    def test_shifts_that_stand_when_the_time_is_over_are_written_and_served(self) -> None:
        every = {"places", "movement", "paths", "shifts", "clock", "tally"}
        # The step in which the time runs out, what is left out, and the word for it.
        for step, missing, word in (
            ("shifts", {"clock", "tally"}, "record_out_of_time clock tally\n"),
            ("clock", {"tally"}, "record_out_of_time tally\n"),
            ("tally", set(), ""),
        ):
            with self.subTest(step=step), tempfile.TemporaryDirectory() as directory:
                folder = Path(directory)
                made, log = self.made_slowly(folder, step, 1000)
                self.assertEqual(log, word)
                head = check_head(made["record"])
                self.assertEqual(head["parts"].keys(), every - missing)
                self.assertEqual(json.loads((folder / "record" / "head.json").read_text()), head)
                status = {"state": "complete", "record": head}
                loaded: dict[str, dict[int, Any]] = {}
                for name, part in head["parts"].items():
                    for n in range(part["files"]):
                        path = game_record.record_path(status, name, n)
                        self.assertIsNotNone(path)
                        data = (folder / "record" / str(path)).read_bytes()
                        loaded.setdefault(name, {})[n] = unpack(name, data, head)
                check_parts(loaded, head)

    def test_15_minutes_stay_under_800_kb(self) -> None:
        looks = _draw({i: _skater(i, x) for i, x in enumerate(range(-66, 67, 12), 1)}, _times(900))
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory)
            parts = []
            for n in range(15):
                ticks = [[0, 0, 0, 0, spots] for _, spots in looks[n * 300 : (n + 1) * 300]]
                (folder / f"{n}.json").write_text(json.dumps(ticks))
                parts.append({"start": n * 60, "seconds": 60})
            index = {"version": 1, "seconds": 900, "parts": parts}
            made = game_record.write(
                index, [0] * 15, folder, {0: _rink()}, {}, {}, {}, monotonic() + 3600
            )
            files = list((folder / "record").rglob("*"))
            self.assertLess(sum(p.stat().st_size for p in files if p.is_file()), 800 * 1024)
            self.assertIn("places", made["record"]["parts"])
