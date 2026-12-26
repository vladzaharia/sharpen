"""The strip of small looks at a goalie's net, on drawn moments."""

from __future__ import annotations

import base64
import tempfile
import unittest
from dataclasses import replace
from pathlib import Path
from unittest.mock import patch

import cv2 as cv
import numpy as np
import test_closeup_render as drawn
import vision
from reviewer.contract import settings, topics
from reviewer.frames import Frame, _jpeg, strip
from reviewer.packet import INPUT_LIMIT, packet
from reviewer.providers import OPENAI_LIMIT, VERIFICATION_LIMIT, _requests
from test_reviewer import jpeg
from vision.selection import Pick
from vision.strip import fall, plan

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
        times = (0.5, 0.7, 0.8, 1.0, 1.1, 1.3, 1.4, 1.6, 1.7, 1.9)  # About 1.2, the last stand.
        for n, t in enumerate(times):
            row = image[n // 5 * 126 + 36, n % 5 * 168 : n % 5 * 168 + 168].astype(np.int16)
            red = np.flatnonzero(row[:, 2] - row[:, 0] > 100)
            self.assertGreater(red.size, 0, f"Look {n}")
            centre = (3 * (156 + 50 * t) - 384) * 168 / 576
            self.assertAlmostEqual((int(red[0]) + int(red[-1]) + 1) / 2, centre, delta=3)
        picture = strip(clip, self.root)
        assert picture is not None
        self.assertEqual((picture.width, picture.height), (840, 252))

    def test_each_goalie_is_his_own_and_film_too_slow_gives_nothing(self) -> None:
        looks = [(200 * n, [OTHER, STANDS if n < 4 else DOWN]) for n in range(8)]
        found = fall(looks)
        assert found is not None
        self.assertEqual(found[0], 3)  # The fall begins after his last stand.
        self.assertAlmostEqual(found[3], 0.2)
        # Only the far goalie, then only the near one: neither has fallen.
        self.assertIsNone(fall([(200 * n, [STANDS if n < 4 else OTHER]) for n in range(8)]))
        self.assertIsNone(
            plan([(t, t, b) for t, b in looks], [0, 500, 1000, 1500], 1000, (1920, 960), 800, 1600)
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
            self.assertIn("Last image is not a frame", shown.prompt)
            self.assertNotIn("Last image", plain.prompt)
            for body in _requests(shown):
                images = [c for c in body["input"][0]["content"] if c["type"] == "input_image"]
                self.assertEqual(len(images), 6)
                self.assertIn(base64.b64encode(self.strip.jpeg).decode(), str(images[-1]))

    def test_no_room_keeps_the_views(self) -> None:
        plain = self.question(720, None)
        with patch("reviewer.packet.INPUT_LIMIT", plain.input_bound()):
            self.assertEqual(self.question(720, self.strip), plain)


if __name__ == "__main__":
    unittest.main()
