"""Observed colors, numbers and image positions across private review boundaries."""

from __future__ import annotations

import unittest
from copy import deepcopy
from unittest.mock import patch

from processor.contract import JobError
from processor.report import publish
from reviewer import review
from reviewer.contract import Record, settings, topics
from reviewer.evidence import batch_scope, tracks
from reviewer.frames import frames
from reviewer.packet import INPUT_LIMIT, packet
from reviewer.providers import SOL, TERRA
from test_control import fixture, session
from test_reviewer import PAIR_LIMIT, read, vote
from test_vision_evidence import proposal
from vision.continuity import Hint
from vision.selection import select


class Handoff(unittest.TestCase):
    def setUp(self) -> None:
        self.v = fixture(self)
        session(self.v)
        self.v.clip.update(visualChecks=True, start=0, at=1, end=3)
        self.v.images([0, 1, 2])
        for i, (actor, link) in enumerate(
            zip(self.v.clip["tracks"], self.v.options["numbers"], strict=True)
        ):
            color = (9, 4)[i]
            link.update(number=0, color=color, personId="private-name")
            actor.update(
                number="0",
                sweater=color,
                numberEvidence=[0, 1, 2],
                sweaterEvidence=[0, 1, 2],
                observations=[
                    {"at": t, "box": [i / 2 + t / 20, 0.1, 0.1, 0.3]} for t in (0, 1, 2)
                ],
                visual={
                    "number": "0",
                    "sweater": color,
                    "at": [0, 1, 2],
                    "private": "private-id",
                },
            )
        self.left, self.right = self.v.clip["tracks"]
        self.row = read(side="session", number=0, sweater=9, unit=[])
        self.v.answers(vote(self.row))

    def question(self) -> Record:
        v = self.v
        v.calls.clear()
        result = v.run_review()
        v.assert_passes(SOL, TERRA)
        _, first, _, second = [x[2] for x in v.calls]
        self.assertEqual(first["text"], second["text"])
        primary = first["input"][0]["content"]
        verification = second["input"][0]["content"]
        self.assertEqual(primary[1:], verification[1:])
        blind = primary[0]["text"]
        hinted = verification[0]["text"]
        self.assertNotIn("#0", blind)
        self.assertNotIn("private", hinted)
        self.assertTrue(hinted.startswith(blind))
        self.checks = hinted[len(blind) :]
        self.assertEqual(result["reviewed"], 1)
        return result

    def test_readers_share_pictures_only_one_receives_a_short_checklist(self) -> None:
        result = self.question()
        self.assertIn("crop blue #0 1@5,20 3@15,20", self.checks)
        self.assertIn("crop red #0 1@55,20 3@65,20", self.checks)
        row = result["clips"][0]["reads"][0]
        self.assertEqual((row["number"], row["sweater"], row["seenAt"]), (0, 9, [0, 2]))
        self.assertNotIn("visual", str(result))
        self.assertNotIn("box", str(result))
        self.v.options["numbers"] = []
        self.assertNotIn("number", self.question()["clips"][0]["reads"][0])
        self.assertIn("crop blue #0", self.checks)
        self.v.clip.pop("visualChecks")
        self.question()
        self.assertEqual(self.checks, "")

    def test_carried_number_can_prompt_a_check_but_never_a_citation(self) -> None:
        self.left.update(number=None, numberEvidence=[], sweaterEvidence=[])
        result = self.question()
        self.assertIn("track blue #0", self.checks)
        self.assertNotIn("number", result["clips"][0]["reads"][0])
        self.assertNotIn("seenAt", result["clips"][0]["reads"][0])
        self.assertNotIn("samples", result["clips"][0])
        self.v.answers(vote(self.row), vote({**self.row, "sweater": 4}))
        self.assertNotIn("number", self.question()["clips"][0]["reads"][0])

    def test_both_independent_image_citations_must_be_present(self) -> None:
        for updates in (
            {"number": 42},
            {"sweater": 4},
            {"digits": [2]},
            {"kit": [2]},
            {"numberConfidence": 91},
        ):
            self.v.answers(vote(self.row), vote({**self.row, **updates}))
            result = self.question()
            self.assertNotIn("number", result["clips"][0]["reads"][0])
            self.assertNotIn("seenAt", result["clips"][0]["reads"][0])
        self.v.answers(vote({**self.row, "digits": [1, 2]}), vote({**self.row, "kit": [1, 2]}))
        self.assertEqual(self.question()["clips"][0]["reads"][0]["seenAt"], [0, 1])

    def test_untrusted_fields_do_not_become_prompt_text(self) -> None:
        for change in (
            {"number": "#1 private-name"},
            {"sweater": True},
            {"number": "01"},
            {"at": (0, 2)},
            {"number": "1"},
            {"sweater": 11},
        ):
            with self.subTest(change=change):
                self.left["visual"] = {"number": "0", "sweater": 9, "at": [0, 2], **change}
                self.question()
                self.assertNotIn("blue #0", self.checks)
        self.left.pop("visual")
        for box in (
            [0.9, 0, 0.6, 0.1],
            [0, False, 0.1, 0.1],
            [0, 0, 0, 0],
            [0, 0, int(1e50), 0.2],
            [0.2, 0.3, 0.1, float("nan")],
        ):
            self.left["observations"][0]["box"] = box
            self.question()
            self.assertNotIn("blue #0", self.checks)

    def test_an_independent_collision_invalidates_earlier_attribution_in_either_order(
        self,
    ) -> None:
        v = self.v
        other = deepcopy(v.clip)
        other["id"] = "other"
        other["tracks"].append(deepcopy(self.left))
        opts = dict(v.options, maxClips=2, openaiMicros=2 * PAIR_LIMIT)
        for items in ([v.clip, other], [other, v.clip]):
            scope = batch_scope(settings(opts), items)
            self.assertFalse(scope.assigned(0, False, 9))
            self.assertTrue(scope.assigned(0, False, 4))
            self.assertTrue(settings(opts).assigned(0, False, 9))
            result = review(items, v.root, opts, transport=v.send)
            self.assertEqual(result["reviewed"], 2)
            for clip in result["clips"]:
                self.assertNotIn("number", clip["reads"][0])
            original = self.question()
            with self.assertRaises(JobError):
                publish(original, items, v.root, v.root / "out", settings(opts))

    def test_unlinked_duplicate_vetoes_even_a_track_check_across_views(self) -> None:
        self.v.options["numbers"] = []
        other = deepcopy(self.v.clip)
        other["id"] = "second"
        rival = deepcopy(self.left)
        rival["id"] = "third"
        other["tracks"].append(rival)
        scope = batch_scope(settings(self.v.options), [other, self.v.clip])
        self.assertIn((0, 9), scope.disputed)
        self.assertNotIn((0, 4), scope.disputed)
        actors = tracks(self.v.clip, scope)
        q = packet(scope, self.v.clip, frames(self.v.clip, self.v.root), topics(), actors)
        self.assertNotIn("blue #0", q.checks)
        self.assertIn("red #0", q.checks)
        self.assertNotIn("#0", q.prompt)
        self.assertFalse(scope.assigned(0, False, 4))

    def test_two_views_coexisting_is_not_two_successive_or_opposing_players(self) -> None:
        other = deepcopy(self.left)
        other.update(
            observations=[{"at": 2.2}, {"at": 2.8}],
            sweaterEvidence=[2.2, 2.8],
            numberEvidence=[2.2, 2.8],
        )
        self.v.clip["tracks"].append(other)
        scope = settings(self.v.options)
        self.assertEqual(batch_scope(scope, [self.v.clip]), scope)
        other.update(
            observations=self.left["observations"], numberEvidence=[0, 1], sweaterEvidence=[0]
        )
        self.assertEqual(batch_scope(scope, [self.v.clip]), scope)
        v = fixture(self)
        v.clip.update(visualChecks=True)
        v.clip["tracks"].append({**v.clip["tracks"][0], "side": "away"})
        scope = settings(v.options)
        self.assertEqual(batch_scope(scope, [v.clip]), scope)
        v.clip["tracks"][-1]["side"] = "home"
        self.assertFalse(batch_scope(scope, [v.clip]).assigned(23, False))

    def test_no_hint_may_displace_footage_or_flow_to_scouts(self) -> None:
        v = fixture(self)
        v.images([-1, 0, 1], 1280, 720)
        fs = frames(v.clip, v.root.resolve())
        for level in ("own", "medium", "deep"):
            for angle in ("rink", "goalie"):
                scope = settings(dict(v.options, level=level))
                v.clip.update(visualChecks=True, angle=angle)
                if angle == "goalie" and level != "own":
                    continue
                actors = tracks(v.clip, scope)
                q = packet(scope, v.clip, fs, topics(), actors)
                self.assertEqual(bool(q.checks), level == "own" and angle == "rink")
                self.assertLessEqual(q.input_bound(), INPUT_LIMIT)
                self.assertEqual(q.frames, fs)
                clean = packet(scope, dict(v.clip, visualChecks=False), fs, topics(), actors)
                with patch("reviewer.packet.INPUT_LIMIT", clean.input_bound()):
                    self.assertEqual(packet(scope, v.clip, fs, topics(), actors), clean)

    def test_publication_revalidates_both_local_views_and_the_actual_times(self) -> None:
        v = self.v
        result = self.question()
        with patch("processor.report.check_clip") as check:
            out = v.root / "out"
            out.mkdir()
            (v.root / v.clip["path"]).write_bytes(b"generated")
            for pair in ([False, 2], [0, 1.75], [0, 3], [1, 0], [0, 0], [0, 1, 2], ["0", 2]):
                bad = deepcopy(result)
                bad["clips"][0]["reads"][0]["seenAt"] = pair
                with self.assertRaises(JobError):
                    publish(bad, [v.clip], v.root, out, settings(v.options))
            self.left["sweaterEvidence"] = [1, 2]
            with self.assertRaises(JobError):
                publish(result, [v.clip], v.root, out, settings(v.options))
            self.left["sweaterEvidence"] = [0, 1, 2]
            check.assert_not_called()
            exported = publish(result, [v.clip], v.root, out, settings(v.options))
            self.assertEqual(exported, result["clips"])

    def test_hints_balance_distinct_colors_without_ever_becoming_labels(self) -> None:
        pool = [proposal(i) for i in range(36)]
        for i, p in enumerate(pool):
            p.source.check_prints = True
            p.source.review_sweaters = True
            p.hints[1] = Hint(
                "0", 9 if i < 18 else 4, (p.frames[0].ms / 1000, p.frames[-1].ms / 1000)
            )
        choices = select(pool, 36, None, {"0@9", "0@4"})
        self.assertEqual(len(choices), 24)
        self.assertEqual(sum(c.item.hints[1].color == 9 for c in choices), 12)
        self.assertTrue(all(c.item.focus_print(1) is None for c in choices))
        self.assertTrue(
            all(not c.item.evidence(None, True)[0]["numberEvidence"] for c in choices)
        )
        # Anonymous candidates stay available locally, but an unverified
        # kit cannot change their order, tier or score in a league game.
        with_hint = [(x.item.token, x.route, x.score) for x in select(pool, 36, "home", {"0"})]
        for p in pool:
            p.hints.clear()
        self.assertEqual(
            with_hint,
            [(x.item.token, x.route, x.score) for x in select(pool, 36, "home", {"0"})],
        )
        v = fixture(self)
        v.clip.update(visualChecks=True)
        for t in v.clip["tracks"]:
            t.update(
                side=None,
                sideEvidence=[],
                visual={"number": t["number"], "sweater": 9, "at": [-1, 0, 1]},
            )
        self.assertEqual(v.run_review()["reviewed"], 0)
        self.assertEqual(v.calls, [])
