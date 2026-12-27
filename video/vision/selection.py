"""Deterministic review sampling, with exposure measured in views, never events."""

from __future__ import annotations

import hashlib
import math
from bisect import bisect_left, bisect_right
from collections import Counter
from collections.abc import Callable
from dataclasses import dataclass, field

import numpy as np

from .detail import Detail, review_detail
from .media import US
from .motion_cue import movement
from .screen_priority import ScreenHint, View, audit_slots, views
from .windows import Proposal

__all__ = ["SCOUT_CONTEXT_SECONDS", "Exposure", "Pick", "ScreenHint", "select", "similar"]

SCOUT_CONTEXT_SECONDS = 60

Exposure = tuple[str | None, str] | tuple[int, int]


@dataclass(slots=True)
class Pick:
    item: Proposal
    score: float
    route: str
    detail: Detail | None = None
    focus_us: int | None = None


def similar(a: bytes, b: bytes) -> bool:
    if not a or len(a) != len(b):
        return False
    diff = np.abs(np.frombuffer(a, np.uint8).astype(np.int16) - np.frombuffer(b, np.uint8))
    return bool(diff.max() < 24 and diff.mean() < 2)


def differs(begun: bytes, whole: bytes) -> bool:
    """Marks that begin like this are never `similar` to `whole`, whatever follows them."""
    if len(begun) > len(whole):
        return True
    pairs = zip(begun, whole[: len(begun)], strict=True)
    return any(abs(a - b) >= 24 for a, b in pairs)


def _duplicates(a: Proposal, b: Proposal, routing: dict[str, View] | None = None) -> bool:
    if routing and routing[a.token].repeats(routing[b.token]):
        return True
    intersection = min(a.end_ms, b.end_ms) - max(a.start_ms, b.start_ms)
    span = max(a.end_ms, b.end_ms) - min(a.start_ms, b.start_ms)
    # Adjacent overlapping windows can centre on the same continuous track.
    # Do not use an ID across cameras, cuts or separate files.
    if (
        a.source.index == b.source.index
        and a.keys[0] == b.keys[0]
        and intersection >= 0.45 * min(a.end_ms - a.start_ms, b.end_ms - b.start_ms)
    ):
        return True
    if a.source.angle == b.source.angle and (
        intersection >= 0.60 * span or abs(a.anchor.ms - b.anchor.ms) <= 400
    ):
        return True
    # Re-encodes and shifted copies can have different filenames, source PTS,
    # or offsets. Require similar before, focal and after images, not just ice.
    return similar(a.signature, b.signature)


def _nearby(pool: list[Proposal], offered: list[Pick], kit: dict[str, bool]) -> list[Proposal]:
    """Skip renders that cannot be retained even if every offered clip is published."""
    pad = SCOUT_CONTEXT_SECONDS * US
    contexts = []
    for pick in offered:
        p = pick.item
        if kit[p.token]:
            start = p.source.measured_us(p.frames[0].pts)
            contexts.append((p.source.index, start - pad, p.source.end_us(p.end_pts) + pad))
    nearby = []
    for p in pool:
        if not kit[p.token]:
            continue
        start, end = p.source.measured_us(p.frames[0].pts), p.source.end_us(p.end_pts)
        if any(p.source.index == src and lo <= start and end <= hi for src, lo, hi in contexts):
            nearby.append(p)
    return nearby


def _end_focus(p: Proposal) -> tuple[float, int] | None:
    """Only existing cuts with a lead, a finish and the exact measured picture."""
    src = p.source
    if src.end_scan is None or not src.end_scan.hints or src.angle != "rink":
        return None
    hints = src.end_scan.hints
    start = src.measured_us(p.frames[0].pts)
    end = src.end_us(p.end_pts)
    lo = bisect_left(hints, (start + 3 * US, 0.0))
    hi = bisect_right(hints, (end - US, 1.0))
    # Prefer the longer approach when consecutive cuts contain the same moment.
    return max(
        (
            (score - 0.025 * abs((at - start) / US - 5.5), at)
            for at, score in hints[lo:hi]
            if review_detail(p, at) is not None
        ),
        default=None,
    )


@dataclass(slots=True)
class _Counts:
    visits: Counter[Exposure] = field(default_factory=Counter)
    angles: Counter[str] = field(default_factory=Counter)
    seen: set[int] = field(default_factory=set)

    def add(self, p: Proposal, groups: dict[str, Exposure], bands: dict[str, int]) -> None:
        self.visits[groups[p.token]] += 1
        self.angles[p.source.angle] += 1
        self.seen.add(bands[p.token])


def _coverage(picks: list[Pick]) -> int:
    """Measured union of the offered intervals on the common game clock."""
    spans = sorted(
        (p.source.measured_us(p.frames[0].pts), p.source.end_us(p.end_pts))
        for p in (row.item for row in picks)
    )
    cursor = spans[0][0]
    total = 0
    for start, end in spans:
        total += max(0, end - max(cursor, start))
        cursor = max(cursor, end)
    return total


def _prioritize(
    pool: list[Proposal],
    picks: list[Pick],
    bands: dict[str, int],
    focus: dict[str, float],
    tie: dict[str, bytes],
    rescore: Callable[[list[Pick]], list[Pick] | None],
    routing: dict[str, View],
) -> list[Pick]:
    """Swap single compatible windows, retaining the audit and general coverage."""
    ends = {p.token: e for p in pool if (e := _end_focus(p)) is not None}
    if not ends:
        return picks
    capacity = len(picks) // 2
    occupied = Counter(bands[c.item.token] for c in picks)

    def order(p: Proposal) -> tuple[float, float, bytes]:
        return -ends.get(p.token, (0.0, 0))[0], -p.quality, tie[p.token]

    def conflicts(a: Proposal, b: Proposal) -> bool:
        ha, hb = ends.get(a.token), ends.get(b.token)
        if ha and hb and abs(ha[1] - hb[1]) < 2 * US:
            return True
        # Even if one camera is uncalibrated, don't use a second priority
        # slot for the same moment on their common game clock.
        if a.source.index != b.source.index:
            for hint, other in ((ha, b), (hb, a)):
                if hint:
                    at = hint[1]
                    start = other.source.measured_us(other.frames[0].pts)
                    if start <= at < other.source.end_us(other.end_pts):
                        return True
        return False

    def swap(i: int, candidate: Proposal) -> bool:
        row = picks[i]
        old, new = row.item.token, candidate.token
        if (
            row.route == "audit"
            or row.detail
            or focus[old] > focus[new]
            or (routing and row.item.source.angle != candidate.source.angle)
            or (routing and routing[old].prefers_to(routing[new]))
            or (bands[old] != bands[new] and occupied[bands[old]] == 1)
        ):
            return False
        if any(
            j != i
            and (
                c.item.token == new
                or conflicts(candidate, c.item)
                or _duplicates(candidate, c.item, routing)
            )
            for j, c in enumerate(picks)
        ):
            return False
        trial = picks.copy()
        trial[i] = Pick(candidate, 0, "ranked")
        graded = rescore(trial)
        if not graded or _coverage(graded) < _coverage(picks):
            return False
        picks[:] = graded
        occupied[bands[old]] -= 1
        occupied[bands[new]] += 1
        return True

    # A general pick may already duplicate a camera's observation. Prefer
    # the audit, then the clearer approach. Use a compatible alternate if
    # one exists. Never truncate the review to force a particular event.
    keep: list[Proposal] = []
    alternatives = sorted((p for p in pool if p.token not in ends), key=order)
    for i in sorted(range(len(picks)), key=lambda n: (picks[n].route, order(picks[n].item))):
        row = picks[i]
        if row.route != "audit" and any(conflicts(row.item, other) for other in keep):
            eligible = (p for p in alternatives if bands[p.token] == bands[row.item.token])
            for p in eligible:
                if swap(i, p):
                    break
        keep.append(picks[i].item)

    promoted: list[str] = []
    for p in sorted((p for p in pool if p.token in ends), key=order):
        if len(promoted) >= capacity:
            break
        index = next((i for i, c in enumerate(picks) if c.item.token == p.token), None)
        if index is None:
            # Swap within a band, or use a spare from a repeated band.
            # Preserve at least half the original sample for general play.
            found = sum(c.item.token in ends for c in picks)
            positions = sorted(
                (
                    i
                    for i, c in enumerate(picks)
                    if c.route == "ranked"
                    and not c.detail
                    and (found < capacity or c.item.token in ends)
                ),
                key=lambda i: (bands[picks[i].item.token] != bands[p.token], picks[i].score, i),
            )
            index = next((i for i in positions if swap(i, p)), None)
        if (
            index is not None
            and picks[index].route == "ranked"
            and not any(i != index and conflicts(p, c.item) for i, c in enumerate(picks))
        ):
            picks[index].detail = review_detail(p, ends[p.token][1])
            promoted.append(p.token)

    # Offer the audit first. Respect the same score floor and exposure
    # ceilings if moving the promoted cuts up changes coverage bonuses.
    priority = {token: i for i, token in enumerate(promoted)}
    ordered = sorted(picks, key=lambda c: (c.route, priority.get(c.item.token, capacity)))
    return rescore(ordered) or picks


def _prioritize_motion(
    pool: list[Proposal],
    picks: list[Pick],
    bands: dict[str, int],
    groups: dict[str, Exposure],
    focus: dict[str, float],
    kit: dict[str, bool],
    tie: dict[str, bytes],
    routing: dict[str, View],
) -> None:
    """Only swap interchangeable review windows, preserving all score inputs."""
    paths = {p.token: c for p in pool if (c := movement(p)) and c.priority > 0}
    capacity = len(picks) // 4 - sum(c.item.token in paths for c in picks)
    if capacity <= 0 or not paths:
        return
    offered = {c.item.token for c in picks}
    seen = _coverage(picks)

    def digits(p: Proposal) -> Counter[tuple[str, int]]:
        return Counter(
            (n, p.lane(k)) for k in p.keys if (n := p.labels(k, "number")[0]) is not None
        )

    priority = sorted(
        (p for p in pool if p.token in paths and p.token not in offered and kit[p.token]),
        key=lambda p: (-paths[p.token].priority, tie[p.token]),
    )
    for candidate in priority:
        new = candidate.token
        for i, pick in enumerate(picks):
            p = pick.item
            old = p.token
            if (
                pick.route != "ranked"
                or pick.detail
                or old in paths
                or (routing and routing[old].prefers_to(routing[new]))
                or candidate.source is not p.source
                or bands[old] != bands[new]
                or groups[old] != groups[new]
                or focus[old] != focus[new]
                or p.quality != candidate.quality
                or not digits(p) <= digits(candidate)
            ):
                continue
            at = paths[new].at
            if any(
                i != j
                and (
                    _duplicates(other.item, candidate, routing)
                    or other.item.source.measured_us(other.item.frames[0].pts)
                    <= at
                    < other.item.source.end_us(other.item.end_pts)
                )
                for j, other in enumerate(picks)
            ):
                continue
            trial = picks.copy()
            trial[i] = Pick(candidate, pick.score, pick.route)
            span = _coverage(trial)
            if span >= seen:
                picks[i] = trial[i]
                seen = span
                capacity -= 1
                if not capacity:
                    return
                break


def select(
    pool: list[Proposal],
    limit: int,
    expected: str | None,
    numbers: set[str] | None = None,
    *,
    review_limit: int | None = None,
    screen: dict[int, ScreenHint] | None = None,
    include_goalies: bool = True,
) -> list[Pick]:
    """Use observed time bands and views as strata. Periods and identities are unknown."""
    review = limit if review_limit is None else review_limit
    if not pool or not 0 < review <= limit:
        return []
    strata = min(review, len(pool))
    ordered = sorted(pool, key=lambda c: (c.anchor.ms, c.token))
    bands = {p.token: i * strata // len(pool) for i, p in enumerate(ordered)}
    tie = {p.token: hashlib.sha256(p.token.encode()).digest() for p in pool}
    focus = {}
    kit = {}
    groups: dict[str, Exposure] = {}
    for p in pool:
        side = p.labels(p.keys[0], "side")[0]
        number = p.focus_print(p.keys[0])
        # Even repeated jersey evidence is only a balancing hint.
        # Known numbers can prioritize an already readable jersey. They
        # cannot fill an unreadable digit, assign a person, or override colour.
        side_match = expected is not None and side == expected
        # Anonymous clips remain available locally. A paid game review also
        # requires repeated evidence for the scheduled kit in the chosen view.
        kit[p.token] = (
            expected is None
            or side_match
            or any(p.labels(k, "side")[0] == expected for k in p.keys[1:])
        )
        number_match = numbers is not None and number is not None and number in numbers
        # An explicitly empty roster can use the local Pano reader. Keep the
        # existing empty-set weighting on other views in the same job.
        targets = None if not numbers and p.source.review_prints else numbers
        direct = (
            (side_match or (p.source.review_sweaters and number is not None))
            if targets is None
            else number_match and (expected is None or side_match)
        )
        # Share exposure counts across direct and carried looks at a
        # print. Keep same-number skaters in different jerseys separate.
        # A replay hint never supplies a missing kit or fills a linked slot.
        hint = p.hints.get(p.keys[0])
        tentative = None
        if hint and not number and (expected is None or side_match):
            tentative = f"{hint.number}@{hint.color}" if expected is None else hint.number
        useful = tentative and (targets is None or tentative in targets)
        focus[p.token] = 1.0 if direct else 0.75 if useful else 0.5
        group = number or tentative
        groups[p.token] = (side, group) if group else (p.source.index, bands[p.token])
    out: list[Pick] = []
    audit = math.ceil(0.15 * strata) if strata >= 5 else 0
    audit_bands: dict[str, int] = {}
    occupied: set[int] = set()
    checked: set[int] = set()

    routing = views(pool, screen) if screen else {}
    if routing:
        # Never offer a routed review against a missing kit or below the
        # technical quality floor, even when the other windows run out.
        pool = [p for p in ordered if kit[p.token] and 65 <= p.quality <= 100]
        if not pool:
            return []
        audit, audit_bands = audit_slots(pool, routing, review)
        occupied = {bands[p.token] for p in pool if routing[p.token].rank[0] >= 2}

    initial = pool
    counts = _Counts()

    def score(p: Proposal, state: _Counts) -> float:
        n = state.visits[groups[p.token]]
        coverage = 20 if n == 0 else 10 if n < 3 else 0
        variety = 7.5 * (
            (p.source.angle not in state.angles) + (bands[p.token] not in state.seen)
        )
        return round(0.30 * p.quality + 25 * focus[p.token] + coverage + variety, 2)

    def rescore(trial: list[Pick]) -> list[Pick] | None:
        state = _Counts()
        result = []
        for row in trial:
            p = row.item
            grade = score(p, state)
            if (row.route != "audit" and grade < 40) or state.visits[groups[p.token]] >= 12:
                return None
            state.add(p, groups, bands)
            result.append(Pick(p, grade, row.route, row.detail))
        return result

    # A quick action near the posts can fall entirely between the one-second
    # pictures. Preserve the native-cadence end check on calibrated skater
    # scrimmages. It is never a goal detector or an attribution.
    ends = {
        p.token: end_focus
        for p in initial
        if routing and expected is None and review >= 5 and (end_focus := _end_focus(p))
    }
    support_due = end_due = crease_due = False

    def rank(
        p: Proposal,
    ) -> tuple[bool, bool, bool, bool, float, int, int, bool, bool, bool, float, float, bytes]:
        grade = score(p, counts)
        level, context, paired, direct, near = (
            routing[p.token].rank if routing else (0, 0, False, False, False)
        )
        return (
            grade < 40,
            crease_due and not routing[p.token].crease,
            bool(routing) and bands[p.token] in counts.seen,
            support_due and not routing[p.token].off_puck,
            -ends[p.token][0] if end_due and p.token in ends else 0.0,
            -level,
            -context,
            not paired,
            not direct,
            not near,
            -grade,
            -p.quality,
            tie[p.token],
        )

    def remaining(candidates: list[Proposal], choice: Proposal) -> list[Proposal]:
        return [
            p
            for p in candidates
            if counts.visits[groups[p.token]] < 12
            and not (p.source.angle == "goalie" and counts.angles["goalie"] >= 12)
            and not _duplicates(p, choice, routing)
        ]

    # Reserve one eligible ranked view before drawing audits. Even an audit
    # spends exposure capacity and can take the last view of a jersey.
    first_audit = 1 if routing else 0

    def draw(p: Proposal) -> tuple[int, bool, bool, int, bytes]:
        if not routing:
            return 0, False, False, 0, tie[p.token]
        # Prefer uncovered parts of the game, then the nearest audit stratum.
        # A stable hash breaks ties independently of the ranking score.
        view = routing[p.token]
        repeated = bool(view.resets) and checked.issuperset(view.resets)
        return (
            1 if repeated else view.rank[0],
            repeated,
            bands[p.token] in occupied,
            abs(audit_bands[p.token] - (len(out) - first_audit)),
            tie[p.token],
        )

    def take(cap: int) -> None:
        nonlocal pool, support_due, end_due, crease_due
        crease = (
            sum(row.route == "ranked" and routing[row.item.token].crease for row in out)
            if routing
            else 0
        )
        ranked = sum(row.route == "ranked" for row in out)
        end_reads = sum(row.item.token in ends for row in out)
        support = (
            sum(row.route == "ranked" and routing[row.item.token].off_puck for row in out)
            if routing
            else 0
        )
        while pool and len(out) < cap:
            eligible = [p for p in pool if kit[p.token]] or pool
            route = "audit" if first_audit <= len(out) < first_audit + audit else "ranked"
            # Give at least every fourth ranked opportunity to play away
            # from the puck when represented in an eligible time band.
            # Include a clear net sequence in the paid pass, including scouting
            # and practice. Preserve the audit draw, grade and exposure limits.
            crease_due = bool(routing) and include_goalies and ranked // 6 >= crease
            support_due = bool(routing) and (ranked + 1) // 4 > support
            end_due = bool(ends) and (ranked + 1) // 2 > end_reads
            choice = min(eligible, key=draw if route == "audit" else rank)
            grade = score(choice, counts)
            if route == "ranked" and grade < 40:
                break
            out.append(Pick(choice, grade, route))
            if routing:
                end_reads += int(choice.token in ends)
                checked.update(routing[choice.token].resets)
                occupied.add(bands[choice.token])
                if route == "ranked":
                    ranked += 1
                    support += int(routing[choice.token].off_puck)
                    crease += int(routing[choice.token].crease)
            counts.add(choice, groups, bands)
            pool = remaining(pool, choice)

    take(review)
    if routing and audit:
        # Offer audits first unless changing the order loses a ranked view.
        out = rescore(sorted(out, key=lambda row: row.route)) or out
    before = [row.item.token for row in out]
    # Measure the available sample after all ordinary exposure, quality and
    # duplicate checks. Never spend against the raw number of proposals.
    if review == limit or routing:
        if (
            expected is None
            and len(out) >= 5
            and any(p.source.end_scan and p.source.end_scan.hints for p in initial)
        ):
            out = _prioritize(initial, out, bands, focus, tie, rescore, routing)
        if len(out) >= 4 and any(p.source.transits for p in initial):
            _prioritize_motion(initial, out, bands, groups, focus, kit, tie, routing)
    if review < limit and len(out) == review:
        # Derive cache eligibility from the final funded cuts after any swaps.
        if before != [row.item.token for row in out]:
            counts = _Counts()
            pool = initial
            for row in out:
                counts.add(row.item, groups, bands)
                pool = remaining(pool, row.item)
        pool = _nearby(pool, out, kit)
        take(limit)
    if routing:
        for pick in out:
            if pick.route == "ranked":
                pick.focus_us = routing[pick.item.token].focus_us
    return out
