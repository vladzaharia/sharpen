"""The strip of small looks at a goalie's net, on drawn moments."""

from __future__ import annotations

import base64
import subprocess
import tempfile
import unittest
from dataclasses import replace
from pathlib import Path
from unittest.mock import patch

import cv2 as cv
import numpy as np
import test_closeup_render as drawn
import test_reviewer
import vision
from app import bodies, through
from reviewer import review
from reviewer.contract import settings, topics
from reviewer.frames import Frame, _jpeg, strip
from reviewer.packet import INPUT_LIMIT, packet
from reviewer.providers import OPENAI_LIMIT, VERIFICATION_LIMIT
from test_reviewer import jpeg, vote
from vision import media
from vision import strip as strips
from vision.detection import Detector, Found
from vision.panorama import Proposals, players
from vision.selection import Pick
from vision.strip import fall, plan
from vision.tracking import scan
from vision.windows import propose

TIMES = (0.3, 0.5, 0.7, 0.9, 1.1, 1.3, 1.5, 1.7, 1.9, 2.1)
STANDS, DOWN = (0.33, 0.45, 0.04, 0.2), (0.33, 0.51, 0.04, 0.14)  # Feet stay at 0.65.
OTHER = (0.8, 0.4, 0.02, 0.1)  # The goalie at the far end, who does not move.


class GoalieStripTests(unittest.TestCase):
    """A drawn rectangle crosses the film; its place in a look tells the look's time."""

    @classmethod
    def setUpClass(cls) -> None:
        drawn.CloseupRenderTests.setUpClass()
        cls.addClassCleanup(drawn.CloseupRenderTests.doClassCleanups)

    def setUp(self) -> None:
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        case = drawn.CloseupRenderTests()
        case.setUp()
        self.addCleanup(case.doCleanups)
        self.item = case.item
        for n, sample in enumerate(self.item.frames):
            sample.goalies = [STANDS if n < 4 else DOWN, OTHER]

    def strip(self) -> strips.Strip | None:
        p, src = self.item, self.item.source
        assert src.window is not None and src.panorama is not None
        return plan(
            [(s.pts, s.ms, s.goalies) for s in p.frames],
            src.window.pts,
            float(src.time_base) * 1_000_000,
            src.panorama.size,
            p.anchor.pts,
            p.frames[0].pts,
            p.end_pts,
        )

    def moment(self, down: bool = True) -> dict:
        p, src = self.item, self.item.source
        assert src.window is not None and src.panorama is not None
        # The film is 10 Hz: two looks of this strip fall between its pictures.
        cut = plan(
            [(s.pts, s.ms, s.goalies if down else [STANDS]) for s in p.frames],
            src.window.pts,
            float(src.time_base) * 1_000_000,
            src.panorama.size,
            p.anchor.pts,
            p.frames[0].pts,
            p.end_pts,
        )
        out = self.root / ("down" if down else "up")
        out.mkdir()
        return vision._evidence(Pick(replace(p, strip=cut), 90, "ranked", None), out, None, False)

    def test_looks_are_in_order_at_their_own_times_and_a_still_goalie_has_none(self) -> None:
        self.assertNotIn("strip", self.moment(down=False))
        clip = self.moment()
        image = cv.imread(str(next(self.root.glob("down/*/strip.jpg"))))
        assert image is not None
        self.assertEqual(image.shape, (252, 840, 3))
        self.assertEqual(sorted(p.name for p in self.root.glob("down/*/strip*")), ["strip.jpg"])
        times = TIMES
        for n, t in enumerate(times):
            row = image[n // 5 * 126 + 36, n % 5 * 168 : n % 5 * 168 + 168].astype(np.int16)
            red = np.flatnonzero(row[:, 2] - row[:, 0] > 100)
            self.assertGreater(red.size, 0, f"Look {n}")
            centre = (3 * (156 + 50 * t) - 384) * 168 / 576
            self.assertAlmostEqual((int(red[0]) + int(red[-1]) + 1) / 2, centre, delta=3)
        picture = strip(clip, self.root)
        assert picture is not None
        self.assertEqual((picture.width, picture.height), (840, 252))

    def found(self, start: int = 0):
        """The window as the finder makes it, its opening stills frozen on request."""
        samples = self.item.frames
        for sample in samples:
            sample.movement = {1: 0.05}
        first = propose(self.item.source, samples, self.item.end_pts)
        assert first is not None
        for sample in samples[:start]:
            sample.signature = first.anchor.signature
        p = propose(self.item.source, samples, self.item.end_pts)
        assert p is not None
        return p

    def evidence(self, p, name: str) -> dict:
        out = self.root / name
        out.mkdir()
        return vision._evidence(Pick(p, 90, "ranked", None), out, None, False)

    def test_a_frozen_opening_keeps_the_looks_inside_the_clip(self) -> None:
        p = self.found(start=2)
        self.assertGreater(p.frames[0].ms, self.item.frames[0].ms)
        assert p.strip is not None
        self.assertGreaterEqual(min(p.strip.pts), p.frames[0].pts)
        self.assertIn("strip", self.evidence(p, "frozen"))

    def test_pictures_first_give_the_same_strip_and_the_same_movie_later(self) -> None:
        for skaters in (False, True):  # With the strip, and with the enlarged looks.
            with self.subTest(skaters=skaters):
                p = self.item if skaters else replace(self.item, strip=self.strip())
                made = []
                for movie in (True, False):
                    out = self.root / f"{skaters}-{movie}"
                    out.mkdir()
                    clip, cut, later = vision._plan(
                        Pick(p, 90, "ranked", None), out, None, skaters, movie
                    )
                    cut()
                    folder = out / clip["id"]
                    self.assertEqual((folder / "clip.mp4").exists(), movie)
                    if not movie:
                        later()
                    made.append({f.name: f.read_bytes() for f in folder.iterdir()})
                self.assertEqual("strip.jpg" in made[0], not skaters)
                self.assertEqual(made[1], made[0])

    def test_nothing_that_goes_wrong_with_the_strip_ends_the_job(self) -> None:
        p = self.found()
        assert p.strip is not None
        broken = replace(p, strip=replace(p.strip, crop=(9000, 9000, 0, 0)))  # FFmpeg fails.
        faults = [
            ("cut", broken, None),
            ("sheet", p, patch.object(strips, "compose", side_effect=MemoryError)),
            ("count", replace(p, strip=replace(p.strip, pts=[*p.strip.pts, -1])), None),
        ]
        for name, item, fault in faults:
            with self.subTest(name), fault or self.subTest():
                clip = self.evidence(item, name)
                self.assertNotIn("strip", clip)
                folder = self.root / name / clip["id"]
                self.assertEqual(list(folder.glob("strip*")), [])
                self.assertEqual(len(list(folder.glob("frame-*.jpg"))), len(clip["frames"]))
        with patch.object(strips, "plan", side_effect=ZeroDivisionError):
            self.assertIsNone(self.found().strip)
        clip = self.evidence(p, "read")
        (self.root / clip["strip"]).write_bytes(b"torn")
        self.assertIsNone(strip(clip, self.root))

    def test_one_low_box_alone_is_no_fall(self) -> None:
        looks = [(200 * n, [STANDS]) for n in range(4)]
        self.assertIsNone(fall([*looks, (800, [DOWN]), (1000, []), (1200, [])], 0.5))
        self.assertIsNone(fall([*looks, (800, [DOWN]), (1000, [STANDS]), (1200, [STANDS])], 0.5))
        self.assertIsNotNone(fall([*looks, (800, [DOWN]), (1000, []), (1200, [DOWN])], 0.5))

    def test_a_box_far_along_the_picture_is_not_him(self) -> None:
        aside = (DOWN[0] + 0.15, *DOWN[1:])  # On 2:1 film: 0.3 of the height, he is 0.2 tall.
        looks = [(200 * n, [STANDS if n < 4 else aside]) for n in range(8)]
        self.assertIsNone(fall(looks, 0.5))

    def test_a_goalie_off_the_ice_is_not_taken(self) -> None:
        image = np.full((960, 1920, 3), 40, np.uint8)
        image[420:, 32:-32] = 232
        found = [Found((300, 500, 60, 100), 0.9, "goalie"), Found((900, 180, 60, 100), 0.9, "goalie")]
        detector, seen = Detector(), Proposals()
        with patch.multiple(detector, net=object(), rink=lambda _: found):
            players(detector, image, cv.resize(image, (1280, 640)), None, proposals=seen)
        self.assertEqual(seen.goalies, [(300 / 1920, 500 / 960, 60 / 1920, 100 / 960)])

    def test_from_the_finder_to_the_reader(self) -> None:
        def picture(i: int) -> bytes:
            image = np.full((320, 640, 3), 225, np.uint8)
            image[:96] = 38
            x = 120 + 4 * i
            image[140:214, x : x + 32] = (22, 32, 182)  # A skater going past.
            top = 140 if i < 20 else 164
            image[top:220, 430:470] = (182, 32, 22)  # The goalie, down at 2 s.
            return image.tobytes()

        def rink(image: np.ndarray) -> list[Found]:
            found = []
            for low, high, kind in (((0, 0, 120), (90, 90, 255), "player"),
                                    ((120, 0, 0), (255, 90, 90), "goalie")):
                x, y, w, h = cv.boundingRect(cv.inRange(image, low, high))
                found.append(Found((x, y, w, h), 0.9, kind))
            return found

        path = self.root / "drawn.mp4"
        subprocess.run(
            ["ffmpeg", "-nostdin", "-v", "error", "-f", "rawvideo", "-video_size", "640x320",
             "-pix_fmt", "bgr24", "-framerate", "10", "-i", "pipe:0",
             "-vf", "scale=1920:960:flags=neighbor", "-c:v", "libx264", "-preset", "ultrafast",
             "-pix_fmt", "yuv420p", str(path)],
            input=b"".join(map(picture, range(40))),
            check=True,
        )
        src = media.probe(0, {"path": str(path), "angle": "rink", "offset": 0}, panorama=True)
        src.restrict(0, 4)
        detector = Detector()
        with patch.multiple(detector, net=object(), rink=rink):
            samples = list(scan(src, detector, None))
        assert src.end_pts is not None
        p = propose(src, samples, src.end_pts)
        assert p is not None and p.strip is not None
        clip = self.evidence(p, "finder")
        case = test_reviewer.ReviewerTests()
        case.setUp()
        self.addCleanup(case.doCleanups)
        case.options["kind"] = "practice"  # A game would first ask for a kit; none is drawn.
        case.answers(vote())
        review([clip], self.root, case.options, ask=through(case.send))
        self.assertTrue(case.calls, "Nothing was asked")
        content = case.calls[0][2]["input"][0]["content"]
        self.assertIn("Last image, never", content[0]["text"])
        self.assertIn(
            base64.b64encode(strip(clip, self.root).jpeg).decode(), str(content[-1])
        )

    def test_each_goalie_is_his_own_and_film_too_slow_gives_nothing(self) -> None:
        looks = [(200 * n, [OTHER, STANDS if n < 4 else DOWN]) for n in range(8)]
        found = fall(looks, 0.5)
        assert found is not None
        self.assertEqual(found[0], 3)  # The fall begins after his last stand.
        self.assertAlmostEqual(found[3], 0.2)
        # Only the far goalie, then only the near one: neither has fallen.
        self.assertIsNone(fall([(200 * n, [STANDS if n < 4 else OTHER]) for n in range(8)], 0.5))
        self.assertIsNone(
            plan([(t, t, b) for t, b in looks], [0, 500, 1000, 1500], 1000, (1920, 960), 800, 0, 1600)
        )


class StripPacketTests(unittest.TestCase):
    def setUp(self) -> None:
        self.scope = settings(
            {
                "level": "own",
                "kind": "game",
                "expectedSide": "away",
                "maxClips": 1,
                "openaiMicros": OPENAI_LIMIT + VERIFICATION_LIMIT,
                "numbers": [{"number": 23, "goalie": True}],
                "jerseyColors": {
                    "home": {"primary": "#880000", "secondary": "#ffffff"},
                    "away": {"primary": "#112244", "secondary": "#eeeeee"},
                },
            }
        )
        self.strip = _jpeg(jpeg(9, 840, 252), 0)

    def question(self, height: int, picture: Frame | None):
        views = [Frame(n * 0.5, _jpeg(jpeg(n, 1280, height), 0).jpeg, 1280, height) for n in range(8)]
        clip = {"id": "rink", "angle": "rink", "start": 0, "end": 4, "at": 1.5, "quality": 90}
        clip["closeups"] = True
        return packet(self.scope, clip, views, topics(), [], picture)

    def test_strip_follows_five_views_within_the_limit_and_is_sent_once(self) -> None:
        for height, before in ((720, 5), (640, 6)):
            plain, shown = self.question(height, None), self.question(height, self.strip)
            self.assertEqual((len(plain.frames), len(shown.frames)), (before, 5))
            self.assertLessEqual(shown.input_bound(), INPUT_LIMIT)
            self.assertLessEqual({f.at for f in shown.frames}, {f.at for f in plain.frames})
            self.assertIn("Last image, never", shown.prompt)
            self.assertNotIn("Last image", plain.prompt)
            for body in bodies(shown):
                images = [c for c in body["input"][0]["content"] if c["type"] == "input_image"]
                self.assertEqual(len(images), 6)
                self.assertIn(base64.b64encode(self.strip.jpeg).decode(), str(images[-1]))

    def test_the_readers_checks_come_before_the_strip(self) -> None:
        hint = ["x" * 40]
        with patch("reviewer.packet.checks", return_value=hint):
            for height in (720, 640):
                plain = self.question(height, None)
                self.assertIn(hint[0], plain.checks)
                for spare in (0, 100, 400):
                    with patch("reviewer.packet.INPUT_LIMIT", plain.input_bound() + spare):
                        shown = self.question(height, self.strip)
                        self.assertEqual(shown.checks, plain.checks)

    def test_a_view_with_a_check_is_not_given_up_for_the_strip(self) -> None:
        def six_only(scope, clip, actors, frames):
            return ["x" * 40] if len(frames) == 6 else []

        with patch("reviewer.packet.checks", side_effect=six_only):
            plain = self.question(640, None)
            self.assertTrue(plain.checks)
            self.assertEqual(self.question(640, self.strip), plain)

    def test_no_room_keeps_the_views(self) -> None:
        plain = self.question(720, None)
        with patch("reviewer.packet.INPUT_LIMIT", plain.input_bound()):
            self.assertEqual(self.question(720, self.strip), plain)


if __name__ == "__main__":
    unittest.main()
