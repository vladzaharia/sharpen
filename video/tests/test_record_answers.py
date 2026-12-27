"""Made-up plays with a known truth, each also with the ends switched. No media I/O."""

from __future__ import annotations

import unittest
from collections.abc import Callable
from itertools import pairwise
from typing import Any

from vision.record.answers import answers

N = 600  # A minute. What is judged happens at 300.
RINK = {"length": 200.0, "width": 85.0, "blue": [75.0, 125.0], "goals": [[11, 42.5], [189, 42.5]]}
Way = Callable[[int], tuple[float, float]]


def still(x: float, y: float) -> Way:
    return lambda t: (x, y)


def go(x: float, speed: float, y: float, to: float = 185) -> Way:
    """At x at 300, with a speed in feet a second."""
    return lambda t: (max(15, min(to, x + speed * (t - 300) / 10)), y)


def then(first: Way, at: int, second: Way) -> Way:
    return lambda t: first(t) if t < at else second(t)


def steps(values: list[float]) -> list[int]:
    whole = [round(10 * v) for v in values]
    return [whole[0], *(b - a for a, b in pairwise(whole))]


def shift(ident: int, side: str, path: int, on: int, off: int) -> dict[str, Any]:
    parts = [[path, on, off]]
    return {"id": ident, "side": side, "kind": "skater", "on": on, "off": off, "parts": parts}


class Plays(unittest.TestCase):
    """Side a defends the left end and attacks to the right; then all of it the other way."""

    def told(
        self,
        kind: str,
        ways: dict[int, tuple[str | None, Way]],
        puck: Way,
        who: list[tuple[int, int, int, int]],
        *,
        shifts: tuple[dict[str, Any], ...] = (),
        stops: tuple[int, ...] = (),
        off: int = 10,
        kinds: dict[int, tuple[str, int]] | None = None,
        unsure: dict[int, int] | None = None,
        seen: tuple[int, int] = (0, N),
        gap: tuple[int, int] = (N, N),
        ends: bool = False,
    ) -> list[dict[str, Any]]:
        def line(way: Way, first: int, last: int) -> dict[str, Any]:
            at = [way(t) for t in range(first, last)]
            x = [RINK["length"] - p[0] if ends else p[0] for p in at]  # type: ignore[operator]
            return {"from": first, "x": steps(x), "y": steps([p[1] for p in at])}

        own = {path for s in shifts for path, *_ in s["parts"]}
        every = [
            *shifts,
            *(shift(100 + p, side, p, 0, N - 1) for p, (side, _) in ways.items() if p not in own),
        ]
        places, paths = [], []
        for path, (side, way) in ways.items():
            places.append({"id": path, **line(way, 0, N), "how": "s" * N, "off": [off] * N})
            is_, sure = (kinds or {}).get(path, ("skater", 90))
            paths.append((path, is_, sure, side, (unsure or {}).get(path, 95), 0, N - 1))
        runs = [
            {**line(puck, first, last), "how": "s" * N, "sure": [90] * (last - first)}
            for first, last in ((seen[0], min(gap[0], seen[1])), (gap[1], seen[1]))
            if first < last
        ]
        clock = {
            "periods": [{"from": 0, "to": N - 1, "left": "b" if ends else "a"}],
            "stops": [{"from": t, "to": t + 30, "dot": 4, "why": None, "sure": 90} for t in stops],
        }
        parts = {
            "places": {0: places},
            "paths": {0: paths},
            "clock": {0: clock},
            "puck": {0: {"runs": runs, "who": who, "bends": []}},
        }
        head = {"rink": RINK, "parts": {"places": {"files": 1}}}
        return [a for a in answers(head, parts, every) if a["kind"] == kind]  # type: ignore[arg-type, misc]

    def tells(self, kind: str, is_: dict[int, int], *play: Any, **more: Any) -> None:
        """Whom it tells yes or no, and nobody else."""
        for ends in (False, True):
            with self.subTest(ends_switched=ends):
                rows = self.told(kind, *play, **more, ends=ends)
                said = [(a["path"], a["says"]) for a in rows if a["says"] is not None]
                self.assertEqual(sorted(said), sorted(is_.items()))


# Side a brings it in at 20 feet a second, over the line at 300, by its skater 1.
RUSH = go(125, 20, 42)
MINE = [(0, N - 1, 1, 80)]


def before(puck: Way, feet: float, y: float | None = None) -> Way:
    """So far ahead of the puck, or behind it, as long as it moves."""
    return lambda t: (max(4, puck(t)[0] + feet), puck(t)[1] if y is None else y)


class OnTime(Plays):
    def tells_entry(self, is_: dict[int, int], *play: Any, **more: Any) -> None:
        self.tells("onTime", is_, *play, **more)

    def test_a_mate_behind_the_line_is_on_time_and_one_well_inside_is_not(self) -> None:
        ways = {
            1: ("a", before(RUSH, -2)),
            2: ("a", before(RUSH, -12, 20)),
            3: ("a", before(RUSH, 18, 60)),
        }
        self.tells_entry({2: 1, 3: 0}, ways, RUSH, MINE)

    def test_a_point_man_whose_puck_shakes_over_the_line_brings_nothing_in(self) -> None:
        ways = {1: still(124, 20), 2: still(180, 42), 3: still(170, 60), 4: still(160, 30)}
        puck = then(still(124.5, 20), 300, still(125.5, 20))
        self.tells_entry({}, {p: ("a", w) for p, w in ways.items()}, puck, MINE)

    def test_a_point_man_who_steps_out_and_in_again_brings_nothing_in(self) -> None:
        puck = then(then(still(130, 20), 290, still(122, 20)), 300, still(130, 20))
        ways = {1: ("a", before(puck, -1)), 2: ("a", still(180, 42)), 3: ("a", still(170, 60))}
        self.tells_entry({}, ways, puck, MINE)

    def test_a_puck_held_up_on_the_line_is_not_in_yet(self) -> None:
        puck = then(RUSH, 300, still(126, 42))
        ways = {
            1: ("a", before(puck, -2)),
            2: ("a", before(RUSH, -14, 20)),
            3: ("a", still(160, 60)),
        }
        self.tells_entry({}, ways, puck, MINE)

    def test_the_defence_that_carries_it_back_in_brings_nobody_in(self) -> None:
        back = go(160 - 0.2 * 175, 20, 40, 150)
        ways = {
            1: ("a", before(back, -4)),
            2: ("a", still(165, 42)),
            6: ("b", before(back, 5)),
        }
        self.tells_entry({}, ways, back, [(0, N - 1, 1, 35), (0, N - 1, 6, 34)])

    def test_the_defence_that_passes_it_back_in_brings_nobody_in(self) -> None:
        ways = {1: ("a", still(150, 40)), 2: ("a", still(170, 50)), 6: ("b", still(110, 40))}
        puck = then(still(110, 40), 300, go(110, 40, 40, 150))
        self.tells_entry({}, ways, puck, [(310, N - 1, 1, 80)])

    def test_a_puck_given_away_over_the_line_is_no_entry(self) -> None:
        ways = {
            1: ("a", then(before(RUSH, -2), 296, still(115, 42))),
            2: ("a", before(RUSH, -14, 20)),
            3: ("a", before(RUSH, 18, 60)),
            6: ("b", then(still(135, 42), 304, before(RUSH, 2))),
        }
        self.tells_entry({}, ways, RUSH, [(0, 295, 1, 80), (306, N - 1, 6, 80)])

    # Shot in from the line: everybody inside goes back out before anybody of a touches it.
    SHOT = staticmethod(then(RUSH, 300, go(125, 60, 42)))

    def shot(self, first: str) -> dict[int, tuple[str, Way]]:
        return {
            1: ("a", then(before(RUSH, -2), 300, still(122, 42))),
            2: ("a", then(still(118, 20), 303, go(103, 50, 40, 183))),
            3: ("a", then(still(145, 60), 302, lambda t: (max(118, 145 - 3 * (t - 302)), 60))),
            4: ("b", then(still(160, 44), 306, still(184, 44))),
        } | ({} if first == "a" else {2: ("a", still(118, 20))})

    def test_early_men_who_tag_up_are_not_told_they_were_early(self) -> None:
        ways = self.shot("a")
        del ways[4]
        self.tells_entry({2: 1}, ways, self.SHOT, [(0, 299, 1, 80), (317, N - 1, 2, 80)])

    def test_a_puck_chipped_in_and_got_by_the_defence_tells_nothing(self) -> None:
        who = [(0, 299, 1, 80), (310, N - 1, 4, 80)]
        self.tells_entry({}, self.shot("b"), self.SHOT, who)

    def test_a_puck_put_in_with_nobody_there_yet_brings_in_who_waited(self) -> None:
        ways = self.shot("b") | {4: ("b", still(160, 80))}
        self.tells_entry({2: 1}, ways, self.SHOT, [(0, 299, 1, 80)])
        self.tells_entry({}, ways, self.SHOT, [(0, 299, 1, 80)], stops=(460,))

    def test_only_an_official_may_stand_where_the_puck_goes_by(self) -> None:
        ways = self.shot("b") | {4: ("b", still(160, 80)), 9: (None, still(150, 45))}
        play = ways, self.SHOT, [(0, 299, 1, 80)]
        self.tells_entry({2: 1}, *play, kinds={9: ("official", 90)})
        for kind in (("goalie", 90), ("skater", 90), ("official", 30)):
            self.tells_entry({}, *play, kinds={9: kind})

    def test_a_puck_the_defence_may_have_got_brings_nobody_in(self) -> None:
        ways = self.shot("b") | {4: ("b", still(149, 47))}
        for chance, is_ in ((60, {}), (10, {2: 1})):
            who = [(0, 299, 1, 80), (301, 308, 4, chance)]
            self.tells_entry(is_, ways, self.SHOT, who)

    def test_a_puck_the_defence_knocks_back_in_itself_brings_nobody_in(self) -> None:
        """a has it to 285 and loses it; whose it is then, nobody knows."""
        loose = then(go(116, 0, 42), 292, go(125, 11, 42))
        ways = {
            1: ("a", then(before(loose, -2), 286, still(108, 42))),
            2: ("a", still(112, 20)),
            6: ("b", then(still(140, 30), 288, still(118, 43))),
        }
        for more in ({}, {"unsure": {6: 50}}):
            self.tells_entry({}, ways, loose, [(0, 285, 1, 80)], **more)

    def test_a_puck_not_seen_on_its_way_to_the_line_brings_nobody_in(self) -> None:
        ways = {1: ("a", before(RUSH, -2)), 2: ("a", before(RUSH, -12, 20))}
        self.tells_entry({}, ways, RUSH, [(0, 292, 1, 80)], gap=(293, 296))

    def test_a_puck_shot_in_from_the_own_half_is_no_entry(self) -> None:
        ways = {1: ("a", still(88, 42)), 2: ("a", still(115, 20))}
        puck = then(still(90, 42), 293, go(125, 50, 42))
        self.tells_entry({}, ways, puck, [(0, 292, 1, 80)])

    def test_an_early_man_is_told_only_when_his_side_gets_it_there(self) -> None:
        ways = self.shot("b") | {3: ("a", still(145, 60)), 4: ("b", still(160, 80))}
        self.tells_entry({2: 1}, ways, self.SHOT, [(0, 299, 1, 80)])

    def test_one_just_off_the_bench_or_about_to_go_off_is_not_judged(self) -> None:
        ways = {
            1: ("a", before(RUSH, -2)),
            2: ("a", still(135, 3)),
            3: ("a", still(135, 82)),
            4: ("a", still(145, 60)),
        }
        shifts = (shift(1, "a", 2, 280, N - 1), shift(2, "a", 3, 0, 320))
        self.tells_entry({4: 0}, ways, RUSH, MINE, shifts=shifts)

    def test_one_on_the_line_is_not_judged(self) -> None:
        ways = {1: ("a", before(RUSH, -2)), 2: ("a", still(126, 20)), 3: ("a", still(122, 60))}
        self.tells_entry({}, ways, RUSH, MINE)

    def test_one_who_takes_the_puck_as_it_comes_over_is_not_judged(self) -> None:
        ways = {1: ("a", then(before(RUSH, -2), 292, still(107, 42))), 2: ("a", still(131, 42))}
        self.tells_entry({}, ways, RUSH, [(0, 292, 1, 80), (301, 306, 2, 60)])

    def test_a_goalie_is_not_judged(self) -> None:
        ways = {1: ("a", before(RUSH, -2)), 2: ("a", still(100, 20)), 3: ("a", still(105, 60))}
        kinds = {2: ("goalie", 70), 3: ("skater", 40)}
        self.tells_entry({}, ways, RUSH, MINE, kinds=kinds)

    def test_nothing_between_the_whistle_and_the_line_up(self) -> None:
        ways = {1: ("a", before(RUSH, -2)), 2: ("a", still(145, 20))}
        self.tells_entry({}, ways, RUSH, MINE, stops=(440,))
        self.tells_entry({2: 0}, ways, RUSH, MINE, stops=(460,))


class Recovery(Plays):
    PUCK = staticmethod(go(99, 30, 42))

    def play(
        self, late: Way, own: Way, more: dict[int, tuple[str, Way]] | None = None
    ) -> dict[int, tuple[str, Way]]:
        return {1: ("a", before(self.PUCK, -2)), 2: ("a", late), 6: ("b", own)} | (more or {})

    def tells_back(self, is_: dict[int, int], ways: Any, who: Any = None, **more: Any) -> None:
        self.tells("recovery", is_, ways, self.PUCK, who or MINE, **more)

    IN = (go(80, 20, 42), go(80, 28, 44))
    BEATEN = (go(80, 25, 42), go(80, 10, 44))

    def test_he_is_between_at_the_end_or_he_is_not(self) -> None:
        self.tells_back({6: 1}, self.play(*self.IN))
        self.tells_back({6: 0}, self.play(*self.BEATEN))
        row = self.told("recovery", self.play(*self.IN), self.PUCK, MINE)[0]
        self.assertGreaterEqual(row["at"], 306)
        self.assertGreaterEqual(row["facts"]["feet"], 4)

    def test_inside_for_a_second_and_then_beaten_is_no(self) -> None:
        late = then(go(80, 20, 42), 315, go(80 + 30 - 51, 34, 42))
        own = then(go(86, 18, 44), 315, go(86 + 27 - 15, 10, 44))
        self.tells_back({6: 0}, self.play(late, own))

    def test_one_nearer_the_net_with_the_late_man_out_wide_is_not_told_no(self) -> None:
        self.tells_back({}, self.play(go(80, 18, 5), go(88, 22, 46)))

    def test_one_who_gets_there_a_second_later_is_not_told_no(self) -> None:
        own = then(go(80, 10, 44), 331, go(111 - 4 * 31, 40, 44, 180))
        late = then(go(80, 20, 42), 331, still(141, 42))
        self.tells_back({}, self.play(late, own))

    def test_one_beaten_a_second_later_is_not_told_yes(self) -> None:
        late = then(go(80, 20, 42), 331, go(142 - 4 * 31, 40, 42))
        own = then(go(80, 28, 44), 331, still(166, 44))
        self.tells_back({}, self.play(late, own))

    def test_one_who_took_another_late_man_did_his_job(self) -> None:
        ways = self.play(go(88, 36, 60), go(80, 20, 28), {3: ("a", go(76, 12, 20))})
        self.tells_back({6: 1}, ways)

    def test_one_who_took_the_man_with_the_puck_is_not_told_no(self) -> None:
        ways = self.play(go(92, 34, 42), before(self.PUCK, -7, 46))
        self.tells_back({}, ways)

    def test_places_too_far_off_tell_nothing(self) -> None:
        for off in (31, 900):
            self.tells_back({}, self.play(*self.IN), off=off)
            self.tells_back({}, self.play(*self.BEATEN), off=off)

    def test_a_line_he_is_not_judged_at_does_not_hide_the_next(self) -> None:
        """Just on at the middle, where a's skater is late; judged at the blue line."""
        some = (shift(1, "b", 6, 270, N - 1),)
        self.tells_back({6: 0}, self.play(go(80, 25, 42, 200), go(80, 10, 44)), shifts=some)

    def test_nobody_known_to_have_the_puck_tells_nothing(self) -> None:
        for ways in (self.play(*self.IN), self.play(*self.BEATEN)):
            self.tells_back({}, ways, [(0, N - 1, 1, 20)])

    def test_a_puck_won_back_on_the_way_tells_nothing(self) -> None:
        more: dict[int, tuple[str, Way]] = {7: ("b", then(still(150, 43), 317, go(100, 30, 41)))}
        ways = self.play(*self.BEATEN, more) | {
            1: ("a", then(before(self.PUCK, -2), 312, still(125, 42)))
        }
        self.tells_back({}, ways, [(0, 311, 1, 80), (319, N - 1, 7, 80)])

    def test_a_window_over_two_stretches_tells_nothing(self) -> None:
        parts = [[6, 0, 314], [6, 315, N - 1]]
        for two in (parts, [[6, 0, 314], [9, 315, N - 1]]):
            cut = shift(1, "b", 6, 0, N - 1) | {"parts": two}
            self.tells_back({}, self.play(*self.IN), shifts=(cut,))

    def test_one_just_on_or_on_his_way_off_is_not_judged(self) -> None:
        for path, side in ((6, "b"), (2, "a")):
            for on, off in ((285, N - 1), (0, 345)):
                some = (shift(1, side, path, on, off),)
                self.tells_back({}, self.play(*self.BEATEN), shifts=some)

    def test_a_late_man_behind_the_net_tells_nothing(self) -> None:
        self.tells_back({}, self.play(go(92, 50, 60, 196), go(80, 10, 44)))

    def test_nothing_between_the_whistle_and_the_line_up(self) -> None:
        self.tells_back({}, self.play(*self.BEATEN), stops=(470,))
        self.tells_back({6: 0}, self.play(*self.BEATEN), stops=(500,))


class Change(Plays):
    """1 of a comes on at 300 for 2, at the boards."""

    ON = (shift(1, "a", 1, 300, N - 1), shift(2, "a", 2, 100, 290))
    THEIRS = ((0, N - 1, 6, 80),)

    def tells_change(
        self, is_: dict[int, int], a: Any, b: Any, puck: Way, who: Any, **more: Any
    ) -> None:
        ways = {1: ("a", still(100, 3)), 2: ("a", still(102, 3))}
        ways |= {i: ("a", w) for i, w in enumerate(a, 11)}
        ways |= {i: ("b", w) for i, w in enumerate(b, 6)}
        self.tells("change", is_, ways, puck, who, **{"shifts": self.ON} | more)

    UP = still(150, 20), still(155, 60), still(170, 40), still(175, 30)
    HOME = still(70, 30), still(72, 55), still(150, 40), still(155, 30)
    THREE = still(102, 30), still(103, 45), still(104, 60)
    ONE = still(102, 30), still(130, 45), still(140, 60), still(160, 50)

    def test_deep_or_with_enough_back_is_covered_and_bare_is_not(self) -> None:
        self.tells_change({1: 1}, self.UP, [still(162, 30)], still(161, 30), self.THEIRS)
        self.tells_change({1: 1}, self.HOME, self.ONE, still(101, 30), self.THEIRS)
        self.tells_change({1: 0}, self.UP, self.THREE, still(101, 30), self.THEIRS)

    def test_three_on_none_just_past_the_middle_is_not_covered(self) -> None:
        """Two of a's are not seen, so nothing is said; it was yes for the middle's sake."""
        self.tells_change({}, self.UP[:2], self.THREE, still(102, 30), self.THEIRS)

    def test_a_puck_not_seen_tells_nothing(self) -> None:
        for seen in ((0, 298), (0, 304), (308, 312)):
            for a in (self.UP, self.HOME):
                self.tells_change({}, a, self.ONE, still(101, 30), self.THEIRS, seen=seen)

    def test_nothing_between_the_whistle_and_the_line_up(self) -> None:
        self.tells_change({}, self.UP, self.THREE, still(101, 30), self.THEIRS, stops=(440,))

    def test_places_too_far_off_tell_nothing(self) -> None:
        for a in (self.UP, self.HOME):
            self.tells_change({}, a, self.ONE, still(101, 30), self.THEIRS, off=900)

    def test_a_puck_on_its_way_out_does_not_count_as_deep(self) -> None:
        out: Way = lambda t: (max(60, 140 - 3 * (t - 300)), 30)
        self.tells_change({}, self.UP, [before(out, 1)], out, self.THEIRS)

    def test_a_puck_that_came_out_before_the_new_one_was_on_is_not_told_covered(self) -> None:
        puck = then(still(101, 30), 295, still(160, 30))
        shifts = (self.ON[0], shift(2, "a", 2, 100, 260))
        self.tells_change({}, self.UP, self.ONE, puck, self.THEIRS, shifts=shifts)

    def test_opponents_who_are_not_seen_may_be_coming(self) -> None:
        self.tells_change({}, self.HOME, self.THREE[:1], still(101, 30), self.THEIRS)

    def test_their_own_puck_with_nobody_back_is_not_told_no(self) -> None:
        a = [still(106.5, 30), still(150, 60), still(170, 40), still(175, 30)]
        self.tells_change({}, a, [still(130, 30)], still(101, 30), [(0, N - 1, 11, 80)])
        self.tells_change({}, self.UP, self.THREE, still(101, 30), [])

    def test_three_on_two_is_not_told_covered(self) -> None:
        b = [*self.THREE, still(150, 50)]
        self.tells_change({}, self.HOME, b, still(101, 30), self.THEIRS)

    def test_a_puck_in_the_own_end_is_not_told(self) -> None:
        a = [still(30, 30), still(35, 55), still(50, 40), still(60, 30)]
        for x in (6, 40):
            self.tells_change({}, a, [still(x + 1, 40)], still(x, 40), self.THEIRS)

    def test_one_man_short_is_not_told_no(self) -> None:
        self.tells_change({}, self.UP[:3], self.THREE, still(101, 30), self.THEIRS)

    def test_a_goalie_taken_for_a_skater_does_not_cover(self) -> None:
        a = [still(14, 42), still(70, 40), still(150, 40), still(155, 30)]
        self.tells_change({}, a, self.ONE, still(101, 30), self.THEIRS)

    def test_somebody_back_whose_side_is_not_known_is_not_nobody(self) -> None:
        a = [*self.UP, still(70, 40)]
        self.tells_change({}, a, self.THREE, still(101, 30), self.THEIRS, unsure={15: 50})

    def test_others_who_change_cover_nothing(self) -> None:
        a = [still(70, 4), still(72, 4), still(150, 40), still(155, 30)]
        shifts = (*self.ON, shift(3, "a", 11, 295, N - 1), shift(4, "a", 12, 100, 310))
        self.tells_change({}, a, self.ONE, still(101, 30), self.THEIRS, shifts=shifts)


class FirstPass(Plays):
    """2 of a has it in the own end until 300; somebody has it from 310."""

    PASS = staticmethod(then(still(30, 40), 300, lambda t: (min(60, 30 + 3 * (t - 300)), 40)))

    def tells_pass(self, is_: dict[int, int], to: str, puck: Way, x: float, **more: Any) -> None:
        ways = {
            1: ("a", still(150, 10)),
            2: ("a", still(28, 40)),
            4: (to, still(x, 40)),
            5: ("a", still(150, 40)),
            6: ("b", still(100, 40)),
            7: ("b", still(100, 60)),
        } | more.pop("ways", {})
        who = [(200, 299, 2, 80), (310, N - 1, 4, 80), *more.pop("who", [])]
        self.tells("pass", is_, ways, puck, who, **more)

    def test_a_mate_or_an_opponent_gets_it(self) -> None:
        self.tells_pass({2: 1}, "a", self.PASS, 62)
        self.tells_pass({2: 0}, "b", self.PASS, 62)
        ways = {2: ("a", still(28, 40)), 4: ("a", still(62, 40))}
        who = [(200, 299, 2, 80), (310, N - 1, 4, 80)]
        self.assertTrue(all(a["weak"] for a in self.told("pass", ways, self.PASS, who)))

    def test_a_puck_taken_off_him_is_no_pass(self) -> None:
        off_him = then(still(30, 40), 300, still(33, 40))
        self.tells_pass({}, "b", off_him, 34)

    def test_a_puck_he_carried_out_is_no_first_pass(self) -> None:
        out: Way = lambda t: (max(30, 30 + 1.2 * (t - 230)), 40)
        away = then(out, 300, lambda t: (min(140, 113 + 3 * (t - 300)), 40))
        self.tells_pass({}, "b", away, 142, ways={2: ("a", before(out, -2))})

    def test_a_puck_somebody_else_may_have_touched_is_not_told(self) -> None:
        there = {7: ("b", still(45, 41))}
        self.tells_pass({}, "a", self.PASS, 62, ways=there, who=[(301, 308, 7, 75)])

    def test_a_puck_the_goalie_may_have_touched_is_not_told(self) -> None:
        there = {7: ("b", still(45, 41))}
        more = {"ways": there, "who": [(301, 308, 7, 75)], "kinds": {7: ("goalie", 70)}}
        for to in "ab":
            self.tells_pass({}, to, self.PASS, 62, **more)

    def test_two_at_the_puck_is_nobody(self) -> None:
        self.tells_pass({}, "a", self.PASS, 62, ways={7: ("b", still(63, 41))})

    def test_a_puck_cleared_a_man_short_is_not_told_as_lost(self) -> None:
        more = {i: ("b", still(100 + i, 30)) for i in (8, 9)}
        self.tells_pass({}, "b", self.PASS, 62, ways=more)

    def test_nothing_between_the_whistle_and_the_line_up(self) -> None:
        self.tells_pass({}, "b", self.PASS, 62, stops=(455,))


if __name__ == "__main__":
    unittest.main()
