"""Last checks across simultaneous marks. A veto can never expose a different number."""

from __future__ import annotations

from bisect import bisect_left
from collections import defaultdict
from dataclasses import dataclass
from itertools import pairwise
from math import dist, hypot

from .clothing import gear_cuts
from .detection import Point
from .junctions import disruption
from .paths import ContactPoint
from .shirt import Key


@dataclass(slots=True, eq=False)
class Mark:
    point: ContactPoint
    previous: ContactPoint | None
    following: ContactPoint | None
    quality: int
    shirt: Key | None
    color: int
    proof: int | None = None
    last: bool = True  # The path itself ends here. False with no following: a check cut it.


@dataclass(slots=True, eq=False)
class _Route:
    marks: list[Mark]
    witnesses: list[int]

    def outside(self, lo: int, hi: int) -> bool:
        return self.witnesses[0] >= lo or self.witnesses[-1] <= hi


def _near(p: ContactPoint, q: ContactPoint, scale: float) -> bool:
    return hypot(p.x - q.x, p.y - q.y) <= scale * (p.h + q.h) * 0.5


def _possible(a: Mark, b: Mark) -> bool:
    # Local shade only. Different clear sweaters rule out the same print.
    return not (a.color and b.color and a.color != b.color)


def _fold(route: _Route, visible: dict[int, list[Mark]], owner: dict[Mark, _Route]) -> bool:
    # A fold can cover the same digit on many consecutive frames. Check
    # the adjoining observations for a conflicting tens digit, even when
    # both the stencil and the network agreed. Never guess the hidden digit.
    marks = route.marks
    first = next((mark for mark in marks if mark.shirt), None)
    if first is None or first.shirt is None:
        return False
    number, ink = first.shirt
    if number >= 10 and any(m.color for m in marks):
        return False
    for end, delta in ((marks[0], -1), (marks[-1], 1)):
        for other in visible.get(end.point.tick + delta, []):
            if other.shirt is None or not _possible(end, other):
                continue
            rival, dark = other.shirt
            if (
                dark == ink
                and rival >= 10
                and rival != number
                and rival % 10 == number % 10
                # A short, inconsistent reading of an unseen fabric cannot
                # erase a much longer two-digit reading at the seam.
                and (number < 10 or len(owner[other].witnesses) >= len(route.witnesses))
                and _near(end.point, other.point, 0.30)
                and any(abs(t - other.point.tick) <= 2 for t in owner[other].witnesses)
            ):
                return True
    return False


def _collision(
    route: _Route, visible: dict[int, list[Mark]], owner: dict[Mark, _Route], cuts: set[Mark]
) -> None:
    # A body appearing or disappearing inside the same torso is a
    # possible switch. Nearby traffic without overlap isn't enough.
    votes: dict[Key, list[Mark]] = defaultdict(list)
    for m in route.marks:
        p = m.point
        if m.shirt and p.vote and p.vote.key != m.shirt and p.vote.network >= 0.90:
            votes[p.vote.key].append(m)
        if p.covered and route.outside(p.tick, p.tick):
            for other in visible[p.tick]:
                if (
                    other is m
                    or (m.shirt is not None and other.shirt == m.shirt)
                    or not _possible(m, other)
                    or not _near(p, other.point, 0.6)
                ):
                    continue
                if other.previous is None or other.following is None:
                    cuts.add(m)
    # Two separate, contrary images can veto a carry through a crossing.
    # They cannot supply the other player's number or prove the swap.
    for key, obs in votes.items():
        # A frozen crop between two distinct images cannot move the
        # start of a conflict. At most one observation per tick.
        for i, left in enumerate(obs):
            for right in obs[i + 1 : i + 6]:
                _contrary(key, left, right, route, visible, owner, cuts)


def _contrary(
    key: Key,
    left: Mark,
    right: Mark,
    route: _Route,
    visible: dict[int, list[Mark]],
    owner: dict[Mark, _Route],
    cuts: set[Mark],
) -> None:
    a, b = left.point, right.point
    if b.tick - a.tick > 5 or not a.vote or not b.vote or a.vote.stamp == b.vote.stamp:
        return
    for tick in range(a.tick - 2, b.tick + 3):
        for other in visible.get(tick, []):
            if other.shirt != key or not _possible(left, other) or owner[other] is route:
                continue
            if not (_near(a, other.point, 1) or _near(b, other.point, 1)):
                continue
            if route.outside(a.tick, b.tick):
                cuts.update((left, right))
            if owner[other].outside(a.tick, b.tick):
                cuts.add(other)


def _peer(mark: Mark, visible: dict[int, list[Mark]], radius: float) -> bool:
    return any(
        other is not mark and _possible(mark, other) and _near(mark.point, other.point, radius)
        for other in visible[mark.point.tick]
    )


def _opposed(a: Point, b: Point) -> bool:
    # The second vector looks *backward*. For continuing motion its
    # dot product with the forward vector should be negative.
    return a[0] * b[0] + a[1] * b[1] > 0.65 * hypot(*a) * hypot(*b)


def _handoff(left: Mark, right: Mark, others: list[Mark], reverse: bool) -> bool:
    p, q = left.point, right.point
    out = p.backward if reverse else p.forward
    into = q.forward if reverse else q.backward
    if not out or not into or not _opposed(out, into):
        return False
    h = (p.h + q.h) * 0.5
    dx, dy = q.x - p.x, q.y - p.y
    # The incoming skater explains the displacement, the outgoing one
    # does not. A different arrival must also fit the outgoing skater.
    if (
        min(hypot(*out), hypot(*into)) < 0.10 * h
        or hypot(dx - out[0], dy - out[1]) < 0.31 * h
        or hypot(dx + into[0], dy + into[1]) > 0.18 * h
    ):
        return False
    for other in others:
        if other is right or not _possible(left, other):
            continue
        prior = other.following if reverse else other.previous
        if prior and abs(q.tick - prior.tick) == 1:
            continue
        z = other.point
        # A valid stop beside a teammate can produce opposed flow.
        # Require a real overlap or a substantial change in the gear.
        if hypot(z.x - p.x - out[0], z.y - p.y - out[1]) < 0.26 * h and (
            hypot(z.x - q.x, z.y - q.y) < 0.42 * h or dist(p.gear, q.gear) > 0.4
        ):
            return True
    return False


def _change(left: Mark, right: Mark, visible: dict[int, list[Mark]]) -> bool:
    p, q = left.point, right.point
    if q.tick == p.tick + 1:
        return _handoff(left, right, visible[q.tick], False) or _handoff(
            right, left, visible[p.tick], True
        )
    if q.tick - p.tick < 3 or min(left.quality, right.quality) == 2:
        return False
    # Two or more missing samples and a weak endpoint. At the gate an
    # arriving skater can occupy the same box in the same team colors.
    # A confident detection demoted by _obscured sits on another
    # skater's missing path. Partial low-score boxes often just clip legs.
    shared = (p.strong and left.quality == 1) or (q.strong and right.quality == 1)
    if shared and max(p.h, q.h) > 1.55 * min(p.h, q.h):
        return True
    a, b = p.forward, q.backward
    return (
        left.quality == right.quality == 1
        and a is not None
        and b is not None
        and min(hypot(*a) / p.h, hypot(*b) / q.h) > 0.10
        and _opposed(a, b)
    )


def _crowded_gap(left: Mark, right: Mark, visible: dict[int, list[Mark]]) -> bool:
    # Three or more missed samples, then a contested return. The motion
    # linker can find a smooth solution even when two skaters have traded
    # places. A second clear sweater of another color is not a competitor.
    p, q = left.point, right.point
    if q.tick - p.tick < 4:
        return False
    ends = (left, right)
    if any(m.point.covered and _peer(m, visible, 0.48) for m in ends):
        return True
    cost = disruption(p, q)
    if cost < 0.89:
        return False
    radius = 0.70 if cost >= 1.25 and min(left.quality, right.quality) == 1 else 0.55
    return any(_peer(m, visible, radius) for m in ends)


def _interrupted(mark: Mark) -> bool:
    return (
        mark.previous is None
        or mark.following is None
        or mark.previous.tick + 1 != mark.point.tick
        or mark.following.tick - 1 != mark.point.tick
    )


def _rival(marks: list[Mark], i: int, visible: dict[int, list[Mark]], key: Key) -> bool:
    p = marks[i].point
    v = p.vote
    if not p.strong or not v or v.key == key or v.network <= 0.90:
        return False
    # A second independent contrary exposure is meaningful at a crossing
    # even when the other skater never has a clear enough route to label.
    local = marks[max(0, i - 4) : i + 5]
    if any(
        m.point.strong
        and (vote := m.point.vote)
        and vote.key == v.key
        and vote.stamp != v.stamp
        and vote.network > 0.90
        and abs(m.point.tick - p.tick) <= 4
        for m in local
    ):
        return any(
            m.point.covered or (m.previous is not None and m.previous.tick + 1 < m.point.tick)
            for m in local
        )
    # A lone contrary reading can be a fold. Only use it at an actual
    # overlap with the corresponding print and a disrupted trajectory.
    if v.network < 0.98 or not any(
        abs(m.point.tick - p.tick) <= 3 and m.point.covered for m in local
    ):
        return False
    rivals = [
        m
        for t in range(p.tick - 2, p.tick + 3)
        for m in visible.get(t, [])
        if m.shirt == v.key and _near(m.point, p, 1.4) and _possible(m, marks[i])
    ]
    return bool(rivals) and (
        any(_interrupted(m) for m in rivals)
        or any(
            disruption(a.point, b.point) > 0.35 or b.point.tick - a.point.tick > 1
            for a, b in pairwise(local)
        )
    )


def _overlap(
    marks: list[Mark], i: int, visible: dict[int, list[Mark]], seams: set[int]
) -> None:
    # Check a two-to-one-to-two silhouette from the missing skater's
    # perspective. A tall shared box can persist for multiple exposures
    # and may be the strongest detection on the ice.
    left = marks[i]
    a = left.point
    if not (a.strong or a.covered):
        return
    for other in visible[a.tick]:
        p, q = other.point, other.following
        if (
            other is left
            or not q
            or not (p.strong or q.strong)
            or not 2 <= q.tick - p.tick <= 5
            or not _possible(other, left)
            or not _near(p, a, 0.8)
        ):
            continue
        j = i + 1
        while j < len(marks) and marks[j].point.tick < q.tick:
            j += 1
        if j == i + 1:
            continue
        if j < len(marks) and marks[j].point.tick == q.tick:
            j += 1
        if j >= len(marks) or marks[j].point.tick > q.tick + 1:
            continue
        end = next((m for m in visible.get(q.tick, []) if m.point is q), None)
        if (
            end is None
            or not _possible(end, marks[j])
            or not any(_near(q, m.point, 0.8) for m in marks[j - 1 : j + 1])
        ):
            continue
        shared = marks[i + 1 : j]
        if not (a.covered and shared[-1].point.covered) and not any(
            m.quality == 1 and m.point.strong for m in shared
        ):
            continue
        # Demand a size change relative to both shoulders of the merge.
        before = min(m.point.h for m in marks[max(0, i - 1) : i + 1])
        after = min(m.point.h for m in marks[j : j + 2])
        if max(m.point.h for m in shared) > 1.25 * max(before, after):
            seams.update((i if a.covered else i + 1, j))


def _breaks(
    marks: list[Mark], reads: dict[int, Key], visible: dict[int, list[Mark]]
) -> set[int]:
    seams = {i for i, (a, b) in enumerate(pairwise(marks), 1) if _change(a, b, visible)}
    if len(reads) < 2:
        return seams
    key = next(iter(reads.values()))
    anchors = [i for i, m in enumerate(marks) if m.point.tick in reads]
    for i, current in enumerate(marks):
        _overlap(marks, i, visible, seams)
        if _rival(marks, i, visible, key):
            # A readable print on each side cannot authenticate the
            # island in between. Stop at the last and next real readings.
            j = bisect_left(anchors, i)
            seams.add(anchors[j - 1] + 1 if j else 0)
            seams.add(anchors[j] if j < len(anchors) else len(marks))
        if i == 0:
            continue
        left = marks[i - 1]
        if _crowded_gap(left, current, visible):
            seams.add(i)
        p = current.point
        if i + 1 == len(marks) or current.quality != 1 or not p.strong:
            continue
        # One oversized silhouette straddling two paths. Both shoulders
        # must have a plausible rival. A simple posture change is fine.
        right = marks[i + 1]
        a, b = left.point, right.point
        if (
            a.tick + 1 == p.tick == b.tick - 1
            and (a.covered or b.covered)
            and (p.h > 1.2 * max(a.h, b.h) or p.box[2] > 1.2 * max(a.box[2], b.box[2]))
            and _peer(left, visible, 0.55)
            and _peer(right, visible, 0.55)
        ):
            seams.update((i, i + 1))
    return seams


def _separate(route: _Route, seams: set[int]) -> None:
    marks = route.marks
    for i in seams:
        if 0 < i < len(marks):
            marks[i - 1].following = marks[i].previous = None
    for lo, hi in pairwise(sorted(seams | {0, len(marks)})):
        start = bisect_left(route.witnesses, marks[lo].point.tick)
        stop = bisect_left(route.witnesses, marks[hi - 1].point.tick + 1)
        if stop - start < 2:
            for m in marks[lo:hi]:
                m.shirt = None


def screen(routes: list[tuple[list[Mark], dict[int, Key]]]) -> None:
    """Remove contested labels and sever the route toward the unsupported side."""
    visible: dict[int, list[Mark]] = defaultdict(list)
    owner: dict[Mark, _Route] = {}
    active = []
    for marks, reads in routes:
        # Even a new skater with no readable number can interrupt a
        # trajectory. Weak observations can veto but never add a label.
        for m in marks:
            visible[m.point.tick].append(m)
        if not marks:
            continue
        route = _Route(marks, sorted(reads))
        if reads:
            active.append(route)
        for mark in marks:
            owner[mark] = route
    # Compute every veto before applying any. A suppressed mark must not
    # resolve an ambiguity by disappearing from the comparison.
    separations = [
        (owner[marks[0]], seams)
        for marks, reads in routes
        if marks and (seams := _breaks(marks, reads, visible))
    ]
    cuts: set[Mark] = set()
    hidden = []
    for route in active:
        if _fold(route, visible, owner):
            hidden.extend(route.marks)
        _collision(route, visible, owner, cuts)
    limits: dict[_Route, tuple[int, int]] = {}
    for m in cuts:
        r = owner[m]
        t = m.point.tick
        lo, hi = limits.get(r, (-1, r.marks[-1].point.tick + 1))
        if t < r.witnesses[0]:
            lo = max(lo, t)
        elif t > r.witnesses[-1]:
            hi = min(hi, t)
        limits[r] = (lo, hi)
    for r in active:
        if r not in limits:
            continue
        lo, hi = limits[r]
        for i, m in enumerate(r.marks):
            if not lo < m.point.tick < hi:
                hidden.append(m)
            if i and (
                r.marks[i - 1].point.tick <= lo < m.point.tick
                or r.marks[i - 1].point.tick < hi <= m.point.tick
            ):
                r.marks[i - 1].following = m.previous = None
    for m in hidden:
        m.shirt = None
    for route, breaks in separations:
        _separate(route, breaks)
    # Apply paired clothing cuts last, retaining every earlier break when
    # deciding whether either remaining fragment has two supporting reads.
    for k, seams in gear_cuts([[m.point for m in marks] for marks, _ in routes]).items():
        marks, _ = routes[k]
        boundaries = {
            i
            for i, m in enumerate(marks)
            if i and (m.previous is None or marks[i - 1].following is None)
        }
        _separate(owner[marks[0]], boundaries | seams)
