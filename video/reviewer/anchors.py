"""Reserve simultaneous kit and digit citations before filling temporal gaps."""

from __future__ import annotations

from collections import Counter
from collections.abc import Callable
from dataclasses import replace
from itertools import combinations, pairwise

from .checklist import _candidate
from .contract import Record, Scope
from .evidence import Track, repeated
from .frames import Frame


def anonymous_views(
    scope: Scope, clip: Record, actors: list[Track], frames: list[Frame]
) -> tuple[list[set[float]], list[Track]]:
    """Return optional picture times and the observations safe to ask about."""
    if (
        scope.links
        or scope.level != "own"
        or clip["angle"] != "rink"
        or clip.get("visualChecks") is not True
    ):
        return [], actors
    if not scope.session and (
        not scope.colors or set(scope.colors["home"]) == set(scope.colors["away"])
    ):
        return [], []
    rows = clip.get("tracks")
    if not isinstance(rows, list) or len(rows) != len(actors) or len(rows) > 16:
        return [], []

    # Check the whole clip before dropping any pictures. A conflicting or
    # disputed print cannot qualify, and a carried hint can only veto a pair.
    candidates = [
        _candidate(scope, row, actor, frames) if isinstance(row, dict) else None
        for row, actor in zip(rows, actors, strict=True)
    ]
    counts = Counter(c.key for c in candidates if c is not None)
    available = {f.at for f in frames}
    pairs = []
    visible = []
    for actor, candidate in zip(actors, candidates, strict=True):
        times: set[float] = set()
        if candidate and counts[candidate.key] == 1:
            times = actor.seen & available
            number, color = candidate.key
            for rival in actors:
                if rival is actor or rival.other or rival.number != number:
                    continue
                # Even a track with no usable check can be a second wearer.
                # Distinct colors can share a view only when both prints are clear.
                if rival.sweater is None or rival.sweater == color:
                    times.clear()
                    break
                times -= rival.seen - (rival.digits & rival.kit)
        # Preserve row alignment for checks on the final subset. Removing a
        # rival's picture must never make a formerly ambiguous print unique.
        safe = replace(actor, seen=times, kit=actor.kit & times, digits=actor.digits & times)
        visible.append(safe)
        joint = safe.digits & safe.kit
        if candidate and candidate.direct and repeated(joint):
            pairs.append(joint)
    return pairs, visible


def select_views(
    frames: list[Frame],
    needed: set[float],
    pairs: list[set[float]],
    limit: Callable[[list[Frame]], bool],
) -> list[Frame]:
    """Keep the prevalidated required views and the fewest extras for maximum coverage."""
    best = [f for f in frames if f.at in needed]
    if not pairs:
        return best

    # At most eight frames with opening, focus and closure fixed: <= 32 subsets.
    # Score each timing set independently. A frame may support several wearers,
    # but two single sightings from different tracks never make a pair.
    evidence = {frozenset(pair) for pair in pairs}
    optional = [f.at for f in frames if f.at not in needed and any(f.at in p for p in evidence)]
    best_score: tuple[int, int, list[int], list[int]] | None = None
    for count in range(len(optional) + 1):
        for extra in combinations(optional, count):
            times = needed.union(extra)
            spans = sorted(
                round((max(hits) - min(hits)) * 1000)
                for pair in evidence
                if repeated(hits := times.intersection(pair))
            )
            # Prefer wide separation even for the weakest pair, then even
            # spacing across the play. Chronological enumeration breaks ties.
            gaps = sorted(round((b - a) * 1000) for a, b in pairwise(sorted(times)))
            score = (len(spans), -count, spans, gaps)
            if best_score is not None and score <= best_score:
                continue
            candidate = [f for f in frames if f.at in times]
            if not count or limit(candidate):
                best, best_score = candidate, score
        if best_score is not None and best_score[0] == len(evidence):
            break
    return best
