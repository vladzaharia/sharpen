"""Both reviewers see the same generated frames. No network, media or real credentials."""

from __future__ import annotations

import unittest
from copy import deepcopy

import test_reviewer
from test_reviewer import read, vote

from reviewer.contract import Record


def fixture(owner: unittest.TestCase) -> test_reviewer.ReviewerTests:
    video = test_reviewer.ReviewerTests()
    owner.addCleanup(video.doCleanups)
    video.setUp()
    for track in video.clip["tracks"]:
        track.update(sideEvidence=[-1, 0, 1], numberEvidence=[-1, 0, 1])
    return video


def session(video: test_reviewer.ReviewerTests, kind: str = "scrimmage") -> None:
    links = [
        {"number": 23, "goalie": False, "color": 1},
        {"number": 14, "goalie": False, "color": 1},
    ]
    video.options.update(kind=kind, jerseyColors=None, numbers=links)
    for track, link in zip(video.clip["tracks"], links, strict=True):
        track.update(
            side=None, sideEvidence=[], sweater=link["color"], sweaterEvidence=[-1, 0, 1]
        )


def calls(side: str = "home", jersey: int = 23, count: int = 3, **changes: object) -> Record:
    return {
        "state": [side] * count,
        "same": [False] + [True] * (count - 1),
        "carrier": [int(side in ("home", "away", "session"))] * count,
        "number": [jersey] * count,
        **({"sweater": [0 if jersey == -1 else 1] * count} if side == "session" else {}),
        "visible": [[23, 14] for _ in range(count)],
        **changes,
    }


class ControlTests(unittest.TestCase):
    def setUp(self) -> None:
        self.video = fixture(self)

    def samples(self, a: Record, b: Record | None = None) -> list[Record]:
        self.video.answers(a, b)
        return [r for c in self.video.run_review()["clips"] for r in c.get("samples", [])]

    def test_two_cited_intervals_and_only_verified_skaters(self) -> None:
        a = vote(read(), control=calls(visible=[[23, 14, 1, 7]] * 3))
        self.assertEqual(
            self.samples(a),
            [
                {"start": -1, "end": 0, "control": "home", "number": 23, "visible": [14, 23]},
                {"start": 0, "end": 1, "control": "home", "number": 23, "visible": [14, 23]},
            ],
        )
        # Verified unit members qualify even when another skater received the pass.
        b = vote(read(observed="no"), control=calls(jersey=14))
        self.assertEqual([s["number"] for s in self.samples(b)], [14, 14])

    def test_no_legacy_or_one_sided_samples(self) -> None:
        old = vote(read())
        new = vote(read(), control=calls())
        for a, b in ((old, old), (old, new), (new, old)):
            self.video.answers(a, b)
            clip = self.video.run_review()["clips"][0]
            self.assertNotIn("samples", clip)
            self.assertEqual(clip["reads"][0]["number"], 23)

    def test_agreement_is_required_at_both_endpoints_and_across_the_gap(self) -> None:
        a = vote(read(), control=calls())
        for changes in (
            {"same": [False, False, True]},
            {"carrier": [2, 1, 1]},
            {"number": [14, 23, 23]},
            {"state": ["away", "home", "home"], "number": [-1, 23, 23]},
        ):
            with self.subTest(changes=changes):
                spans = self.samples(a, vote(read(), control=calls(**changes)))
                self.assertEqual([s["control"] for s in spans], ["unknown", "home"])
                self.assertNotIn("number", spans[0])
                self.assertEqual(spans[1]["number"], 23)
        # Both models agree on the team, but a pass between teammates breaks control.
        switch = vote(read(), control=calls(number=[23, 14, 14]))
        spans = self.samples(switch)
        self.assertEqual([s["control"] for s in spans], ["unknown", "home"])
        self.assertNotIn("number", spans[0])
        self.assertEqual(spans[1]["number"], 14)

    def test_neutral_states_and_changes_are_distinct(self) -> None:
        for state in ("loose", "contested", "unknown", "away"):
            a = vote(read(), control=calls(state, -1))
            self.assertEqual(
                self.samples(a)[0],
                {"start": -1, "end": 0, "control": state, "visible": [14, 23]},
            )
        a = vote(
            read(), control=calls("contested", -1, state=["contested", "unknown", "contested"])
        )
        self.assertEqual([s["control"] for s in self.samples(a)], ["unknown", "unknown"])

    def test_repeated_kit_and_digit_citations_must_cover_the_actual_pair(self) -> None:
        full = vote(read(), control=calls())
        for state in ("home", "away"):
            a = vote(read(kit=[1, 3]), control=calls(state, -1))
            spans = self.samples(a)
            self.assertEqual([s["control"] for s in spans], ["unknown", "unknown"])
            self.assertTrue(all("visible" not in s for s in spans))
        # An unrelated anchor cannot substitute for the numbered player's kit.
        self.video.clip["tracks"][0]["sideEvidence"] = [-1, 1]
        span = self.samples(full)[0]
        self.assertEqual(span, {"start": -1, "end": 0, "control": "home", "visible": [14]})
        self.video.clip["tracks"][1]["sideEvidence"] = [-1, 1]
        self.assertEqual(self.samples(full)[0], {"start": -1, "end": 0, "control": "unknown"})

    def test_unconfirmed_numbers_never_leave_the_reviewer(self) -> None:
        first = vote(read(), control=calls())
        for change in (
            {"digits": [1, 3]},
            {"confidence": 79},
            {"numberConfidence": 91},
            {"observed": "unknown"},
            {"observed": "no"},
        ):
            with self.subTest(change=change):
                spans = self.samples(first, vote(read(**change), control=calls()))
                self.assertTrue(all("number" not in s and "visible" not in s for s in spans))
        self.video.clip["tracks"][0]["numberEvidence"] = [-1, 1]
        self.assertEqual(self.samples(first)[0]["visible"], [14])
        self.video.clip["tracks"].append(deepcopy(self.video.clip["tracks"][0]))
        self.assertNotIn("visible", self.samples(first)[0])
        self.video.clip["tracks"].pop()
        self.video.options["numbers"].append({"number": 23, "goalie": False})
        self.assertNotIn("number", self.samples(first)[0])

    def test_visibility_requires_all_four_votes_even_when_puck_is_hidden(self) -> None:
        a = vote(read(), control=calls("unknown", -1))
        b = vote(read(), control=calls("unknown", -1, visible=[[23, 14], [14], [23, 14]]))
        self.assertEqual([r["visible"] for r in self.samples(a, b)], [[14], [14]])
        own = vote(read(), control=calls())
        other = vote(read(), control=calls(number=[23, -1, 23], visible=[[23], [], [23]]))
        self.assertTrue(
            all("number" not in s and "visible" not in s for s in self.samples(own, other))
        )

    def test_no_bridging_and_exact_game_relative_boundary(self) -> None:
        times = [100.1, 101.3, 102.501, 103.1]
        video = self.video
        video.clip.update(start=100, at=101.3, end=104)
        video.images(times)
        for track in video.clip["tracks"]:
            track.update(
                sideEvidence=times,
                numberEvidence=times,
                observations=[{"at": t} for t in times],
            )
        data = vote(read(kit=[1, 2, 3, 4], digits=[1, 2, 3, 4]), control=calls(count=4))
        self.assertEqual(
            [(s["start"], s["end"]) for s in self.samples(data)],
            [(100.1, 101.3), (102.501, 103.1)],
        )

    def test_sessions_have_only_verified_individual_control_on_the_internal_side(self) -> None:
        for kind, phase in (("practice", "drill"), ("scrimmage", "live")):
            session(self.video, kind)
            self.video.options["expectedSide"] = "away"
            actor = read(side="session", sweater=1)
            a = vote(actor, phase=phase, control=calls("session"))
            self.assertEqual(
                self.samples(a)[0],
                {
                    "start": -1,
                    "end": 0,
                    "control": "away",
                    "visible": [23],
                    "number": 23,
                    "sweater": 1,
                },
            )
            for state in ("home", "away", "session", "loose", "contested", "unknown"):
                self.assertFalse(
                    self.samples(vote(actor, phase=phase, control=calls(state, -1)))
                )
            actor["numberConfidence"] = 91
            self.assertFalse(self.samples(a))

    def test_scouting_has_no_individuals_and_goalie_reads_supply_no_samples(self) -> None:
        self.assertFalse(self.samples(vote(read("goalieSet"), control=calls())))
        self.video.clip["angle"] = "goalie"
        self.assertFalse(self.samples(vote(read("hold"), control=calls())))
        self.video.clip["angle"] = "rink"
        for level in ("medium", "deep"):
            self.video.options["level"] = level
            for state in ("home", "away"):
                a = vote(read("scout1"), control=calls(state, -1, visible=[[], [], []]))
                self.assertEqual(self.samples(a)[0], {"start": -1, "end": 0, "control": state})
            self.assertFalse(self.samples(vote(read("scout1"), control=calls())))

    def test_malformed_optional_data_cannot_shift_frames_or_override_reads(self) -> None:
        change: Record
        for change in (
            {"path": "private"},
            {"state": ["home", "away"]},
            {"state": ["home"] * 4},
            {"state": ["home", {}, "home"]},
            {"state": ["home", "invalid", "home"]},
            {"same": [True] * 3},
            {"same": [False, 1, True]},
            {"carrier": [0, 1, 1]},
            {"carrier": [1, True, 1]},
            {"number": [23, 23.0, 23]},
            {"visible": [[23, 23]] * 3},
            {"visible": [[True, 23]] * 3},
            {"visible": [[1, 2, 3, 4, 5, 23]] * 3},
            {"visible": [None, [], []]},
            {"visible": [[23, 14], [14], [23, 14]]},
        ):
            with self.subTest(change=change):
                self.video.answers(
                    vote(read(), control=calls(**change)), vote(read(), control=calls())
                )
                (clip,) = self.video.run_review()["clips"]
                self.assertNotIn("samples", clip)
                self.assertEqual(clip["reads"][0]["metric"], "touch")
