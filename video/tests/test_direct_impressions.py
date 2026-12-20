"""Independent shirt observations for coaching, separate from replay associations."""

from __future__ import annotations

import json
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from test_skater_scope import _source

import vision
from vision.detection import Player
from vision.media import Record
from vision.sweater import Color
from vision.tracking import Sample, Tracker
from vision.windows import Proposal


def _shirt(stamp: int, color: int = Color.BLUE, ink: bool = False) -> Player:
    # Hold geometry, torso swatch and digit fixed even when the measured kit changes.
    return Player(
        (24, 12, 20, 42), (120, 128, 128), None, "0", 100, sweater=color, stamp=stamp, ink=ink
    )


def _window(*players: Player | None) -> Proposal:
    source = _source()
    source.review_prints = source.review_sweaters = True
    frames = []
    for i, player in enumerate(players):
        pts = 200 * i
        # The rink changes in every picture, including when a shirt crop repeats.
        boxes = {} if player is None else {1: player}
        frames.append(Sample(pts, source.at(pts), boxes, {}, [], bytes([i]), False))
    return Proposal(source, 200 * len(frames), frames[1], frames, [1], 90, b"", "synthetic")


class DirectImpressions(unittest.TestCase):
    def setUp(self) -> None:
        self.enterContext(patch("socket.socket", side_effect=AssertionError("offline")))

    def test_process_requires_own_window_explicit_roster_and_verified_rink_panorama(
        self,
    ) -> None:
        self.assertFalse(_source().review_prints)
        raw: Record = {"path": "unused", "angle": "rink", "offset": 0}
        pano = dict(raw, panorama=True)
        inputs = [raw, pano, dict(raw, panorama=False), pano, dict(pano, angle="goalie")]
        # Like test_skater_scope, probe native geometry before rounding 321 down to 320.
        streams = []
        for width in (320, 320, 320, 321, 320):
            stream = {
                "width": width,
                "height": 160,
                "time_base": "1/30",
                "avg_frame_rate": "30",
            }
            streams.append(
                json.dumps({"streams": [stream], "format": {"duration": 4}}).encode()
            )
        self.enterContext(patch("vision.media._local_file", return_value=Path("unused")))
        palette = {
            "home": {"primary": "#1414b4", "secondary": "#ffffff"},
            "away": {"primary": "#ef2211", "secondary": "#ffffff"},
        }
        zero = {"number": 0, "goalie": False}
        blue = dict(zero, color=int(Color.BLUE))
        own: Record = {"level": "own", "gameSeconds": 3, "maxClips": 1}
        game = dict(own, kind="game", numbers=[zero], jerseyColors=palette)
        session = dict(own, kind="scrimmage", numbers=[blue])
        cases: list[tuple[Record, list[int]]] = [
            (game, [1]),
            (dict(game, kind="playoff", expectedSide="away", panorama=True), [0, 1]),
            (session, [1]),
            (dict(session, kind="practice"), [1]),
            (dict(session, numbers=[blue, dict(zero, color=int(Color.RED))]), [1]),
            (dict(game, kind="other"), []),
            # A scheduled, empty roster still needs anonymous film context.
            (dict(game, numbers=[]), [1]),
            (dict(session, numbers=[]), [1]),
            (dict(session, kind="practice", numbers=[]), [1]),
            (dict(game, numbers=[], jerseyColors=None), []),
            (dict(game, numbers=[], level="medium"), []),
            (dict(session, numbers=[], level="deep"), []),
            (dict(game, numbers=[zero, zero]), []),
            (dict(game, jerseyColors=None, expectedSide="home"), []),
            (dict(game, kind="practice"), []),
            (dict(session, numbers=[zero]), []),
            (dict(session, numbers=[blue, blue]), []),
        ]
        for options in (game, session):
            for key in ("level", "gameSeconds", "kind", "numbers"):
                cases.append(({k: v for k, v in options.items() if k != key}, []))
            for level in ("quick", "medium", "deep"):
                cases.append((dict(options, level=level), []))
        for color in (0, True, len(Color)):
            cases.append((dict(session, numbers=[dict(zero, color=color)]), []))

        for opts, allowed in cases:
            for observe in (None, Mock()):
                with (
                    self.subTest(options=opts, observer=observe is not None),
                    patch("vision.media._run", side_effect=streams),
                    patch("vision.collect", return_value=({"intervals": []}, [])) as collect,
                ):
                    vision.process(inputs, "unused", opts, observe=observe)
                    sources = collect.call_args.args[0]
                    self.assertEqual([s.index for s in sources if s.review_prints], allowed)
                    self.assertIs(collect.call_args.args[4], observe)

    def test_repeated_crop_cannot_supply_two_separated_readings(self) -> None:
        for stamp in (0, 45):
            for middle in (None, _shirt(stamp), _shirt(7)):
                with self.subTest(stamp=stamp, middle=middle):
                    # A-B-A has two distinct crops but they are only 200 ms apart.
                    item = _window(_shirt(stamp), middle, _shirt(stamp))
                    self.assertEqual(item.labels(1, "number"), (None, []))
                    self.assertIsNone(item.focus_print(1))
                    (track,) = item.evidence(None, True)
                    self.assertIsNone(track["number"])
                    self.assertEqual(track["numberEvidence"], [])
                    self.assertNotIn("sweater", track)
                    self.assertNotIn("sweaterEvidence", track)

    def test_independent_digits_do_not_validate_a_repeated_kit_crop(self) -> None:
        item = _window(_shirt(0), None, _shirt(0), None, _shirt(7, Color.UNKNOWN))
        (track,) = item.evidence(None, True)
        self.assertEqual(track["number"], "0")
        self.assertEqual(track["numberEvidence"], [0.123456, 0.923456])
        self.assertNotIn("sweater", track)
        self.assertNotIn("sweaterEvidence", track)
        self.assertIsNone(item.focus_print(1))

    def test_ink_disagreement_vetoes_even_matching_endpoints(self) -> None:
        for ink in (False, True):
            with self.subTest(ink=ink):
                item = _window(_shirt(0, ink=ink), _shirt(1, ink=not ink), _shirt(2, ink=ink))
                self.assertEqual(item.labels(1, "number"), (None, []))
                self.assertIsNone(item.focus_print(1))

    def test_cite_only_measured_boxes_and_joint_prints_without_exposing_raw_features(
        self,
    ) -> None:
        for ink in (False, True):
            with self.subTest(ink=ink):
                unreadable = _shirt(5, ink=ink)
                unreadable.number = None
                item = _window(
                    _shirt(0, ink=ink),
                    unreadable,
                    _shirt(1, ink=ink),
                    None,
                    _shirt(2, Color.UNKNOWN, ink),
                )
                (track,) = item.evidence(None, False)
                self.assertEqual(
                    [o["at"] for o in track["observations"]],
                    [0.123456, 0.323456, 0.523456, 0.923456],
                )
                self.assertEqual(track["number"], "0")
                self.assertEqual(track["numberEvidence"], [0.123456, 0.523456, 0.923456])
                self.assertEqual(track["sweater"], Color.BLUE)
                self.assertEqual(track["sweaterEvidence"], [0.123456, 0.523456])
                self.assertEqual(item.focus_print(1), "0@9")
                self.assertIsNone(track["side"])
                self.assertEqual(track["sideEvidence"], [])
                self.assertNotIn("stamp", track)
                self.assertNotIn("ink", track)

    def test_tracker_remembers_sweater_across_a_neutral_frame_for_zero(self) -> None:
        for first, last in ((Color.RED, Color.BLUE), (Color.BLUE, Color.RED)):
            for returning in (first, last):
                with self.subTest(first=first, returning=returning):
                    tracker = Tracker()
                    blank = _shirt(2, Color.UNKNOWN)
                    blank.number = blank.stamp = blank.ink = None
                    ids = []
                    for player in (
                        _shirt(0, first),
                        _shirt(1, first),
                        blank,
                        _shirt(3, returning),
                        _shirt(4, returning),
                    ):
                        linked, _ = tracker.update([player], (0, 0))
                        (key,) = linked
                        ids.append(key)
                    self.assertEqual(ids[:3], [ids[0]] * 3)
                    self.assertEqual(ids[3], ids[4])
                    self.assertEqual(ids[2] == ids[3], first == returning)
                    self.assertIsNone(blank.number)
                    self.assertEqual(blank.sweater, Color.UNKNOWN)
