"""Deterministic review sampling, with exposure measured in views, never events."""

from __future__ import annotations

import hashlib
import math
from collections import Counter
from dataclasses import dataclass

import numpy as np

from .media import US
from .windows import Proposal

SCOUT_CONTEXT_SECONDS = 60

Exposure = tuple[str | None, str] | tuple[int, int]


@dataclass(slots=True)
class Pick:
    item: Proposal
    score: float
    route: str


def similar(a: bytes, b: bytes) -> bool:
    if not a or len(a) != len(b):
        return False
    diff = np.abs(np.frombuffer(a, np.uint8).astype(np.int16) - np.frombuffer(b, np.uint8))
    return bool(diff.max() < 24 and diff.mean() < 2)


def _duplicates(a: Proposal, b: Proposal) -> bool:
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


def select(
    pool: list[Proposal],
    limit: int,
    expected: str | None,
    numbers: set[str] | None = None,
    *,
    review_limit: int | None = None,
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
        number = p.labels(p.keys[0], "number")[0]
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
        direct = (
            side_match if numbers is None else number_match and (expected is None or side_match)
        )
        focus[p.token] = 1.0 if direct else 0.5
        groups[p.token] = (side, number) if number else (p.source.index, bands[p.token])
    visits: Counter[Exposure] = Counter()
    angles: Counter[str] = Counter()
    seen = set()
    out: list[Pick] = []
    audit = math.ceil(0.15 * strata) if strata >= 5 else 0

    def score(p: Proposal) -> float:
        n = visits[groups[p.token]]
        coverage = 20 if n == 0 else 10 if n < 3 else 0
        variety = 7.5 * ((p.source.angle not in angles) + (bands[p.token] not in seen))
        return round(0.30 * p.quality + 25 * focus[p.token] + coverage + variety, 2)

    while pool and len(out) < limit:
        if len(out) == review:
            # Continue the same duplicate and exposure limits. Publication
            # still checks the actual approved windows and retained frames.
            pool = _nearby(pool, out, kit)
            if not pool:
                break
        eligible = [p for p in pool if kit[p.token]] or pool
        if len(out) < audit:
            choice = min(eligible, key=lambda p: tie[p.token])
            route = "audit"
        else:
            choice = min(eligible, key=lambda p: (-score(p), -p.quality, tie[p.token]))
            route = "ranked"
            if score(choice) < 40:
                break
        out.append(Pick(choice, score(choice), route))
        visits[groups[choice.token]] += 1
        angles[choice.source.angle] += 1
        seen.add(bands[choice.token])
        pool = [
            p
            for p in pool
            if visits[groups[p.token]] < 12
            and not (p.source.angle == "goalie" and angles["goalie"] >= 12)
            and not _duplicates(p, choice)
        ]
    return out
