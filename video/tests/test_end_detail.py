"""The native exposure must survive rendering without inheriting a jersey."""

from __future__ import annotations

import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import cv2 as cv
from test_end_selection import _window
from test_vision_evidence import player

from reviewer.frames import frames
from vision import _evidence
from vision.detail import Detail, review_detail
from vision.end_motion import EndScan
from vision.media import decode, probe
from vision.selection import Pick, _end_focus, select
from vision.tracking import Sample
from vision.windows import Proposal


def eight() -> Proposal:
    p = _window(0)
    for i, t in enumerate((1000, 2000, 4000), 5):
        p.frames.append(Sample(t * 1000, t, {1: player(90)}, {}, [], bytes([i]) * 576, False))
    p.frames.sort(key=lambda s: s.pts)
    p.source.restrict(0, 8)
    assert p.source.window
    p.source.window.pts.extend(round(i * 1_000_000 / 30) for i in range(240))
    return p


class EndDetailTests(unittest.TestCase):
    def setUp(self) -> None:
        self.enterContext(patch("socket.socket", side_effect=AssertionError("network")))

    def test_exact_clock_instead_of_a_nearby_frame(self) -> None:
        p = eight()
        self.assertEqual(review_detail(p, 5_200_000), Detail(5_200_000))
        self.assertEqual(review_detail(p, 4_666_667), Detail(4_666_667, 4_000_000))
        for instant in (-1, 0, 4_666_666, 7_800_000, 8_000_000):
            self.assertIsNone(review_detail(p, instant))
        p.frames.pop(1)
        self.assertEqual(review_detail(p, 4_666_667), Detail(4_666_667))

    def test_keep_conflicting_digits_and_before_and_after_of_primary(self) -> None:
        p = eight()
        for sample in p.frames:
            sample.players[1].number = "37" if sample.ms != 4000 else "7"
        self.assertIsNone(review_detail(p, 4_666_667))
        self.assertIsNone(p.labels(1, "number")[0])
        p.frames[4].players[1].number = None
        for sample in p.frames[:4]:
            sample.players[2] = sample.players.pop(1)
        self.assertIsNone(review_detail(p, 4_666_667))
        p.frames[-1].players.clear()
        p.frames[-2].players[1].number = None
        self.assertIsNone(review_detail(p, 4_666_667))

    def test_shorter_cut_must_not_lower_elapsed_coverage(self) -> None:
        pool = [_window(i) for i in range(24)]
        before = select(pool, 6, None)
        for p in pool:
            if p.token not in {r.item.token for r in before}:
                p.frames[-1].pts -= 2_000_000
                p.frames[-1].ms -= 2000
                p.frames[-2].pts -= 1_500_000
                p.frames[-2].ms -= 1500
                p.end_pts -= 2_000_000
                assert p.source.end_scan is not None
                p.source.end_scan.hints.append((p.frames[1].pts, 0.9))
        self.assertEqual(select(pool, 6, None), before)

    def test_seven_frame_approach_between_representative_views_reaches_review(self) -> None:
        root = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        media = root / "fixture.mp4"
        subprocess.run(
            [
                "ffmpeg",
                "-nostdin",
                "-v",
                "error",
                "-f",
                "lavfi",
                "-i",
                "testsrc2=size=640x320:rate=30:duration=8",
                "-vf",
                r"drawbox=w=96:h=64:c=black:t=fill,drawbox=w=96:h=64:c=white:t=fill:enable=eq(n\,140)",
                "-c:v",
                "libx264",
                "-preset",
                "ultrafast",
                "-video_track_timescale",
                "10000",
                "-threads",
                "2",
                str(media),
            ],
            check=True,
            timeout=30,
        )
        src = probe(0, {"path": str(media), "offset": 0, "angle": "rink"})
        src.restrict(0, 8)
        sampled = {pts for pts, _ in decode(src)}
        assert src.window and src.end_pts is not None
        p = eight()
        p.source = src
        p.end_pts = src.end_pts
        for s in p.frames:
            s.pts = src.window.pts[round(s.ms * 0.03)]
            self.assertIn(s.pts, sampled)
        p.frames[0].players[1].number = p.frames[2].players[1].number = "37"
        # A contradictory read at the nearest non-anchor timestamp must stay.
        p.frames[4].players[1].number = "7"
        before = p.evidence(None, True)
        mark = src.window.pts[140]
        self.assertNotIn(mark, sampled)
        instant = src.measured_us(mark)
        src.end_scan = EndScan()
        src.end_scan.hints.append((instant, 0.93))
        self.assertIsNotNone(_end_focus(p))
        detail = review_detail(p, instant)
        assert detail is not None
        self.assertNotEqual(detail.omit, p.frames[4].pts)
        out = root / "review"
        out.mkdir()
        clip = _evidence(Pick(p, 80, "ranked", detail), out, None, True)
        self.assertEqual(p.evidence(None, True), before)
        self.assertEqual(clip["at"], src.review_at(p.anchor.pts))
        self.assertEqual(clip["detailAt"], src.review_at(mark))
        self.assertEqual(len(frames(clip, root)), 8)
        stamps = {img["at"] for img in clip["frames"]}
        for img in clip["frames"]:
            shot = cv.imread(str(root / img["path"]), cv.IMREAD_GRAYSCALE)
            assert shot is not None
            self.assertEqual(shot[5:45, 5:55].mean() > 225, img["at"] == clip["detailAt"])
        for row in clip["tracks"]:
            self.assertIsNone(row["number"])
            self.assertEqual(row["numberEvidence"], [])
            self.assertTrue({o["at"] for o in row["observations"]} <= stamps - {clip["detailAt"]})
        self.assertEqual(clip["puckCandidates"], [])
