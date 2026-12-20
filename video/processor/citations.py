"""Pin published jersey citations to their own measured panorama exposures."""

from __future__ import annotations

from pathlib import Path

from reviewer.contract import Record, Scope, integer
from reviewer.evidence import Track, paired, repeated, tracks
from reviewer.frames import numeric
from vision import MAX_INPUTS

from .cache import _cut, _micros, _retained
from .contract import JobError
from .director import HEIGHT, WIDTH
from .located import ReplayColors
from .report import CLIP_FIELDS


def _center(rows: list[Record], target: int, at: float) -> list[int] | None:
    """Use the checklist's upper torso, only when the entire box is isolated."""
    boxes: dict[int, tuple[float, float, float, float]] = {}
    for i, row in enumerate(rows):
        observations = row.get("observations")
        if not isinstance(observations, list):
            return None
        for point in observations:
            if point["at"] != at:
                continue
            box = point.get("box")
            if (
                i in boxes
                or type(point["at"]) not in (int, float)
                or not isinstance(box, list)
                or len(box) != 4
                or not all(numeric(v, 0, 1) for v in box)
            ):
                return None
            x, y, w, h = box
            if not w or not h or x + w > 1 or y + h > 1:
                return None
            boxes[i] = x, y, w, h
    if target not in boxes:
        return None
    x, y, w, h = boxes.pop(target)
    if any(
        x < a + u and a < x + w and y < b + v and b < y + h for a, b, u, v in boxes.values()
    ):
        return None
    return [
        min(WIDTH - 1, round((x + w / 2) * WIDTH)),
        min(HEIGHT - 1, round((y + h / 3) * HEIGHT)),
    ]


def _points(
    original: Record, scope: Scope, actors: list[Track], read: Record, seen: list[float]
) -> tuple[int, list[list[int]]] | None:
    number, sweater = read.get("number"), read.get("sweater")
    refs = set(seen)
    if (
        not integer(number, 99)
        or not repeated(refs)
        # Check the decision as well as the two endpoints when another kit has this number.
        or not refs <= paired(scope, actors, number, False, sweater, read["at"])
    ):
        return None
    # A game-clock pair must also refer to two distinct original pictures.
    frames = [f for f in original["frames"] if f["at"] in refs]
    if (
        [f["at"] for f in frames] != seen
        or not all(type(f.get("pts")) is int for f in frames)
        or frames[0]["pts"] >= frames[1]["pts"]
    ):
        return None
    # paired() proved there is exactly one such track, in the original row order.
    target = next(
        i
        for i, t in enumerate(actors)
        if t.number == number and not t.other and t.sweater == sweater
    )
    first, last = (_center(original["tracks"], target, t) for t in seen)
    return (target, [first, last]) if first and last else None


def _map_color(
    colors: ReplayColors, target: int, original: Record, clip: Record, read: Record
) -> int | None:
    # Only the game replay gets a display color. The assignment and control
    # key in the actual review remain based on the confirmed side and number.
    number = read["number"]
    pins = dict(zip(read["seenAt"], read["jerseyPoints"], strict=True))
    stops = {read["at"]}
    for sample in clip.get("samples", []):
        if sample.get("number") == number:
            stops.update((sample["start"], sample["end"]))
    for stop in stops - pins.keys():
        center = _center(original["tracks"], target, stop)
        if center is None:
            return None
        pins[stop] = center
    return colors.at(number, pins)


def annotate(
    clips: list[Record],
    offered: list[Record],
    scope: Scope,
    replay: Record | None,
    sources: list[int],
    pano: set[int],
    root: Path | None = None,
) -> None:
    """Enrich only the allowlisted reads returned by publish(), never the proposals."""
    for clip in clips:
        clip.pop("sourceOnly", None)
        for read in clip["reads"]:
            read.pop("jerseyPoints", None)
            read.pop("mapColor", None)
    if replay is None:
        return
    originals = {c["id"]: c for c in offered}
    try:
        # Each span covers one camera uninterrupted through exact part boundaries.
        _, spans = _retained(replay, sources)
        mapped = {i for i in pano if "lens" in replay and integer(i, MAX_INPUTS - 1)}
        for i, part in zip(sources, replay["parts"], strict=True):
            if part.get("plain"):
                mapped.discard(i)
    except (JobError, KeyError, TypeError):
        spans, mapped = [], set()
    colors = (
        ReplayColors(replay, root)
        if root and mapped and scope.level == "own" and not scope.session
        else None
    )
    for clip in clips:
        if clip["angle"] != "rink":
            continue
        cited = [read for read in clip["reads"] if "seenAt" in read]
        original = originals.get(clip["id"])
        if (
            original is None
            or len(originals) != len(offered)
            or any(original.get(k) != clip[k] for k in CLIP_FIELDS)
            or not integer(original.get("inputIndex"), MAX_INPUTS - 1)
        ):
            clip["sourceOnly"] = True
            for read in cited:
                read.pop("seenAt", None)
            continue
        source = original["inputIndex"]
        try:
            first, _, last = _cut(clip)
        except (JobError, KeyError, TypeError):
            clip["sourceOnly"] = True
            for read in cited:
                read.pop("seenAt", None)
            continue
        # A second camera can show different skaters at the same timestamp.
        # Keep the original clip and its local stops, including the decision and
        # lead-in, whenever even one frame is missing from this replay angle.
        if not any(i == source and start <= first and last <= end for i, start, end in spans):
            clip["sourceOnly"] = True
        if not cited or scope.level != "own":
            continue
        actors = tracks(original, scope)
        for read in cited:
            seen = read["seenAt"]
            try:
                left, right = map(_micros, seen)
            except (JobError, TypeError, ValueError):
                read.pop("seenAt", None)
                continue
            if not first <= left < right < last:
                read.pop("seenAt", None)
                continue
            if source in mapped and not clip.get("sourceOnly"):
                match = _points(original, scope, actors, read, seen)
                if match:
                    target, read["jerseyPoints"] = match
                    if colors and scope.assigned(read["number"], False):
                        color = _map_color(colors, target, original, clip, read)
                        if color is not None:
                            read["mapColor"] = color
