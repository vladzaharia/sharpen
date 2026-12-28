"""Short, camera-relative associations. No joining through cuts or identity guesses."""

from __future__ import annotations

import math
from collections.abc import Callable, Generator, Iterator
from contextlib import ExitStack, closing
from dataclasses import dataclass, field

import cv2 as cv
import numpy as np

from . import contacts, crew, impressions, numbers, panorama, sweater
from .detection import Ahead, Detector, Player, Point, dark_points, motion
from .digits import Reader
from .jersey import Palette
from .joins import End
from .media import Image, Room, Source, decode
from .replay_tracker import MODEL_SHA256, ReplayTracker
from .screen import Capture
from .uprights import Uprights

Observer = Callable[[int, float, list[list[int]], bool], None]
Ended = Callable[[int, list[End]], None]


@dataclass(slots=True)
class Sample:
    pts: int
    ms: int
    players: dict[int, Player]
    movement: dict[int, float]
    pucks: list[Point]
    signature: bytes
    cut: bool
    goalies: list[tuple[float, float, float, float]] = field(default_factory=list)


@dataclass(slots=True)
class _Link:
    player: Player
    velocity: Point
    number: str | None
    side: str | None
    sweater: int = 0


def _feet(player: Player) -> Point:
    x, y, w, h = player.box
    return x + w / 2, y + h


def _distance(prev: _Link, player: Player, camera: Point) -> tuple[float, Point]:
    x, y = _feet(prev.player)
    nx, ny = _feet(player)
    dx, dy = nx - x - camera[0], ny - y - camera[1]
    h = player.box[3]
    if player.pano_box and prev.player.pano_box:
        # A pair can become one wide detection without changing height or
        # kit. Break the link in either direction, including on separation.
        _, _, w, bh = player.pano_box
        _, _, pw, ph = prev.player.pano_box
        ratio = (w * ph) / (pw * bh)
        if not 0.60 <= ratio <= 1 / 0.60:
            return math.inf, (dx, dy)
    size = abs(math.log(h / prev.player.box[3]))
    prediction = math.hypot(dx - prev.velocity[0], dy - prev.velocity[1]) / h
    colour = math.dist(prev.player.colour, player.colour)
    if (
        size > 0.43
        or prediction > 0.86
        or colour > 104
        or (prev.number and player.number and prev.number != player.number)
        or (prev.side and player.side and prev.side != player.side)
        or (prev.sweater and player.sweater and prev.sweater != player.sweater)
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
        self.ambiguous = False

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
        self.ambiguous = False
        for i, player in enumerate(players):
            key = _clear(backward.get(i, []))
            if key is not None and _clear(forward[key]) == i:
                old = self.active[key]
                dx, dy = shifts[key, i]
                movement[key] = math.hypot(dx, dy) / player.box[3]
                velocity = (
                    0.70 * dx + 0.30 * old.velocity[0],
                    0.70 * dy + 0.30 * old.velocity[1],
                )
                linked[key] = _Link(
                    player,
                    velocity,
                    player.number or old.number,
                    player.side or old.side,
                    player.sweater or old.sweater,
                )
            else:
                # A plausible predecessor failed the mutual match. Preserve
                # this fact even if most of the rink stayed easy to follow.
                if i in backward:
                    self.ambiguous = True
                self.serial += 1
                linked[self.serial] = _Link(
                    player, (0.0, 0.0), player.number, player.side, player.sweater
                )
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


def _session_colors(frame: Image, players: list[Player]) -> None:
    # These are independent observations on actual review detections.
    # Never convert a replay label, bridged box or registered player to evidence.
    if not any(p.number is not None for p in players):
        return
    ice = sweater.neutral_frame(frame)
    if ice is None:
        return
    boxes = [p.native_box or p.pano_box or p.box for p in players]
    for i, p in enumerate(players):
        if p.number is None:
            continue
        x, y, w, h = boxes[i]
        if (
            w < 14
            or h < 29
            or x <= 0
            or y <= 0
            or x + w >= frame.shape[1]
            or y + h >= frame.shape[0]
        ):
            continue
        if not impressions.isolated(boxes[i], (box for j, box in enumerate(boxes) if j != i)):
            continue
        region = cv.resize(frame[y : y + h, x : x + w], (14, 22), interpolation=cv.INTER_AREA)
        grid = np.asarray(cv.cvtColor(region, cv.COLOR_BGR2LAB), dtype=np.uint8)
        p.sweater = int(sweater.measure(grid, ice))


def scan(
    source: Source,
    detector: Detector,
    colors: Palette | None,
    observe: Observer | None = None,
    *,
    ended: Ended | None = None,
    screen: Capture | None = None,
) -> Generator[Sample, None, None]:
    previous = None
    last_ms = None
    tracker = Tracker()
    posts = Uprights() if source.end_scan is not None else None
    replay = (
        ReplayTracker(source, observe)
        if source.replay_tracking
        and source.window is not None
        and source.panorama
        and source.angle == "rink"
        and observe is not None
        and detector.net is not None
        else None
    )
    direct = bool(
        source.review_prints
        and source.window is not None
        and source.panorama
        and source.angle == "rink"
        and detector.net is not None
    )
    reading = numbers.reader() if direct or replay is not None else None
    read_at = -math.inf
    extra = None
    if direct and replay is None:
        try:
            extra = Reader(MODEL_SHA256)
        except ValueError:
            pass  # The legacy reader still runs on the native crop.
    puck = PuckTracker()
    top = panorama.Top()
    w, h = source.width, source.height
    pace = source.pace
    helpers = crew.size() if replay is not None else 1

    def looks(room: Room | None) -> Iterator[tuple[int, Image]]:
        film = stack.enter_context(closing(decode(source, room) if room else decode(source)))
        return pace.looks(film, float(source.time_base), pace.rates(source.fps)) if pace else film

    with (
        ExitStack() as stack,
        crew.Crew(
            looks,
            (w, h),
            colors,
            helpers,
            detector,
            reading,
            pace.up if pace else None,
            posts is not None,
        ) as measured,
        Ahead(iter(measured), detector) as frames,
    ):
        for pts, native in frames:
            told = measured.told
            ms = source.at(pts)
            image, gray = crew.shrunk(native, w, h)
            small = np.asarray(
                cv.resize(gray, (w // 4, h // 4), interpolation=cv.INTER_AREA),
                dtype=np.uint8,
            )
            (dx, dy), cut = motion(previous, small)
            camera = dx * w / small.shape[1], dy * h / small.shape[0]
            if pts in source.gaps or (
                last_ms is not None and ms - last_ms > max(375, 1800 / source.fps)
            ):
                cut = True
            if cut:
                tracker.active.clear()
                if posts:
                    posts = Uprights()
                puck.previous.clear()
                top = panorama.Top()
            seen = panorama.Proposals()
            # A review asks for numbers once a second, not at every look.
            due = cut or source.observed_at(pts) - read_at >= numbers.REVIEW - 1e-6
            if due:
                read_at = source.observed_at(pts)
            if replay is not None:
                crowd = None
                if told is not None:
                    players = candidates = told.players
                    crowd, seen = told.crowds[0], told.seen
                    marks = crowd.marks
                    if posts:
                        # A post is told by the looks before it, so only here. Whoever
                        # is left counts as measured only if a helper saw just them.
                        candidates, left = contacts.without_posts(
                            posts, native, players, crowd.offered, ms
                        )
                        crowd = next((one for one in told.crowds if one.offered == left), None)
                        marks = crowd.marks if crowd else contacts._union(left)
                else:
                    players, candidates, marks = contacts.collect(
                        detector, native, image, colors, posts, ms, top, seen
                    )
                replay.beyond = seen.clipped
                raw = replay.add(
                    native, gray, marks, candidates, source.observed_at(pts), cut, crowd
                )
                if direct:
                    single = [p for p in candidates if not p.shared]
                    boxes = {p.native_box for p in candidates if p.native_box is not None}
                    boxes.update(c.box for c in marks)
                    impressions.attach(native, single, raw, list(boxes), due, seen.clipped)
                replay.prepare(
                    ((source.observed_at(at), look) for at, look in measured.coming()), read_at
                )
            else:
                players = (
                    panorama.players(detector, native, image, colors, top, proposals=seen)
                    if source.panorama
                    else detector.players(image, gray, colors)
                )
                candidates = posts.filter(native, players, ms) if posts else players
                if direct:
                    single = [p for p in candidates if not p.shared]
                    raw = {}
                    # The old reader only where the new one does not work.
                    if extra is not None and (reading is None or reading.failed):
                        try:
                            raw = impressions.inspect(native, single, extra)
                        except ValueError:
                            extra = None
                    impressions.attach(
                        native,
                        single,
                        raw,
                        [p.native_box for p in candidates if p.native_box is not None],
                        due,
                        seen.clipped,
                    )
            if source.review_sweaters:
                _session_colors(native, candidates)
            del native
            linked, movement = tracker.update(candidates, camera)
            if replay is None and observe is not None and source.angle == "rink":
                # Emit every real exposure, including empty observations, before
                # windows or selection. Never hand out a mutable tracker object.
                rows = [
                    [key, *(p.pano_box or panorama.project(p.box, (w, h)))]
                    for key, p in linked.items()
                ]
                observe(source.index, source.observed_at(pts), rows, cut)
            # A rejected post is still a dark obstruction. Never turn its
            # removal from the skater list into a new puck candidate.
            points = told.dark if told else dark_points(gray, [p.box for p in players])
            pucks = puck.update(points, camera, w)
            signature = cv.resize(image, (24, 14), interpolation=cv.INTER_AREA).tobytes()
            sample = Sample(pts, ms, linked, movement, pucks, signature, cut, seen.goalies)
            if screen is not None:
                screen.add(sample, image, camera, ambiguous=tracker.ambiguous)
            yield sample
            previous, last_ms = small, ms
    if replay is not None:
        ends = replay.finish()
        if ended is not None:
            # Known only now: how every path stopped, and who may go on from it.
            ended(source.index, ends)
    if reading:
        reading.named()
