"""Synthetic replay observations must never become review evidence."""

from __future__ import annotations

import json
import unittest
from copy import deepcopy
from fractions import Fraction
from pathlib import Path
from unittest.mock import Mock, patch

import numpy as np

import vision
from vision.contacts import Contact
from vision.detection import Detector, Player, dark_points
from vision.end_motion import EndScan
from vision.media import Record, Source
from vision.tracking import scan
from vision.windows import propose
from vision.shape import Shape


def _source() -> Source:
    src = Source(2, Path("unused"), "rink", 123, 2600, 160, 80, Fraction(1, 1000), 30, 0)
    src.panorama = Shape((160, 80))
    src.restrict(0.123456, 3)
    src.replay_tracking = True
    return src


class SkaterScopeTests(unittest.TestCase):
    def setUp(self) -> None:
        self.enterContext(patch("socket.socket", side_effect=AssertionError("offline")))

    def test_process_grants_only_marked_scheduled_own_rink_panoramas(self) -> None:
        # Exercise the real probe. 284x160 is marked, but no wider than a phone film.
        def metadata(width: int) -> bytes:
            stream = {
                "width": width,
                "height": 160,
                "time_base": "1/30",
                "avg_frame_rate": "30",
            }
            return json.dumps({"streams": [stream], "format": {"duration": 4}}).encode()

        raw: Record = {"path": "unused", "angle": "rink", "offset": 0}
        pano = dict(raw, panorama=True)
        inputs = [raw, pano, dict(raw, panorama=False), pano, dict(pano, angle="goalie")]
        streams = [metadata(w) for w in (320, 320, 320, 284, 320)]
        self.enterContext(patch("vision.media._local_file", return_value=Path("unused")))
        own: Record = {"level": "own", "kind": "game", "gameSeconds": 3}
        roles = [{"number": 37, "goalie": False}, {"number": 0, "goalie": True}]
        for opts, observer, allowed in (
            (own, True, [1]),
            (dict(own, panorama=True, numbers=roles, expectedSide="away"), True, [0, 1]),
            (dict(own, level="quick", numbers=roles), True, []),
            (dict(own, kind="playoff"), True, [1]),
            (dict(own, kind="scrimmage"), True, [1]),
            (dict(own, kind="practice", numbers=roles), True, []),
            (dict(own, kind="other"), True, []),
            (dict(own, level="medium"), True, []),
            (dict(own, level="deep"), True, []),
            ({"kind": "game", "gameSeconds": 3}, True, []),
            ({"level": "own", "gameSeconds": 3}, True, []),
            ({"kind": "game", "level": "own"}, True, []),
            (own, False, []),
        ):
            with (
                self.subTest(options=opts, observer=observer),
                patch("vision.media._run", side_effect=streams),
                patch("vision.collect", return_value=({"intervals": []}, [])) as collect,
            ):
                callback = Mock() if observer else None
                vision.process(inputs, "unused", dict(opts, maxClips=1), observe=callback)
                sources = collect.call_args.args[0]
                self.assertEqual([s.index for s in sources if s.replay_tracking], allowed)
                self.assertIs(collect.call_args.args[3], callback)

    def test_scan_rechecks_scope_and_preserves_legacy_rink_rows(self) -> None:
        image = np.full((80, 160, 3), 200, np.uint8)
        player = Player((20, 16, 10, 28), (50, 60, 70), None, "37", 100, (480, 384, 240, 672))
        for missing in ("grant", "panorama", "rink", "window", "observer", "net", None):
            src = _source()
            src.replay_tracking = missing != "grant"
            if missing == "grant":
                src.end_scan = EndScan()  # End views cannot grant replay tracking.
            if missing == "panorama":
                src.panorama = None
            if missing == "rink":
                src.angle = "goalie"
            if missing == "window":
                src.window = None
            detector = Mock(spec=Detector, net=None if missing == "net" else object())
            detector.players.return_value = [player]
            observe = Mock()
            with (
                self.subTest(missing=missing),
                patch("vision.tracking.decode", return_value=((t, image) for t in [0])),
                patch("vision.tracking.panorama.players", return_value=[player]),
                patch(
                    "vision.contacts.collect", return_value=([player], [player], [])
                ) as contacts,
                patch("vision.tracking.ReplayTracker", autospec=True) as replay,
            ):
                samples = list(
                    scan(src, detector, None, None if missing == "observer" else observe)
                )
                self.assertEqual(samples[0].players, {1: player})
                if missing is None:
                    # A measured empty contact list still reaches replay, once.
                    replay.assert_called_once_with(src, observe)
                    replay.return_value.add.assert_called_once()
                    observe.assert_not_called()
                    continue
                contacts.assert_not_called()
                replay.assert_not_called()
                if missing in ("observer", "rink"):
                    observe.assert_not_called()
                else:
                    observe.assert_called_once_with(
                        2, 0.123456, [[1, 480, 384, 240, 672]], False
                    )

    def test_replay_only_contacts_and_numbers_leave_review_and_pucks_unchanged(self) -> None:
        src = _source()
        src.panorama = Shape((320, 160))
        src.end_scan = EndScan()
        src.gaps[2400] = 2300
        detector = Mock(spec=Detector, net=object())
        post = Player((70, 30, 5, 22), (80, 80, 80), None, None, 10)
        extra = Contact((188, 60, 24, 50), 0.1, False, False)
        frames = []
        players = []
        for i in range(13):
            image = np.full((80, 160, 3), 185 + i, np.uint8)
            image[42:45, 90 + i * 3 : 93 + i * 3] = 10
            frames.append((200 * i, image.repeat(2, axis=0).repeat(2, axis=1)))
            players.append(Player((16 + 2 * i, 20, 12, 30), (40, 50, 60), None, None, 120))

        # Repeated replay hints cannot turn a lone review reading into a number.
        players[0].number = "37"
        raw = [[post, p] for p in players]
        filtered = [[p] for p in players]
        candidates = [
            (boxes, visible, [extra]) for boxes, visible in zip(raw, filtered, strict=True)
        ]
        with (
            patch("vision.tracking.decode", side_effect=lambda _: (f for f in frames)),
            patch("vision.tracking.panorama.players", side_effect=raw * 2) as legacy,
            patch("vision.tracking.Uprights.filter", side_effect=filtered * 2),
            patch("vision.contacts.collect", side_effect=candidates),
            patch("vision.tracking.dark_points", wraps=dark_points) as masks,
            patch("vision.tracking.ReplayTracker", autospec=True) as replay,
            patch("vision.crew.size", return_value=1),  # Nothing of this is in a helper.
        ):
            baseline = deepcopy(list(scan(src, detector, None)))
            masks.reset_mock()
            replay.assert_not_called()
            self.assertTrue(any(s.pucks for s in baseline))
            original = propose(src, baseline[:-1], 2300)
            assert original is not None
            observe = Mock()
            tracker = replay.return_value
            # Deliberately collide with the primary review track ID.
            tracker.add.side_effect = lambda _im, _gray, _c, _p, at, cut, _told: observe(
                src.index, at, [[1, 480, 384, 240, 672, 1, 1, 37, 2]], cut
            )
            actual = list(scan(src, detector, None, observe))
            replay.assert_called_once_with(src, observe)
            self.assertEqual(legacy.call_count, len(frames))
            tracker.finish.assert_called_once_with()
            self.assertEqual(tracker.add.call_count, len(frames))
            self.assertEqual(observe.call_count, len(frames))
            self.assertEqual(actual, baseline)
            self.assertTrue(actual[-1].cut)
            for i, call in enumerate(tracker.add.call_args_list):
                p = players[i]
                self.assertIs(call.args[0], frames[i][1])
                self.assertEqual(call.args[1].shape, (80, 160))
                self.assertEqual(
                    call.args[2:], ([extra], [p], src.observed_at(i * 200), i == 12, None)
                )
                self.assertEqual(masks.call_args_list[i].args[1], [post.box, p.box])

        window = propose(src, actual[:-1], 2300)
        assert window is not None
        evidence = window.evidence(None, True)
        self.assertEqual(evidence, original.evidence(None, True))
        (track,) = evidence
        self.assertEqual(track["id"], "t3-1")
        self.assertIsNone(track["number"])
        self.assertEqual(track["numberEvidence"], [])
