"""Corroborate prints in one uninterrupted view after motion association."""

from __future__ import annotations

import math
from bisect import bisect_left
from collections import defaultdict
from collections.abc import Iterator
from dataclasses import dataclass
from itertools import pairwise

from .paths import ContactPoint, Path
from .shirt import Key, Read, Vote, compatible, witnesses


@dataclass(slots=True)
class Track:
    points: list[ContactPoint]
    key: Key | None
    reads: dict[int, Key]
    color: int = 0


def _legible(v: Vote) -> bool:
    return (v.template and v.strength >= 0.63) or v.network > 0.71


def _familiar(paths: list[Path]) -> set[Key]:
    # Use only distinct patches from this camera window. A frequent print can
    # corroborate a pair of readings, never turn one exposure into a number.
    all_stamps: dict[Key, set[int]] = defaultdict(set)
    anchored: dict[Key, set[int]] = defaultdict(set)
    templates = set()
    for path in paths:
        for p in path.points:
            v = p.vote
            if not v or not p.strong or not _legible(v):
                continue
            all_stamps[v.key].add(v.stamp)
            if p.tick in path.reads:
                anchored[v.key].add(v.stamp)
                if v.template and v.strength >= 0.71:
                    templates.add(v.key)
    return {
        k
        for k, stamps in all_stamps.items()
        if (k in templates and len(stamps) >= 4)
        or (len(anchored[k]) >= 6 and len(stamps) >= 13)
        or len(stamps) >= 36
    }


def _support(records: list[Read], known: set[Key]) -> dict[int, Key]:
    # Short paths may have two partial views where neither is a decisive
    # local witness. Resolve them only with independent corroboration.
    candidates: dict[Key, dict[int, Read]] = defaultdict(dict)
    for r in records:
        if _legible(r.vote):
            candidates[r.vote.key].setdefault(r.vote.stamp, r)
    weights: dict[Key, float] = {}
    for key, distinct in candidates.items():
        n = len(distinct)
        if n < 2:
            continue
        aligned = any(r.vote.template for r in distinct.values())
        if not (aligned and n >= 4) and not any(
            compatible(a, b) for a, b in pairwise(distinct.values())
        ):
            continue
        strengths = sorted((r.vote.strength for r in distinct.values()), reverse=True)
        # Repeated glimpses are correlated. Only three enter at full weight.
        score = sum(strengths[:3]) + 0.41 * math.log(n)
        if key in known:
            if score > 1.56 and strengths[0] > 0.66:
                weights[key] = score
        elif n >= 3 and score > (2.35 if aligned else 3.27):
            weights[key] = score
    ranked = sorted(weights, key=weights.__getitem__, reverse=True)
    if not ranked or (len(ranked) > 1 and weights[ranked[0]] <= weights[ranked[1]] + 0.58):
        return {}
    chosen = ranked[0]
    if any(
        r.vote.key != chosen and (r.vote.template or r.vote.strength > 0.89) for r in records
    ):
        return {}
    return {r.tick: chosen for r in candidates[chosen].values()}


def _confirmed(path: Path, known: set[Key]) -> dict[int, Key]:
    if len(set(path.reads.values())) > 1:
        return {}
    records = [
        Read(p.tick, p.box, p.vote) for p in path.points if p.strong and p.vote is not None
    ]
    if len(records) < 2:
        return {}
    reads = witnesses(records)
    if not reads:
        reads = _support(records, known)
    keys = set(reads.values())
    if len(keys) != 1:
        return {}
    key = next(iter(keys))
    proof = [r.vote for r in records if r.tick in reads]
    stamps = {v.stamp for v in proof}
    # An unfamiliar print seen only by the network needs a longer run.
    # Require the weakest digit and ink of every crop to agree very
    # strongly before accepting just four independent views.
    # A fold can persist across several samples and fool all three network
    # heads at once. Don't turn a short, disputed run into a printed number.
    geometric = any(v.template for v in proof)
    if not geometric and max(reads) - min(reads) <= 6:
        competing = [r.vote for r in records if r.vote.key != key and _legible(r.vote)]
        corroborated = {
            r.vote.stamp
            for r in records
            if r.vote.key == key
            and r.vote.network > 0.84
            and min(reads) - 30 <= r.tick <= max(reads) + 30
        }
        if any(v.template or v.network >= 0.9 for v in competing) and (
            key not in known
            or len({v.stamp for v in competing}) * 2 >= len(stamps | corroborated)
        ):
            return {}
    if key not in known and not geometric:
        minimum = 4 if all(v.network >= 0.99 for v in proof) else 5
        if len(stamps) < minimum and (
            len(stamps) < 4
            or not any(
                r.vote.key == key
                and r.vote.network >= 0.84
                and r.vote.stamp not in stamps
                and 0 < min(abs(r.tick - t) for t in reads) <= 3
                for r in records
            )
        ):
            return {}
    # Admit additional matching impressions near a corroborated reading.
    # Do not chain tentative readings into an indefinite extension.
    core = sorted(reads)
    for r in records:
        if r.vote.key != key or not _legible(r.vote) or r.vote.stamp in stamps:
            continue
        at = bisect_left(core, r.tick)
        if min(abs(r.tick - t) for t in core[max(0, at - 1) : at + 1]) <= 30:
            reads[r.tick] = key
            stamps.add(r.vote.stamp)
    return reads


def label(paths: list[Path]) -> Iterator[Track]:
    groups: dict[int, list[Path]] = defaultdict(list)
    for path in paths:
        groups[path.color].append(path)
    known = {c: _familiar(group) for c, group in groups.items() if c}
    for path in paths:
        reads = _confirmed(path, known.get(path.color, set()))
        yield Track(path.points, next(iter(reads.values()), None), reads, path.color)
