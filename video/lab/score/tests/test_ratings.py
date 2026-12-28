"""The cases from the thumbs, and the trust in them. Every case is made up."""

from __future__ import annotations

import unittest

from label.tasks import Refused
from score import ratings


def case(key, reason="didntHappen", state="confirmed", use="test", **more):
    return {
        "id": key, "reason": reason, "state": state, "use": use, "role": None, "maker": "tracking",
        "number": 17, "color": 3, **more,
    }  # fmt: skip


class RatingsTest(unittest.TestCase):
    def test_no_rating_changes_nothing(self):
        told = ratings.check([], {}, {})
        self.assertEqual(told, {"counted": 0, "passed": [0, 0], "lost": [], "open": 0, "aside": 0})
        self.assertEqual(ratings.trust([]), {})
        self.assertTrue(ratings.goes_out({}, told))

    def test_each_reason_passes_when_the_claim_is_no_longer_made(self):
        for reason, held, gone in (
            ("notMe", (17,), (18, None)),
            ("didntHappen", (True,), (False,)),
            ("wrongTeam", (3,), (4, None)),
        ):
            for said in held:
                self.assertFalse(ratings.passes(case("a", reason), said))
            for said in gone:
                self.assertTrue(ratings.passes(case("a", reason), said))
            with self.assertRaises(Refused):
                ratings.passes(case("a", reason), "17")
        with self.assertRaises(Refused):
            ratings.check([case("a", "wrongTeam", color=None)], {}, {})

    def test_a_case_that_passed_before_and_no_longer_does_is_lost(self):
        cases = [
            case("kept"),
            case("lost", use="teach"),
            case("won", use="choose"),
            case("open", state="open"),
            case("refuted", state="refuted"),
            case("scouted", use="counts"),
        ]
        old = {"kept": False, "lost": False, "won": True}
        new = {"kept": False, "lost": True, "won": False}
        told = ratings.check(cases, old, new)
        self.assertEqual(
            told, {"counted": 3, "passed": [2, 2], "lost": ["lost"], "open": 1, "aside": 0}
        )
        self.assertFalse(ratings.goes_out({}, told))
        with self.assertRaisesRegex(Refused, "no answer: won"):
            ratings.check(cases, {"kept": False, "lost": False}, new)

    def test_the_known_scores_must_be_no_worse(self):
        none = ratings.check([], {}, {})
        for new, wrong, out in ((5, 2, True), (6, 1, True), (4, 2, False), (5, 3, False)):
            scores = {"number": {"old": 5, "new": new, "wrong": [2, wrong]}}
            self.assertEqual(ratings.goes_out(scores, none), out)

    def test_a_word_about_a_hosted_number_counts_only_where_ours_read_it_too(self):
        cases = [case("same", "notMe", maker="hosted"), case("other", "notMe", maker="hosted")]
        told = ratings.check(cases, {"same": 17, "other": None}, {"same": None, "other": 17})
        self.assertEqual(told, {"counted": 1, "passed": [0, 1], "lost": [], "open": 0, "aside": 1})

    def test_trust_is_nothing_below_30_decided_cases_and_then_the_lower_end(self):
        def decided(confirmed, refuted, **more):
            return [case("a", **more)] * confirmed + [case("a", state="refuted", **more)] * refuted

        of = ("didntHappen", None)
        self.assertEqual(ratings.trust(decided(29, 0) + [case("a", state="open")] * 9), {of: 0.0})
        self.assertAlmostEqual(ratings.trust(decided(30, 0))[of], 0.8865, 4)
        self.assertAlmostEqual(ratings.trust(decided(15, 15))[of], 0.3315, 4)
        self.assertAlmostEqual(ratings.trust(decided(0, 30))[of], 0.0, 9)
        # Each reason and role on its own.
        mixed = ratings.trust(decided(30, 0, role="goalie") + decided(20, 0, role="skater"))
        self.assertEqual(mixed["didntHappen", "skater"], 0.0)
        self.assertGreater(mixed["didntHappen", "goalie"], 0.8)


if __name__ == "__main__":
    unittest.main()
