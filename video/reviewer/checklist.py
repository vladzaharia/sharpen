"""The first reader's checks from the same camera and the actual supplied views."""

from __future__ import annotations

import re
from collections import Counter
from dataclasses import dataclass

from .contract import SWEATERS, Jersey, Record, Scope, shirt_color
from .evidence import Track, repeated
from .frames import Frame, numeric


@dataclass(frozen=True, slots=True)
class Candidate:
    key: Jersey
    direct: bool
    detail: str


def _centers(row: Record, frames: list[Frame], times: set[float]) -> str | None:
    # No text, identifiers, predicted boxes or out-of-packet timestamps.
    found: dict[float, str] = {}
    by_frame = {f.at: i for i, f in enumerate(frames, 1)}
    points = row.get("observations")
    if not isinstance(points, list) or len(points) > 8:
        return None
    for point in points:
        if not isinstance(point, dict):
            continue
        t = point.get("at")
        if type(t) not in (int, float) or t not in times or t not in by_frame:
            continue
        box = point.get("box")
        if not isinstance(box, list) or len(box) != 4 or not all(numeric(v, 0, 1) for v in box):
            return None
        x, y, w, h = box
        if not w or not h or x + w > 1.00001 or y + h > 1.00001 or t in found:
            return None
        found[t] = f"{by_frame[t]}@{round(100 * (x + w / 2))},{round(100 * (y + h / 3))}"
    if not repeated(set(found)):
        return None
    return f"{found[min(found)]} {found[max(found)]}"


def _candidate(
    scope: Scope, row: Record, actor: Track, frames: list[Frame]
) -> Candidate | None:
    if actor.other:
        return None
    supplied = {f.at for f in frames}
    shade = actor.sweater
    n = actor.number
    joint = actor.kit & actor.digits & supplied
    direct = n is not None and repeated(joint)
    suggestion = row.get("visual")
    if suggestion is not None:
        if not isinstance(suggestion, dict):
            return None
        raw = suggestion.get("number")
        color = suggestion.get("sweater")
        at = suggestion.get("at")
        if (
            not isinstance(raw, str)
            or not re.fullmatch("0|[1-9][0-9]?", raw)
            or not shirt_color(color)
            or not isinstance(at, list)
            or len(at) > 8
            or (n is not None and int(raw) != n)
            or (shade is not None and shade != color)
        ):
            return None
        n, shade = int(raw), color
        measured = {
            t for t in at if type(t) in (int, float) and t in actor.seen and t in supplied
        }
        if not direct:
            joint = measured if scope.session else measured & actor.kit
    elif not direct:
        return None
    if n is None or (scope.session and shade is None) or not repeated(joint):
        return None
    key = (n, shade if scope.session else None)
    if key in scope.disputed:
        return None
    where = _centers(row, frames, joint)
    if not where:
        return None
    label = SWEATERS[shade] if shade else scope.side
    source = "crop" if direct else "track"
    return Candidate(key, direct, f"{source} {label} #{n} {where}")


def checks(scope: Scope, clip: Record, actors: list[Track], frames: list[Frame]) -> list[str]:
    """Never consult the assignment list or include it in provider input."""
    if scope.level != "own" or clip["angle"] != "rink" or clip.get("visualChecks") is not True:
        return []
    rows = clip.get("tracks")
    if not isinstance(rows, list) or len(rows) != len(actors) or len(rows) > 16:
        return []
    proposals = [
        result
        for row, actor in zip(rows, actors, strict=True)
        if isinstance(row, dict)
        and (result := _candidate(scope, row, actor, frames)) is not None
    ]
    counts = Counter(c.key for c in proposals)
    visible = []
    for c in sorted(proposals, key=lambda c: not c.direct):
        n, _ = c.key
        if counts[c.key] != 1 or any(
            t.number == n and not t.other and scope.session and t.sweater is None
            for t in actors
        ):
            continue
        visible.append(c.detail)
    return visible[:4]
