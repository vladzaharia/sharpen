"""Generated local masters with both verified Pano and ordinary rink periods."""

from __future__ import annotations

import json
import tempfile
from pathlib import Path
from typing import Any
from unittest.mock import Mock, patch

from processor.director import DEFAULT_LENS, Observation, direct_replay
from processor.job import execute
from processor.replay_delivery import cameras, deliver
from reviewer.contract import Record
from test_camera_director import group, manifest
from test_panorama import _movie
from test_processor import FEED, START, Offline, request
from test_replay_encoder import clip, decode, feed, job, synthetic


class MixedDeliveryTests(Offline):
    def setUp(self) -> None:
        super().setUp()
        self.enterContext(patch("socket.socket", side_effect=AssertionError("network")))
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.dest = self.root / "out" / "replay"

    def own(self, kind: str) -> tuple[Record, Record]:
        raw = self.root / "raw"
        raw.mkdir()
        # One Pano source pauses for four seconds. A marked but 16:9 source fills the gap.
        _movie(self.root / "pano.mp4", size="640:320", count=40, gap=True)
        (self.root / "pano.mp4").rename(raw / "0")
        (raw / "1").write_bytes(self.film)
        feeds = [
            {**FEED, "seconds": 8, "panorama": True},
            {**FEED, "offset": 1.6, "panorama": True},
        ]
        work = request(
            kind=kind, archiveFirst=True, feeds=feeds, endsAt=START + 8, jerseyColors=None
        )
        gate = Mock()
        result = execute(self.root, work, gate)
        master = manifest((0, 1.6), (1.6, 4), (5.6, 2.4))
        # The reader keeps the actual object until publication, including its nested parts.
        gate.master_ready.assert_called_once_with(master, 0)
        return result, master

    def test_scrimmage_only_maps_verified_parts_and_preserves_the_early_master(self) -> None:
        result, expected = self.own("scrimmage")
        self.assertEqual(result["state"], "complete", result)
        expected["lens"] = list(DEFAULT_LENS)
        expected["parts"][1]["plain"] = True
        self.assertEqual(result["replay"], expected)
        self.assertIs(result["replay"]["parts"][1]["plain"], True)
        self.assertEqual(
            {p.name for p in self.dest.iterdir()},
            {"0.mp4", "1.mp4", "2.mp4", "0.json", "2.json"},
        )
        ids = []
        for part, count in ((0, 8), (2, 12)):
            ticks = json.loads((self.dest / f"{part}.json").read_bytes())
            self.assertEqual(len(ticks), count)
            self.assertTrue(all(s[7] == s[9] == 0 for s in ticks[0][4]))
            self.assertTrue(any(s[9] for t in ticks for s in t[4] or []))
            ids.append({s[0] for t in ticks for s in t[4] or []})
        self.assertTrue(ids[0].isdisjoint(ids[1]))

    def test_map_failure_leaves_only_the_unchanged_game_master(self) -> None:
        staged = []

        def interrupt(
            index: Record, rows: list[Observation], dest: Path, *, pano: bool, **said: Any
        ) -> None:
            direct_replay(index, rows, dest, pano=pano, **said)
            staged.extend(sorted(p.name for p in dest.glob("*.json")))
            raise OSError("interrupted")

        with patch("processor.replay_delivery.direct_replay", side_effect=interrupt):
            result, master = self.own("game")
        self.assertEqual(staged, ["0.json", "2.json"])
        self.assertEqual(result["state"], "failed", result)
        self.assertEqual(result["replay"], master)
        self.assertEqual({p.name for p in self.dest.iterdir()}, {"0.mp4", "1.mp4", "2.mp4"})
        self.review.assert_not_called()

    def test_scouting_maps_only_retained_pano_exposures_at_their_original_indices(self) -> None:
        # Even a 2:1 upload is flat without explicit projection provenance.
        flat = synthetic(self.root / "flat.mp4", 700, "5")
        pano = synthetic(self.root / "pano.mp4", 30, "5", first=1000)
        inputs = [feed(flat), feed(pano, 4), feed(pano, 127)]
        work = job(140, "medium", feeds=[{}, {"panorama": True}, {"panorama": True}])
        whole, verified = cameras(work, inputs)
        self.assertEqual((whole, verified), ({1, 2}, {1, 2}))
        rows: list[Observation] = [
            (source, i / 5, group(500 * (source + 1) + i), False)
            for source in range(3)
            for i in range(700)
        ]
        # The overlapping grants are [5,129) and [8,132). Keep both internal cuts.
        index, sources = deliver(
            inputs, work, [clip(65, 69), clip(68, 72)], self.dest, verified, rows
        )
        assert index is not None
        self.assertEqual(index["lens"], list(DEFAULT_LENS))
        self.assertEqual(sources, [1, 1, *([0] * 6), 2, 2])
        frames = []
        for i, (part, source) in enumerate(zip(index["parts"], sources, strict=True)):
            pixels = decode(self.dest / f"{i}.mp4")
            frames.extend(pixels)
            path = self.dest / f"{i}.json"
            if source == 0:
                self.assertIs(part["plain"], True)
                self.assertFalse(path.exists())
                continue
            self.assertEqual(set(part), {"start", "seconds"})
            ticks = json.loads(path.read_bytes())
            for j, tick in enumerate(ticks):
                spot = tick[4][0]
                self.assertEqual(spot[1], 500 * (source + 1) + round(part["start"] * 5) + j + 24)
                self.assertEqual(spot[9], int(j > 0))
            self.assertEqual(len(ticks), len(pixels))
        self.assertEqual(frames, [*range(1005, 1030), *range(50, 635), *range(1000, 1025)])

    def test_verified_input_outside_grant_does_not_change_flat_only_delivery(self) -> None:
        film = synthetic(self.root / "film.mp4", 20, "5")
        inputs = [feed(film), feed(film, 65)]
        work = job(100, "deep", feeds=[{}, {"panorama": True}])
        index, sources = deliver(inputs, work, [clip(1, 3)], self.dest, cameras(work, inputs)[1], [])
        self.assertEqual(
            index, {"version": 1, "seconds": 100, "parts": [{"start": 0, "seconds": 4}]}
        )
        self.assertEqual(sources, [0])
        self.assertEqual([p.name for p in self.dest.iterdir()], ["0.mp4"])

    def test_leading_and_trailing_flat_parts_leave_a_blank_pano_map_at_its_file_index(self) -> None:
        film = synthetic(self.root / "film.mp4", 20, "5")
        pano = synthetic(self.root / "pano.mp4", 6, "5")
        inputs = [feed(film), feed(pano, 1)]
        work = job(4, feeds=[{}, {"panorama": True}])
        index, sources = deliver(inputs, work, [], self.dest, cameras(work, inputs)[1], [])
        expected = manifest((0, 1), (1, 1.2), (2.2, 1.8))
        expected["lens"] = list(DEFAULT_LENS)
        for i in (0, 2):
            expected["parts"][i]["plain"] = True
        self.assertEqual(index, expected)
        self.assertEqual(sources, [0, 1, 0])
        self.assertEqual([p.name for p in self.dest.glob("*.json")], ["1.json"])
        ticks = json.loads((self.dest / "1.json").read_bytes())
        self.assertEqual([t[3:] for t in ticks], [[0, None]] * 6)

    def test_only_literal_true_marks_a_flat_part(self) -> None:
        for value in (False, 1, None, "true"):
            index = manifest((0, 1), (1, 1))
            index["parts"][0]["plain"] = value
            with self.subTest(value=value), self.assertRaisesRegex(ValueError, "invalid_replay"):
                direct_replay(index, [], self.dest, pano=True)
            self.assertNotIn("lens", index)
        self.assertFalse(self.dest.exists())

    def test_even_a_sub_tick_flat_cut_breaks_tracking_and_smoothing_in_both_directions(
        self,
    ) -> None:
        # A repeated source and track key, with only 200 ms between good measurements.
        before: list[Observation] = [
            (0, 0.05 + i / 5, group(480 + 40 * i), False) for i in range(5)
        ]
        after: list[Observation] = [(0, 1.05 + i / 5, group(680 + 40 * i), False) for i in range(5)]

        def maps(rows: list[Observation]) -> tuple[bytes, bytes]:
            index = manifest((0, 1), (1, 0.05), (1.05, 1))
            index["parts"][1]["plain"] = True
            direct_replay(index, rows, self.dest, pano=True)
            self.assertFalse((self.dest / "1.json").exists())
            return (self.dest / "0.json").read_bytes(), (self.dest / "2.json").read_bytes()

        left, right = maps(before + [(1, 1, group(3100), False)] + after)
        self.assertEqual(left, maps(before)[0])
        self.assertEqual(right, maps(after)[1])
        first = json.loads(right)[0][4]
        self.assertTrue(all(s[7] == s[9] == 0 for s in first))
        self.assertTrue({s[0] for s in json.loads(left)[-1][4]}.isdisjoint(s[0] for s in first))
