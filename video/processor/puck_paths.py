"""Tentative moving spots on surveyed ice, without an actor or play inference."""

from __future__ import annotations

from bisect import bisect_left
from math import hypot

from reviewer.contract import Record, integer
from reviewer.frames import numeric
from vision import MAX_INPUTS
from vision.iceplane import plane
from vision.pace import STEPS_US

from .cache import _micros, _retained
from .contract import JobError, require
from .director import HEIGHT, WIDTH, Observation

PuckPath = list[list[int]]
_MAX_PATHS = 512
_MAX_POINTS = 4096


def _measurements(
    planes: frozenset[int], observations: list[Observation]
) -> dict[int, dict[int, int]]:
    """Index the exact previous exposure on each surveyed camera, including empty frames."""
    links: dict[int, dict[int, int]] = {i: {} for i in planes if integer(i, MAX_INPUTS - 1)}
    previous: dict[int, int] = {}
    for source, at, boxes, cut in observations:
        require(integer(source, MAX_INPUTS - 1))
        if source not in links:
            continue
        prior = previous.get(source, -1)
        try:
            stamp = _micros(at)
            require(isinstance(boxes, list) and type(cut) is bool and stamp > prior)
        except JobError:
            # An ambiguous source clock cannot invalidate a separate camera.
            del links[source]
            continue
        if not cut:
            links[source][stamp] = prior
        previous[source] = stamp
    return links


def _on_ice(x: float, y: float) -> bool:
    return hypot(max(0, abs(x) - 720), max(0, abs(y) - 145)) <= 280


def _project(points: object, links: dict[int, int]) -> PuckPath:
    if not isinstance(points, list) or not 5 <= len(points) <= 168:
        return []
    path: PuckPath = []
    for point in points:
        if not isinstance(point, list) or len(point) != 3:
            return []
        at, u, v = point
        if (
            type(at) is not int
            or at not in links
            or not numeric(u, 0, WIDTH - 1)
            or not numeric(v, 0, HEIGHT - 1)
        ):
            return []
        if path:
            previous = path[-1][0]
            gap = at - previous
            if links[at] != previous or not any(abs(gap - s) <= 2_000 for s in STEPS_US):
                return []
        try:
            x, y = plane(u, v)
        except ValueError:
            return []  # Above the horizon. Never trim a path to make it fit.
        rx, ry = round(x), round(y)
        if not _on_ice(x, y) or not _on_ice(rx, ry):
            return []
        path.append([at, round(u), round(v), rx, ry])
    return path


def _select(ranked: list[tuple[float, PuckPath]]) -> list[PuckPath]:
    """Spend both limits on whole paths, with earlier measurements breaking score ties."""
    paths: list[PuckPath] = []
    remaining = _MAX_POINTS
    for _, path in sorted(ranked, key=lambda pair: (-pair[0], pair[1])):
        if len(paths) == _MAX_PATHS or remaining < 5:
            break
        if len(path) > remaining:
            continue
        first, last = path[0][0], path[-1][0]
        i = bisect_left(paths, first, key=lambda p: p[0][0])
        if (i and paths[i - 1][-1][0] >= first) or (i < len(paths) and paths[i][0][0] <= last):
            continue
        paths.insert(i, path)
        remaining -= len(path)
    return paths


def puck_paths(
    transits: object,
    replay: Record | None,
    sources: list[int],
    planes: frozenset[int],
    observations: list[Observation],
) -> list[PuckPath]:
    """Project only whole measurements in the final mapped own-team replay."""
    if not isinstance(transits, list) or not transits or not planes:
        return []
    if not isinstance(replay, dict) or "lens" not in replay:
        return []
    try:
        _, spans = _retained(replay, sources)
        # Retention joins adjacent parts on one camera. Even a flat interval
        # shorter than one sample must still break a measured path.
        flat = []
        for part in replay["parts"]:
            if part.get("plain"):
                start = _micros(part["start"])
                flat.append((start, start + _micros(part["seconds"])))
        measurements = _measurements(planes, observations)
    except (JobError, TypeError, ValueError, KeyError, ArithmeticError):
        return []

    ranked: list[tuple[float, PuckPath]] = []
    for row in transits:
        if not isinstance(row, dict) or row.keys() != {"source", "points", "score"}:
            continue
        src, score = row["source"], row["score"]
        if (
            not integer(src, MAX_INPUTS - 1)
            or src not in measurements
            or not numeric(score, 0, 100)
        ):
            continue
        path = _project(row["points"], measurements[src])
        if not path:
            continue
        first, last = path[0][0], path[-1][0]
        if not any(camera == src and a <= first and last < b for camera, a, b in spans):
            continue
        if any(a <= last and first < b for a, b in flat):
            continue
        ranked.append((score, path))
    return _select(ranked)
