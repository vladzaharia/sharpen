"""A Medium screening hint can only nominate a still already retained for Deep."""

from __future__ import annotations

import json
import math
import tempfile
import unittest
from dataclasses import replace
from pathlib import Path
from unittest.mock import patch
from zipfile import ZipFile

from test_anonymous_anchors import COLORS
from test_retained_cache import manifest, proposal, publication
from test_reviewer import jpeg

from processor import cache
from processor.contract import JobError
from processor.report import CLIP_FIELDS, coverage, timed_evidence
from reviewer.contract import Record, Scope, topics
from reviewer.evidence import tracks
from reviewer.frames import frames
from reviewer.packet import INPUT_LIMIT, packet
from vision.index import coverage as scan


class CacheFocusTests(unittest.TestCase):
    def setUp(self) -> None:
        self.enterContext(patch("socket.socket", side_effect=AssertionError("offline")))
        # test_processor_cache exercises real movie validation. Keep the actual JPEG checks.
        self.enterContext(patch("processor.cache._check_movie"))
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.job: Record = {"startsAt": 100, "endsAt": 400}
        self.medium = Scope("medium", "game", "home", COLORS, {})
        self.deep = replace(self.medium, level="deep")
        self.report = coverage(scan([(0, 300_000)], True, 1500), self.job)
        self.times = [0, 1, 2, 3, 4, 5, 6.123456, 7]
        folder = self.root / "extra"
        folder.mkdir()
        (folder / "clip.mp4").write_bytes(b"movie")
        stills = []
        for i, at in enumerate(self.times):
            name = f"extra/frame-{i + 1}.jpg"
            (self.root / name).write_bytes(jpeg(i, 1280, 720))
            stills.append({"at": at, "path": name})
        kit = {"side": "home", "sideEvidence": [1, 3], "observations": [{"at": 1}, {"at": 3}]}
        self.clip: Record = {
            "id": "extra",
            "inputIndex": 0,
            "angle": "rink",
            "start": 0,
            "end": 8,
            "at": 4,
            "path": "extra/clip.mp4",
            "frames": stills,
            "tracks": [kit],
            "quality": 85,
            "route": "ranked",
            "score": 92,
        }

    def pack(self, **changes: object) -> dict[str, bytes]:
        path = self.root / "packet"
        clip = dict(self.clip, **changes)
        count = cache.pack(path, self.root, self.job, self.medium, self.report, [clip])
        self.assertEqual(count, 1)
        with ZipFile(path) as archive:
            result = {k: archive.read(k) for k in archive.namelist()}
        path.unlink()
        return result

    def unpack(self, files: dict[str, bytes]) -> tuple[Record, Path]:
        root = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        path = root / "packet"
        with ZipFile(path, "x") as archive:
            for name, data in files.items():
                archive.writestr(name, data)
        report, (clip,) = cache.unpack(path, root, self.job, self.deep)
        self.assertEqual(report, self.report)
        self.assertTrue(timed_evidence(clip))
        return clip, root

    def test_only_an_ordinal_round_trips_including_zero_and_fractional_times(self) -> None:
        old = self.pack()
        legacy, _ = self.unpack(old)
        self.assertNotIn("screenAt", legacy)
        self.assertNotIn("route", legacy)
        for index in (0, 4, 6, 7):
            at = self.times[index]
            with self.subTest(at=at):
                files = self.pack(screenAt=at)
                clip, root = self.unpack(files)
                self.assertEqual(clip, dict(legacy, route="ranked", screenAt=at))
                data = json.loads(files["manifest"])
                row = data["clips"][0]
                self.assertEqual(
                    set(row), {*CLIP_FIELDS, "quality", "times", "kits", "rankedFrame"}
                )
                self.assertIs(type(row["rankedFrame"]), int)
                self.assertEqual(row.pop("rankedFrame"), index)
                self.assertEqual(data, json.loads(old["manifest"]))
                self.assertEqual(files, dict(old, manifest=files["manifest"]))
                # A zero-review upgrade repacks these same candidates.
                path = root / "again"
                self.assertEqual(
                    cache.pack(path, root, self.job, self.deep, self.report, [clip]), 1
                )
                with ZipFile(path) as again:
                    self.assertEqual({k: again.read(k) for k in again.namelist()}, files)

    def test_invalid_or_unranked_nomination_keeps_the_legacy_packet(self) -> None:
        original = self.pack()
        bad: object
        for bad in (
            None,
            True,
            False,
            "1",
            [],
            {},
            math.nan,
            math.inf,
            -1,
            8,
            6,
            math.nextafter(self.times[6], 7),
        ):
            with self.subTest(value=bad):
                self.assertEqual(self.pack(screenAt=bad), original)
        for route in ("audit", "other", None):
            self.assertEqual(self.pack(screenAt=1, route=route), original)
        del self.clip["route"]
        self.assertEqual(self.pack(screenAt=1, rankedFrame=1), original)

    def test_untrusted_hint_cannot_change_the_measured_views_or_bypass_validation(self) -> None:
        files = self.pack()
        original, _ = self.unpack(files)
        data = json.loads(files["manifest"])
        row = data["clips"][0]
        bad: object
        for bad in (True, False, -1, 8, 1.0, "6", None, [], {}):
            with self.subTest(value=bad):
                row["rankedFrame"] = bad
                clip, _ = self.unpack(dict(files, manifest=json.dumps(data).encode()))
                self.assertEqual(clip, original)
        del row["rankedFrame"]
        row.update(screenAt=1, route="ranked", score=100, frames=[])
        clip, _ = self.unpack(dict(files, manifest=json.dumps(data).encode()))
        self.assertEqual(clip, original)
        self.assertEqual(self.pack(rankedFrame=6), files)
        files = self.pack(screenAt=self.times[6])
        data = json.loads(files["manifest"])
        for bad in (5, 8, True):
            data["clips"][0]["times"][6] = bad
            with self.assertRaisesRegex(JobError, "invalid_cache"):
                self.unpack(dict(files, manifest=json.dumps(data).encode()))

    def test_short_cut_cannot_nominate_a_still_from_a_longer_candidate(self) -> None:
        short = [self.clip["frames"][i] for i in (0, 1, 3, 4, 7)]
        files = self.pack(frames=short)
        self.assertEqual(self.pack(frames=short, screenAt=self.times[6]), files)
        original, _ = self.unpack(files)
        data = json.loads(files["manifest"])
        data["clips"][0]["rankedFrame"] = 6
        clip, _ = self.unpack(dict(files, manifest=json.dumps(data).encode()))
        self.assertEqual(clip, original)

    def test_focus_never_grants_retention_or_replaces_required_kit_evidence(self) -> None:
        focused = dict(self.clip, screenAt=self.times[6])
        offered = proposal("published", 10)
        args = ([focused], [publication(offered)], [offered], manifest((0, 16)))
        self.assertEqual(cache.retained_candidates(*args, sources=[1]), [])
        self.assertEqual(cache.retained_candidates(*args, sources=[0]), [focused])
        self.assertEqual(
            cache.pack(
                self.root / "empty",
                self.root,
                self.job,
                self.medium,
                self.report,
                [dict(focused, tracks=[])],
            ),
            0,
        )
        clip, root = self.unpack(self.pack(screenAt=self.times[6]))
        stills = frames(clip, root)
        actors = tracks(clip, self.deep)
        result = packet(self.deep, clip, stills, topics(), actors)
        # The compact scouting packet also fits the adjacent frame at 2s.
        # Retain both kit pairs and the ranked view within the same input bound.
        self.assertEqual([f.at for f in result.frames], [0, 1, 2, 3, 4, self.times[6], 7])
        self.assertLessEqual(result.input_bound(), INPUT_LIMIT)
        plain = packet(self.deep, self.clip, result.frames, topics(), actors)
        self.assertEqual(result, plain)
