"""A bounded review packet must not spend both spare views on one sweater."""

from __future__ import annotations

import unittest
from itertools import permutations

from test_control import fixture, session
from test_reviewer import read, vote

from reviewer.anchors import select_views
from reviewer.contract import Record, settings, topics
from reviewer.evidence import paired, repeated, tracks
from reviewer.frames import Frame, frames
from reviewer.packet import INPUT_LIMIT, packet


class ReviewAnchorTests(unittest.TestCase):
    def setUp(self) -> None:
        self.views = [Frame(float(i), bytes([i]), 1280, 720) for i in range(8)]
        self.required: set[float] = {0, 2, 5, 7}

    def test_minimal_evidence_uses_required_sightings_in_either_order(self) -> None:
        pairs: list[set[float]] = [{1, 2, 3}, {4, 5, 6}]
        for order in permutations(pairs):
            chosen = select_views(self.views, self.required, list(order), lambda f: len(f) <= 6)
            self.assertEqual([f.at for f in chosen], [0, 1, 2, 4, 5, 7])
        self.assertEqual(self.required, {0, 2, 5, 7})
        self.assertEqual(pairs, [{1, 2, 3}, {4, 5, 6}])

    def test_shared_view_supports_three_independent_pairs_before_a_wider_one(self) -> None:
        pairs: list[set[float]] = [{1, 6}, {2, 3}, {3, 5}, {3, 7}]
        for order in permutations(pairs):
            chosen = select_views(self.views, self.required, list(order), lambda f: len(f) <= 6)
            self.assertEqual([f.at for f in chosen], [0, 2, 3, 5, 7])

    def test_duplicate_timing_sets_do_not_tip_a_tie_toward_closer_views(self) -> None:
        pairs: list[set[float]] = [{1, 2}, {2, 1}, {1, 2}, {3, 7}]
        chosen = select_views(self.views, self.required, pairs, lambda f: len(f) <= 5)
        self.assertEqual([f.at for f in chosen], [0, 2, 3, 5, 7])

    def test_do_not_spend_gap_fill_slots_when_no_more_pairs_fit(self) -> None:
        cases: list[list[set[float]]] = [[], [{1, 3}, {4, 6}], [{0, 2, 4, 7}]]
        for pairs in cases:
            chosen = select_views(self.views, self.required, pairs, lambda f: len(f) <= 5)
            self.assertEqual([f.at for f in chosen], [0, 2, 5, 7])

    def test_packet_limit_applies_to_specific_views_and_forces_narrower_pair(self) -> None:
        def fits(candidate: list[Frame]) -> bool:
            times = [f.at for f in candidate]
            self.assertEqual(times, sorted(set(times)))
            self.assertLessEqual(self.required, set(times))
            return 6 not in times

        pair: set[float] = {1, 3, 4, 6}
        widest = select_views(self.views, self.required, [pair], lambda _: True)
        self.assertEqual([f.at for f in widest], [0, 1, 2, 5, 6, 7])
        limited = select_views(self.views, self.required, [pair], fits)
        self.assertEqual([f.at for f in limited], [0, 1, 2, 4, 5, 7])

    def test_two_close_sightings_do_not_qualify_or_pool_across_tracks(self) -> None:
        views = [Frame(t, b"", 1, 1) for t in (0, 1, 1.399, 1.4, 2, 2.399, 4)]
        pairs: list[set[float]] = [{1, 1.399, 1.4}, {2, 2.399}]
        chosen = select_views(views, {0, 1, 2, 4}, pairs, lambda _: True)
        times = {f.at for f in chosen}
        self.assertEqual(times, {0, 1, 1.4, 2, 4})
        self.assertTrue(repeated(times & pairs[0]))
        self.assertFalse(repeated(times & pairs[1]))

    def test_shared_zero_keeps_both_independent_citations_in_hd(self) -> None:
        v = fixture(self)
        session(v)
        v.images(list(range(8)), 1280, 720)
        v.clip.update(start=0, end=8, at=2, detailAt=5, closeups=True)
        evidence = {4: [4, 5, 6], 9: [1, 2, 3]}
        for track, link, color in zip(
            v.clip["tracks"], v.options["numbers"], evidence, strict=True
        ):
            times = evidence[color]
            link.update(number=0, color=color)
            track.update(
                number="0",
                sweater=color,
                numberEvidence=times,
                sweaterEvidence=times,
                observations=[{"at": t} for t in times],
            )

        def actor(sent: list[float], metric: str, color: int, at: int) -> Record:
            refs = [i for i, t in enumerate(sent, 1) if t in evidence[color]]
            self.assertGreaterEqual(len(refs), 2, sent)
            return read(
                metric,
                "session",
                number=0,
                sweater=color,
                unit=[],
                decision=sent.index(at) + 1,
                after=len(sent),
                kit=refs,
                digits=refs,
            )

        original = v.clip["frames"]
        source = frames(v.clip, v.root.resolve())
        for _ in range(2):
            scope = settings(v.options)
            actors = tracks(v.clip, scope)
            pairs = [
                paired(scope, actors, number, goalie, color)
                for (number, color), goalie in scope.links.items()
            ]
            selected = select_views(source, self.required, pairs, lambda f: len(f) <= 6)
            q = packet(scope, v.clip, selected, topics(), actors)
            self.assertLessEqual(q.input_bound(), INPUT_LIMIT)
            sent = [f.at for f in q.frames]
            self.assertEqual(sent, [0, 1, 2, 4, 5, 7])

            v.clip["frames"] = [row for row in original if row["at"] in sent]
            v.answers(vote(actor(sent, "touch", 9, 2), actor(sent, "finish", 4, 5)))
            self.assertEqual([(r["number"], r["sweater"]) for r in v.reads()], [(0, 9), (0, 4)])
            v.options["numbers"].reverse()
            v.clip["tracks"].reverse()
