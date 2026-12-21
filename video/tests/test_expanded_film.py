"""Larger review samples still use the same eligibility and private replay windows."""

from __future__ import annotations

import subprocess
import unittest
from collections import Counter
from dataclasses import replace
from fractions import Fraction
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from zipfile import ZipFile

import vision
from processor import cache
from processor.contract import EXTRA, JobError
from processor.replay_plan import context_seconds
from processor.report import CLIP_FIELDS, timed_evidence
from reviewer.contract import LIMITS, Record, Scope
from vision.detection import Player
from vision.index import coverage
from vision.media import US, Source, media_env
from vision.selection import ScreenHint, select
from vision.tracking import Sample
from vision.windows import Proposal, propose


def _pool(count: int) -> tuple[list[Proposal], dict[int, ScreenHint]]:
    source = Source(0, Path("unused"), "rink", 0, count * 8000, 640, 360, Fraction(1, 5), 5, 0)
    source.restrict(0, count * 8)
    pool = []
    screen = {}
    for i in range(count):
        samples = []
        for j in range(40):
            t = i * 40 + j
            player = Player((60 + 8 * j, 90, 40, 100), (105, 143, 102), "home", None, 160)
            signature = sha256(str(t).encode()).digest()
            samples.append(
                Sample(t, source.at(t), {1: player}, {1: 0.08}, [], signature, False)
            )
        p = propose(source, samples, (i + 1) * 40)
        assert p is not None
        pool.append(p)
        screen[i] = ScreenHint(0 if i % 5 == 0 else 4, (8 * i + 4) * US, 0)
    return pool, screen


class ExpandedFilmTests(unittest.TestCase):
    def setUp(self) -> None:
        self.enterContext(patch("socket.socket", side_effect=AssertionError("offline")))
        self.root = Path(self.enterContext(TemporaryDirectory())).resolve()

    def test_screened_own_review_still_requires_quality_and_repeated_kit(self) -> None:
        self.assertEqual(LIMITS, {"own": 384, "medium": 80, "deep": 120})
        self.assertEqual(vision.MAX_CLIPS, LIMITS["own"])
        with self.assertRaisesRegex(vision.VisionError, "invalid_options"):
            vision.process([{}], self.root, {"maxClips": 385})

        pool, screen = _pool(390)
        pool[0].quality = 64
        for f in pool[1].frames:
            f.players[1].side = "away"
        for f in pool[2].frames[1:]:
            f.players[1].side = None
        pool[3].signature = pool[4].signature
        picks = select(pool, LIMITS["own"], "home", screen=screen)
        self.assertEqual(Counter(p.route for p in picks), {"audit": 58, "ranked": 326})
        self.assertEqual(len({p.item.signature for p in picks}), 384)
        self.assertTrue(all(p.item.start_ms >= 24_000 for p in picks))

    def test_extra_candidates_preserve_the_funded_prefix_and_scout_context(self) -> None:
        pool, screen = _pool(121)
        funded = LIMITS["medium"]
        picks = select(pool, funded + EXTRA, "home", review_limit=funded, screen=screen)
        self.assertEqual(picks[:funded], select(pool, funded, "home", screen=screen))
        self.assertEqual(len(picks), 120)
        self.assertEqual(len({p.item.token for p in picks}), 120)
        self.assertTrue(all(p.route == "ranked" for p in picks[funded:]))
        for level, count in (("medium", 80), ("deep", 120)):
            job = {"level": level, "kind": "game", "startsAt": 0, "endsAt": 14_400}
            # Distinct authorizations overlap by six seconds. No extra padding at scale.
            clips = [
                {"angle": "rink", "start": t, "at": t + 3, "end": t + 6}
                for t in range(60, 14_400, 120)
            ]
            self.assertEqual(context_seconds(job, clips[:count]), min(14_400, 120 * count + 6))
            with self.assertRaisesRegex(JobError, "invalid_clip"):
                context_seconds(job, [*clips[:count], clips[0]])

    def _cuts(self, count: int) -> list[Record]:
        # Fixed keyframes keep the segment boundaries at exact eight-second multiples.
        subprocess.run(
            [
                "ffmpeg",
                "-nostdin",
                "-v",
                "error",
                "-f",
                "lavfi",
                "-i",
                f"testsrc2=size=96x64:rate=1:duration={count * 8}",
                "-map",
                "0:v",
                "-threads:v",
                "1",
                "-c:v",
                "libx264",
                "-g",
                "8",
                "-sc_threshold",
                "0",
                "-bf",
                "0",
                "-f",
                "segment",
                "-segment_time",
                "8",
                "-reset_timestamps",
                "1",
                str(self.root / "%d.mp4"),
                "-map",
                "0:v",
                "-threads:v",
                "1",
                "-c:v",
                "mjpeg",
                "-start_number",
                "0",
                str(self.root / "%d.jpg"),
            ],
            env=media_env(),
            check=True,
        )
        candidates: list[Record] = []
        for i in range(count):
            key = f"cut-{i}"
            folder = self.root / key
            folder.mkdir()
            (self.root / f"{i}.mp4").rename(folder / "clip.mp4")
            times = list(range(i * 8, i * 8 + 8))
            frames = []
            for n, t in enumerate(times, 1):
                path = f"{key}/frame-{n}.jpg"
                (self.root / f"{t}.jpg").rename(self.root / path)
                frames.append({"at": t, "path": path})
            candidates.append(
                {
                    "id": key,
                    "inputIndex": 0,
                    "angle": "rink",
                    "start": times[0],
                    "at": times[4],
                    "end": times[-1] + 1,
                    "quality": 90,
                    "path": f"{key}/clip.mp4",
                    "frames": frames,
                    "tracks": [{"side": "home", "sideEvidence": times, "observations": frames}],
                }
            )

        return candidates

    def test_full_packet_round_trip_and_bounds(self) -> None:
        cuts = self._cuts(45)
        offered = cuts[5::11]
        candidates = [c for c in cuts if c not in offered]
        published = [{k: c[k] for k in CLIP_FIELDS} for c in offered]
        parts = [{"start": c["start"], "seconds": 8} for c in cuts]
        replay = {"version": 1, "seconds": 360, "parts": parts}
        sources = [0] * len(parts)
        pending = cache.retained_candidates(
            candidates, published, offered, replay, sources=sources
        )
        self.assertEqual(len(pending), 41)
        sources[candidates[39]["start"] // 8] = 1
        changed = cache.retained_candidates(
            candidates, published, offered, replay, sources=sources
        )
        self.assertEqual(changed, candidates[:39] + candidates[40:])

        colors = {"home": ("#ff0000", "#ffffff"), "away": ("#0000ff", "#ffffff")}
        scope = Scope("medium", "game", "home", colors, {})
        job = {"startsAt": 100, "endsAt": 460}
        report = coverage([(0, 360_000)], False, 360)
        packet = self.root / "packet"
        self.assertEqual(cache.CACHE_BYTES, 256 * 1024**2)
        self.assertEqual(cache.pack(packet, self.root, job, scope, report, pending), 40)
        with ZipFile(packet) as archive:
            self.assertEqual(len(archive.infolist()), 361)
        target = self.root / "restored"
        target.mkdir()
        deep = replace(scope, level="deep")
        with self.assertRaisesRegex(JobError, "invalid_cache"):
            cache.unpack(packet, target, {**job, "endsAt": 461}, deep)
        with (
            patch.object(cache, "CACHE_BYTES", packet.stat().st_size - 1),
            self.assertRaisesRegex(JobError, "invalid_cache"),
        ):
            cache.unpack(packet, target, job, deep)
        _, restored = cache.unpack(packet, target, job, deep)
        self.assertEqual([c["id"] for c in restored], [c["id"] for c in pending[:40]])
        for before, after in zip(pending[:40], restored, strict=True):
            self.assertTrue(timed_evidence(after))
            for a, b in zip(
                [before, *before["frames"]], [after, *after["frames"]], strict=True
            ):
                self.assertEqual(a["at"], b["at"])
                self.assertEqual(
                    (self.root / a["path"]).read_bytes(), (target / b["path"]).read_bytes()
                )
        with ZipFile(packet, "a") as archive:
            archive.writestr("clip-40", b"unexpected")
        with (
            patch("processor.cache.ZipFile", side_effect=AssertionError("unchecked directory")),
            self.assertRaisesRegex(JobError, "invalid_cache"),
        ):
            cache.unpack(packet, target, job, deep)
