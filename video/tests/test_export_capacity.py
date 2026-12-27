"""Keep the original selection prefix when the combined movie and stills hit quota."""

from __future__ import annotations

import io
import shutil
import unittest
from collections.abc import Callable
from contextlib import redirect_stderr
from os import stat_result
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Event
from unittest.mock import patch

import vision
from test_vision import COLORS
from test_vision_evidence import proposal
from vision import chip
from vision.index import coverage
from vision.media import Record, Source
from vision.selection import select


class ExportCapacityTests(unittest.TestCase):
    def setUp(self) -> None:
        self.enterContext(patch("socket.socket", side_effect=AssertionError("offline")))
        self.enterContext(patch.object(chip, "TOGETHER", 1))
        self.log = self.enterContext(redirect_stderr(io.StringIO()))
        self.out = Path(self.enterContext(TemporaryDirectory()))
        self.previous = self.out / "vision-previous" / "clip.mp4"
        self.previous.parent.mkdir()
        self.previous.write_bytes(b"keep")
        self.pool = [proposal(i) for i in range(8)]
        for item in self.pool:
            item.source = self.pool[0].source
        self.rendered: list[int] = []
        self.large = 0
        self.failure: Exception | None = None

    def render(
        self, src: Source, folder: Path, start: int, end: int, pts: list[int], **kw: object
    ) -> bool:
        # A normal cut costs ten bytes. The large cut costs fifteen, including
        # five one-byte pictures. A later, smaller cut could fit in its place.
        self.rendered.append(start)
        if kw.get("movie", True) or self.large >= 0:
            (folder / "clip.mp4").write_bytes(
                b"movie" * (2 if len(self.rendered) == self.large else 1)
            )
        if len(self.rendered) == 2 and self.failure:
            raise self.failure
        for i in range(1, len(pts) + 1):
            (folder / f"frame-{i}.jpg").write_bytes(b"x")
        return False

    def left_out(self) -> list[str]:
        """What the log says since it was last asked."""
        lines = self.log.getvalue().splitlines()
        self.log.seek(0)
        self.log.truncate()
        return lines

    def export(self, quota: int, **options: object) -> Record:
        self.rendered.clear()
        report = coverage([(0, 64_000)], True, 320)
        with (
            patch("vision.probe", return_value=self.pool[0].source),
            patch("vision.collect", return_value=(report, self.pool)),
            patch("vision.render", side_effect=self.render),
            patch("vision.MAX_OUTPUT_BYTES", quota),
        ):
            return vision.process(
                [{"path": "film", "offset": 0}],
                self.out,
                {"maxClips": 8, "coverage": "full", **options},
            )

    def check_files(self, clips: list[Record]) -> None:
        self.assertEqual(self.previous.read_bytes(), b"keep")
        expected = {self.previous, self.previous.parent}
        for clip in clips:
            movie = self.out / clip["path"]
            expected.update((movie, movie.parent, movie.parent.parent))
            expected.update(self.out / frame["path"] for frame in clip["frames"])
        self.assertEqual(set(self.out.rglob("*")), expected)

    def test_stops_at_first_overflow_even_if_later_picks_would_fit(self) -> None:
        self.assertEqual(vision.MAX_OUTPUT_BYTES, 2 * 1024**3)
        picks = select(self.pool, 8, None)
        self.large = 3
        previous: list[Record] = []
        for level in ("own", "deep"):
            with self.subTest(level=level):
                result = self.export(34, level=level)
                clips = result["clips"]
                self.assertEqual(self.rendered, [p.item.start_ms for p in picks[:3]])
                self.assertEqual(
                    [c["start"] for c in clips], [t / 1000 for t in self.rendered[:2]]
                )
                self.assertEqual([c["route"] for c in clips], ["audit", "audit"])
                self.assertEqual(result["coverage"], coverage([(0, 64_000)], True, 320))
                self.assertEqual(self.left_out(), ["clips_over_size_limit 6"])
                previous.extend(clips)
                self.check_files(previous)

    def test_several_at_a_time_keep_the_same_prefix_and_no_other_file(self) -> None:
        alone = self.export(34)["clips"]
        self.check_files(alone)
        with patch.object(chip, "TOGETHER", 5):
            together = self.export(34)["clips"]
        self.assertEqual(len(together), 3)
        self.assertEqual([c["id"] for c in together], [c["id"] for c in alone])
        self.check_files([*alone, *together])

    def beside(
        self,
        quota: int,
        use: Callable[[vision.Cutting, list[Record]], None],
        **more: object,
    ) -> list[str]:
        """Hand over the planned clips while they are cut."""
        with (
            patch("vision.probe", return_value=self.pool[0].source),
            patch("vision.collect", return_value=(coverage([(0, 64_000)], True, 320), self.pool)),
            patch("vision.render", side_effect=self.render),
            patch("vision.MAX_OUTPUT_BYTES", quota),
            vision.Cutting() as cutting,
        ):
            options = {"maxClips": 4, "context": "scout", "side": "home", "colors": COLORS, **more}
            result = vision.process([{"path": "film"}], self.out, options, cutting=cutting)
            use(cutting, result["clips"])
        self.assertIsNotNone(cutting._thread)
        self.assertFalse(cutting._thread.is_alive())
        return self.left_out()

    def test_clips_cut_beside_their_reading_are_the_same_prefix(self) -> None:
        for together, quota in ((1, 25), (3, 25), (1, 20), (3, 1000)):
            with self.subTest(together=together, quota=quota):
                expected = self.export(quota, maxClips=4)["clips"]
                alone = self.left_out()
                for folder in self.out.glob("vision-*"):
                    if folder != self.previous.parent:
                        shutil.rmtree(folder)

                def use(cutting: vision.Cutting, clips: list[Record], want=expected) -> None:
                    self.assertEqual(len(clips), 4)
                    # Asked in another order than they are cut in.
                    there = {c["id"] for c in reversed(clips) if cutting.wait(c)}
                    clips = [c for c in clips if c["id"] in there]
                    self.assertTrue(cutting.done())
                    self.assertEqual(
                        [{**c, "path": "", "frames": len(c["frames"])} for c in clips],
                        [{**c, "path": "", "frames": len(c["frames"])} for c in want],
                    )
                    self.check_files(clips)

                with patch.object(chip, "TOGETHER", together):
                    notes = self.beside(quota, use)
                self.assertEqual(notes, alone)
                self.assertEqual(len(notes), len(expected) < 4)
                shutil.rmtree(next(f for f in self.out.iterdir() if f != self.previous.parent))

    def test_a_clip_is_there_while_the_next_is_cut(self) -> None:
        first, render = Event(), self.render

        def hold(src: Source, folder: Path, *args: object, **kw: object) -> bool:
            if self.rendered:
                self.assertTrue(first.wait(60))
            return render(src, folder, *args, **kw)  # type: ignore[arg-type]

        def use(cutting: vision.Cutting, clips: list[Record]) -> None:
            self.assertTrue(cutting.wait(clips[0]))
            self.assertEqual(len(self.rendered), 1)
            first.set()
            self.assertTrue(cutting.wait(clips[3]))

        with patch.object(self, "render", hold):
            self.beside(1000, use)

    def test_a_failed_cut_ends_the_wait_and_leaves_no_file(self) -> None:
        for failure, code in (
            (vision.VisionError("time_limit"), "time_limit"),
            (OSError("full"), "media_io"),
            (RuntimeError("odd"), "processing_failed"),
        ):
            with self.subTest(code=code):
                self.rendered.clear()
                self.failure = failure

                def use(cutting: vision.Cutting, clips: list[Record], code=code) -> None:
                    self.assertFalse(cutting.wait(clips[3]))
                    self.assertFalse(cutting.done())
                    self.assertEqual(cutting.failure and cutting.failure.code, code)

                self.beside(1000, use)
                self.assertEqual(list(self.out.iterdir()), [self.previous.parent])

    def test_movies_are_made_for_the_clips_that_are_asked_for(self) -> None:
        made: list[str] = []

        def view(src: Source, folder: Path, start: int, end: int, pts: list[int]) -> None:
            made.append(folder.name)
            if len(made) == 2:
                raise vision.VisionError("render_failed")
            (folder / "clip.mp4").write_bytes(b"movie")

        def use(cutting: vision.Cutting, clips: list[Record]) -> None:
            self.assertTrue(cutting.done())
            self.assertEqual(len(clips), 4)
            self.assertEqual(made, [])
            # One made, one that cannot be, and each asked twice.
            for clip, there in zip(clips[:2] * 2, (True, False) * 2, strict=True):
                self.assertEqual(cutting.movie(clip), there)
            self.assertEqual(made, [c["id"] for c in clips[:2]])
            with patch("vision.MAX_OUTPUT_BYTES", cutting._bytes + 4):
                self.assertFalse(cutting.movie(clips[2]))
            self.assertEqual(list(self.out.rglob(f"{clips[2]['id']}/clip.mp4")), [])

        with patch("vision.render_movie", side_effect=view), patch.object(self, "large", -1):
            self.assertEqual(self.beside(1000, use), ["clip_no_movie"] * 2)

        # Medium keeps unread movies, so it has all of them made with the pictures.
        def whole(cutting: vision.Cutting, clips: list[Record]) -> None:
            self.assertTrue(cutting.done())
            self.assertTrue(all((self.out / c["path"]).is_file() for c in clips))

        self.assertEqual(self.beside(1000, whole, level="medium"), [])

    def test_a_reading_that_ends_begins_no_other_cut(self) -> None:
        first, render = Event(), self.render

        def hold(*args: object, **kw: object) -> bool:
            self.assertTrue(first.wait(60))
            return render(*args, **kw)  # type: ignore[arg-type]

        def use(cutting: vision.Cutting, clips: list[Record]) -> None:
            cutting.stop()
            first.set()

        with patch.object(self, "render", hold):
            self.assertEqual(self.beside(1000, use), [])
        self.assertEqual(len(self.rendered), 1)

    def test_medium_never_promotes_a_cache_candidate_or_reselects_audits(self) -> None:
        funded = select(self.pool, 5, None)
        extended = select(self.pool, 8, None, review_limit=5)
        self.assertEqual(extended[:5], funded)
        self.assertEqual(len(extended), 8)
        previous: list[Record] = []
        for kept in (4, 5, 6):
            with self.subTest(kept=kept):
                self.large = kept + 1
                result = self.export(10 * kept + 14, level="medium", reviewClips=5)
                clips = result["clips"]
                self.assertEqual(self.rendered, [p.item.start_ms for p in extended[: kept + 1]])
                self.assertEqual(
                    [(c["start"], c["route"], c["score"]) for c in clips],
                    [
                        (p.item.start_ms / 1000, p.route, round(p.score))
                        for p in extended[:kept]
                    ],
                )
                self.assertEqual(self.left_out(), [f"clips_over_size_limit {8 - kept}"])
                previous.extend(clips)
                self.check_files(previous)

    def test_exact_prefix_does_not_render_more_or_count_cache_only_readings(self) -> None:
        extra = select(self.pool, 8, None, review_limit=5)[5].item
        for frame in extra.frames:
            frame.players[1].number = "0"
            frame.players[1].side = "home"
        result = self.export(60, level="medium", reviewClips=5, jerseyColors=COLORS)
        self.assertEqual(len(self.rendered), 6)
        clips = result["clips"]
        self.assertEqual([c["tracks"][0]["number"] for c in clips], [None] * 5 + ["0"])
        self.assertEqual([c["tracks"][0]["side"] for c in clips], [None] * 5 + ["home"])
        self.assertEqual(self.left_out(), ["clips_over_size_limit 2"])
        self.check_files(clips)

    def test_exact_fit_and_natural_shortfall_do_not_claim_truncation(self) -> None:
        result = self.export(80, level="own", maxClips=384)
        self.assertEqual(len(result["clips"]), 8)
        self.assertEqual(self.left_out(), [])
        self.check_files(result["clips"])

    def test_first_pick_over_quota_keeps_no_partial_result(self) -> None:
        self.large = 1
        with self.assertRaisesRegex(vision.VisionError, "^output_limit$"):
            self.export(14)
        self.assertEqual(len(self.rendered), 1)
        self.check_files([])

    def test_late_errors_still_roll_back_the_entire_new_export(self) -> None:
        for failure, code in (
            (OSError("private path"), "media_io"),
            (vision.VisionError("render_failed"), "render_failed"),
            (vision.VisionError("output_limit"), "output_limit"),
        ):
            with (
                self.subTest(code=code),
                self.assertRaisesRegex(vision.VisionError, f"^{code}$"),
            ):
                self.failure = failure
                self.export(19)
            self.assertEqual(len(self.rendered), 2)
            self.check_files([])

    def test_failed_overflow_cleanup_cannot_return_a_prefix(self) -> None:
        remove = shutil.rmtree

        def fail_cut(path: Path, *, ignore_errors: bool = False) -> None:
            if path.name.startswith("c-"):
                raise OSError("private path")
            remove(path, ignore_errors=ignore_errors)

        with (
            patch("vision.shutil.rmtree", side_effect=fail_cut),
            self.assertRaisesRegex(vision.VisionError, "^media_io$"),
        ):
            self.export(19)
        self.check_files([])

    def test_size_read_error_aborts_even_when_a_prefix_fits(self) -> None:
        stat = Path.stat

        def read_size(path: Path, *, follow_symlinks: bool = True) -> stat_result:
            if len(self.rendered) == 2 and path.name == "frame-5.jpg":
                raise OSError("private path")
            return stat(path, follow_symlinks=follow_symlinks)

        with (
            patch.object(Path, "stat", read_size),
            self.assertRaisesRegex(vision.VisionError, "^media_io$"),
        ):
            self.export(19)
        self.check_files([])
