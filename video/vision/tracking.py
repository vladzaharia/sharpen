"""Short, camera-relative associations. No joining through cuts or identity guesses."""

from __future__ import annotations

import math
from collections.abc import Generator
from contextlib import closing
from dataclasses import dataclass

import cv2 as cv
import numpy as np

from .detection import Detector, Player, Point, dark_points, motion
from .jersey import Palette
from .media import Source, decode


@dataclass(slots=True)
class Sample:
    pts: int
    ms: int
    players: dict[int, Player]
    movement: dict[int, float]
    pucks: list[Point]
    signature: bytes
    cut: bool


@dataclass(slots=True)
class _Link:
    player: Player
    velocity: Point
    number: str | None
    side: str | None


def _feet(player: Player) -> Point:
    x, y, w, h = player.box
    return x + w / 2, y + h


def _distance(prev: _Link, player: Player, camera: Point) -> tuple[float, Point]:
    x, y = _feet(prev.player)
    nx, ny = _feet(player)
    dx, dy = nx - x - camera[0], ny - y - camera[1]
    h = player.box[3]
    size = abs(math.log(h / prev.player.box[3]))
    prediction = math.hypot(dx - prev.velocity[0], dy - prev.velocity[1]) / h
    colour = math.dist(prev.player.colour, player.colour)
    if (
        size > 0.43
        or prediction > 0.86
        or colour > 104
        or (prev.number and player.number and prev.number != player.number)
        or (prev.side and player.side and prev.side != player.side)
    ):
        return math.inf, (dx, dy)
    return prediction + size * 0.50 + colour / 340, (dx, dy)


def _clear(matches: list[tuple[float, int]]) -> int | None:
    matches.sort()
    if not matches or matches[0][0] > 0.94:
        return None
    if len(matches) > 1 and matches[1][0] - matches[0][0] < 0.16:
        return None
    return matches[0][1]


class Tracker:
    def __init__(self) -> None:
        self.active: dict[int, _Link] = {}
        self.serial = 0

    def update(
        self, players: list[Player], camera: Point
    ) -> tuple[dict[int, Player], dict[int, float]]:
        # Only mutual, unambiguous nearest neighbours survive an association.
        forward: dict[int, list[tuple[float, int]]] = {}
        backward: dict[int, list[tuple[float, int]]] = {}
        shifts = {}
        for prior, previous in self.active.items():
            for i, player in enumerate(players):
                distance, shift = _distance(previous, player, camera)
                if math.isfinite(distance):
                    forward.setdefault(prior, []).append((distance, i))
                    backward.setdefault(i, []).append((distance, prior))
                    shifts[prior, i] = shift
        linked: dict[int, _Link] = {}
        movement: dict[int, float] = {}
        for i, player in enumerate(players):
            key = _clear(backward.get(i, []))
            if key is not None and _clear(forward[key]) == i:
                old = self.active[key]
                dx, dy = shifts[key, i]
                movement[key] = math.hypot(dx, dy) / player.box[3]
                velocity = (0.70 * dx + 0.30 * old.velocity[0], 0.70 * dy + 0.30 * old.velocity[1])
                linked[key] = _Link(
                    player, velocity, player.number or old.number, player.side or old.side
                )
            else:
                self.serial += 1
                linked[self.serial] = _Link(player, (0.0, 0.0), player.number, player.side)
        self.active = linked
        return {key: link.player for key, link in linked.items()}, movement


class PuckTracker:
    def __init__(self) -> None:
        self.previous: list[tuple[Point, Point | None]] = []

    def update(self, points: list[Point], camera: Point, width: int) -> list[Point]:
        """Require three measured positions with consistent residual velocity."""
        current: list[tuple[Point, Point | None]] = []
        proposals = []
        for x, y in points:
            best = math.inf
            velocity = None
            for (px, py), last in self.previous:
                dx, dy = x - px - camera[0], y - py - camera[1]
                speed = math.hypot(dx, dy)
                if speed <= max(1.5, width * 0.002):
                    # A static mark takes precedence over a passing hypothesis.
                    best, velocity = math.inf, None
                    break
                if speed > width * 0.16:
                    continue
                residual = math.dist((dx, dy), last) if last else math.inf
                error = residual / max(speed, 4.0)
                if error < 0.32 and residual < width * 0.016:
                    if error < best:
                        best, velocity = error, (dx, dy)
                elif not math.isfinite(best) and (
                    velocity is None or speed < math.hypot(*velocity)
                ):
                    velocity = (dx, dy)
            if math.isfinite(best):
                proposals.append((best, (x, y)))
            current.append(((x, y), velocity))
        self.previous = current
        return [point for _, point in sorted(proposals)[:3]]


def scan(
    source: Source, detector: Detector, colors: Palette | None
) -> Generator[Sample, None, None]:
    previous = None
    last_ms = None
    tracker = Tracker()
    puck = PuckTracker()
    w, h = source.width, source.height
    with closing(decode(source)) as frames:
        for pts, image in frames:
            ms = source.at(pts)
            gray = np.asarray(cv.cvtColor(image, cv.COLOR_BGR2GRAY), dtype=np.uint8)
            small = np.asarray(
                cv.resize(gray, (w // 4, h // 4), interpolation=cv.INTER_AREA), dtype=np.uint8
            )
            (dx, dy), cut = motion(previous, small)
            camera = dx * w / small.shape[1], dy * h / small.shape[0]
            if pts in source.gaps or (
                last_ms is not None and ms - last_ms > max(375, 1800 / source.fps)
            ):
                cut = True
            if cut:
                tracker.active.clear()
                puck.previous.clear()
            players = detector.players(image, gray, colors)
            linked, movement = tracker.update(players, camera)
            points = dark_points(gray, [p.box for p in players])
            pucks = puck.update(points, camera, w)
            signature = cv.resize(image, (24, 14), interpolation=cv.INTER_AREA).tobytes()
            yield Sample(pts, ms, linked, movement, pucks, signature, cut)
            previous, last_ms = small, ms
