"""Own-team replay marks only. No person, roster, event or shift assignment."""

from __future__ import annotations

import math
from bisect import bisect_left
from collections import Counter, deque
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field
from typing import TYPE_CHECKING

import numpy as np

from . import fixed, garment, hidden, joins, numbers, panorama, roles, sweater
from .contacts import Contact, legible
from .crossings import link
from .detection import PEOPLE, Box, Player, Point
from .digits import Reader
from .iceplane import Survey
from .intermediate import reconnect
from .jersey_anchor import read_box
from .junctions import disruption
from .media import US, Image, Source
from .occlusion import repair
from .paths import MAX_STEPS, ContactPoint
from .prints import Track, label
from .shirt import Key, Vote, vote
from .transits import TransitScan
from .visibility import Mark as _Mark
from .visibility import screen

if TYPE_CHECKING:
    from .crew import Crowd, Look

Observer = Callable[[int, float, list[list[int]], bool], None]
# Small, local two-digit reader trained on synthetic lettering only.
MODEL_SHA256 = "1f1533eb471dcb902494e23f2fa888dc9e4776ab3030e66e379beff90559962f"
# Bound memory independently of fixture length. Re-evaluate the seam with
# evidence on both sides; preserve only links agreed by both windows.
_ICE_BATCH = 25
_BLOCK = 96 * _ICE_BATCH
_CONTEXT = 8 * _ICE_BATCH


@dataclass(slots=True)
class _Row:
    at: float
    cut: bool
    points: list[ContactPoint]


def _cost(p: ContactPoint, q: ContactPoint) -> float:
    # Uncertainty grows faster at gaps and when two boxes can contain the
    # same shirt. Short, quiet links are still bounded in both directions.
    dt = q.tick - p.tick
    size = abs(math.log(p.h / q.h))
    change = math.dist(p.shirt, q.shirt)
    gear = math.dist(p.gear, q.gear)
    return (
        0.47 * dt
        + 3.456 * (dt - 1)
        + 22 * max(0.0, size - 0.20)
        + 14 * max(0.0, change - 0.28)
        + 2 * max(0.0, disruption(p, q) - 0.59)
        + 0.6 * max(0.0, gear - 0.47)
        + (0.12 if p.crowded or q.crowded else 0)
    )


def _marks(path: Track) -> list[_Mark]:
    points = path.points
    colors = [
        p.tick
        for p in points
        if p.strong and p.color == path.color and not p.covered and path.color
    ]
    key = path.key
    start = min(path.reads, default=0)
    end = max(path.reads, default=0)
    previous = None
    travel = 0.0
    distance = []
    known = []
    for p in points:
        if previous:
            travel += _cost(previous, p)
        if key and p.tick in path.reads:
            known.append(travel)
        distance.append(travel)
        previous = p
    out = []
    for i, p in enumerate(points):
        # Retain weak boxes only within a supported trajectory. Mark them
        # separately so a user can never initiate a follow on a weak spot.
        quality = 2 if p.strong and points[-1].tick - points[0].tick >= 3 else 1
        shirt = None
        # Cap a one-sided estimate at 22 seconds even on a smooth path.
        # A bracketed reading can last longer. Every gap shortens both.
        if key and quality == 2 and start - 110 <= p.tick <= end + 110:
            j = bisect_left(known, distance[i])
            near = min(
                (abs(distance[i] - v) for v in known[max(0, j - 1) : j + 1]),
                default=math.inf,
            )
            if near <= 90 or (0 < j < len(known) and near <= 150):
                shirt = key
        # Keep the color stable through turns but withhold it if no
        # recent clear fabric supports this part of the trajectory.
        shade = 0
        if colors:
            pos = bisect_left(colors, p.tick)
            if any(abs(t - p.tick) <= 15 for t in colors[max(0, pos - 1) : pos + 1]):
                shade = path.color
        out.append(
            _Mark(
                p,
                points[i - 1] if i else None,
                points[i + 1] if i + 1 < len(points) else None,
                quality,
                shirt,
                shade,
                p.vote.stamp
                if shirt and p.vote and path.reads.get(p.tick) == p.vote.key == shirt
                else None,
                i + 1 == len(points),
            )
        )
    return out


def _obscured(by_tick: dict[int, list[_Mark]]) -> None:
    # A detector sometimes returns one box around two bodies. A missing
    # skater's route can veto a choice, never supply a measurement or ID.
    for marks in by_tick.values():
        for m in marks:
            p, q = m.point, m.following
            if q is None or not 1 < q.tick - p.tick <= MAX_STEPS:
                continue
            paired = p.strong and q.strong
            if not paired:
                # One frame can cover both players at the start or end of
                # a clear run. A weaker edge can veto this reading only
                # across one miss, with an independent strong end.
                weak = p if q.strong else q
                if not (
                    (p.strong or q.strong)
                    and q.tick - p.tick == 2
                    and weak.supported
                    and weak.crowded
                ):
                    continue
            for t in range(p.tick + 1, q.tick):
                w = (t - p.tick) / (q.tick - p.tick)
                x, y = p.x + w * (q.x - p.x), p.y + w * (q.y - p.y)
                for other in by_tick.get(t, []):
                    if not paired and (
                        other.previous
                        and other.following
                        and other.previous.strong
                        and other.following.strong
                    ):
                        continue
                    b = other.point
                    if abs(x - b.x) <= b.box[2] * 0.50 and abs(y - b.y) <= b.h * 0.36:
                        other.quality = 1


def _visible(marks: list[_Mark]) -> list[_Mark]:
    # A duplicate reading is not resolved by track age or roster order.
    # A common ink does not imply the same sweater. An unreadable
    # sweater can match any color and therefore vetoes both numbers.
    counts = Counter((m.shirt[0], m.color) for m in marks if m.shirt)
    totals = Counter(m.shirt[0] for m in marks if m.shirt)
    for m in marks:
        if m.shirt:
            n = m.shirt[0]
            rivals = counts[n, m.color] + counts[n, 0] if m.color else totals[n]
            if rivals > 1 or m.quality < 2:
                m.shirt = None
    marks.sort(key=lambda m: (-m.quality, -m.point.score, m.point.box))
    return marks[:PEOPLE]


def _screened(tracks: list[Track]) -> dict[int, list[_Mark]]:
    by_tick: dict[int, list[_Mark]] = {}
    routes = [(_marks(t), t.reads) for t in tracks]
    for marks, _ in routes:
        for mark in marks:
            by_tick.setdefault(mark.point.tick, []).append(mark)
    _obscured(by_tick)
    for tick, marks in by_tick.items():
        by_tick[tick] = _visible(marks)
    screen(routes)
    return by_tick


def _screen_paths(rows: list[list[ContactPoint]]) -> dict[int, list[_Mark]]:
    protected: set[ContactPoint] = set()
    paths = link(rows, protected=protected)
    protected.update(p for path in paths for p in path.points[1:-1])
    original = repair(list(label(paths)))
    joined = reconnect(original, observations=rows, protected=protected)
    baseline = _screened(original)
    if original is joined:
        return baseline
    # A newly bracketed sighting must never heal a separate veto or carry
    # through an earlier gap. Restrict new labels to the unbroken run that
    # touches one of the two new edges, and run all duplicate checks again.
    previous = {m.point: m for batch in baseline.values() for m in batch}
    owner = {p: i for i, t in enumerate(original) for p in t.points}
    eligible = set()
    for t in joined:
        for i, p in enumerate(t.points[1:], 1):
            q = t.points[i - 1]
            if owner[q] == owner[p]:
                continue
            for endpoint, step in ((q, -1), (p, 1)):
                z = endpoint
                while z in previous:
                    eligible.add(z)
                    witness = previous[z]
                    next_point = witness.previous if step < 0 else witness.following
                    if (
                        next_point is None
                        or next_point.tick != z.tick + step
                        or owner[next_point] != owner[z]
                    ):
                        break
                    z = next_point
    result = _screened(joined)
    for marks in result.values():
        for m in marks:
            old = previous.get(m.point)
            if not old:
                m.shirt = None
                continue
            if old.shirt != m.shirt and (old.shirt or m.point not in eligible or not m.color):
                m.shirt = None
            if (
                m.previous
                and old.previous is not m.previous
                and owner[m.previous] == owner[m.point]
            ):
                m.previous = None
            if (
                m.following
                and old.following is not m.following
                and owner[m.following] == owner[m.point]
            ):
                m.following = None
    return result


@dataclass(slots=True)
class _Return:
    source: ContactPoint
    serial: int
    key: Key | None
    color: int


@dataclass(slots=True)
class _Overlay:
    at: float
    cut: bool
    row: list[list[int]]
    proof: dict[int, int]


@dataclass(slots=True)
class Segment:
    """Delay the replay overlay only. The original review scan stays streaming."""

    index: int
    size: tuple[int, int]
    observe: Observer
    serial: int = 0
    frames: list[_Row] = field(default_factory=list)
    waiting: dict[ContactPoint, _Return] = field(default_factory=dict)
    first: int = 0
    cloth: list[tuple[ContactPoint, Image]] = field(default_factory=list)
    pending: list[_Overlay] = field(default_factory=list)
    confirmed: set[int] = field(default_factory=set)
    shown: dict[int, int] = field(default_factory=dict)
    # Every path that stopped, and the last looks whose paths may still have.
    ends: list[joins.End] = field(default_factory=list)
    names: dict[ContactPoint, tuple[int, float, _Return]] = field(default_factory=dict)
    reads: dict[int, list[tuple[float, int]]] = field(default_factory=dict)
    numbers: dict[int, list[tuple[float, int, float]]] = field(default_factory=dict)
    worn: dict[int, list[tuple[float, int, sweater.Trunk]]] = field(default_factory=dict)
    settle: Callable[[], None] | None = None  # Reads that still wait are done first.
    # As they were found, to tell the things of the rink by.
    found: deque[list[ContactPoint]] = field(default_factory=lambda: deque(maxlen=_BLOCK))

    def _shades(self) -> None:
        # A five-second local ice baseline with no state across cuts.
        codes = sweater.classify([grid for _, grid in self.cloth])
        trunks = sweater.trunks([grid for _, grid in self.cloth])
        for (point, _), code, trunk in zip(self.cloth, codes, trunks, strict=True):
            point.color, point.trunk = code, trunk
        self.cloth.clear()

    def add(
        self,
        at: float,
        cut: bool,
        points: list[ContactPoint],
        fabrics: list[Image] | None = None,
    ) -> None:
        if self.frames and (cut or not 0.099999 <= at - self.frames[-1].at <= 0.300001):
            self.finish()
            cut = True
        # One print can appear in two overlapping proposals. Do not let
        # either trajectory use it to establish or extend a reading.
        for p in points:
            if not p.vote:
                continue
            x, y, w, h = p.box
            cx, cy = x + p.vote.x * w, y + p.vote.y * h
            for q in points:
                if q is p:
                    continue
                u, v, a, b = q.box
                if u < cx < u + a and v + 0.06 * b < cy < v + 0.58 * b:
                    p.vote = None
                    break
        self.frames.append(_Row(at, cut, points))
        self.found.append(points)
        if fabrics is not None:
            self.cloth.extend((p, f) for p, f in zip(points, fabrics, strict=True) if p.strong)
            if len(self.frames) % _ICE_BATCH == 0:
                self._shades()
        if len(self.frames) == _BLOCK:
            self._flush(_BLOCK - _CONTEXT)
            self.frames = self.frames[_BLOCK - 2 * _CONTEXT :]
            self.first = _CONTEXT

    def _publish(self, final: bool) -> None:
        # The overlap is evaluated twice. A future reading used by the
        # first window may be suppressed in the next, or survive on a
        # different skater. Count only distinct prints on the final track
        # after all occlusion, color, duplicate and boundary decisions.
        first: dict[int, int] = {}
        for sample in self.pending:
            for serial, stamp in sample.proof.items():
                if first.setdefault(serial, stamp) != stamp:
                    self.confirmed.add(serial)
        stop = len(self.pending) if final else max(0, len(self.pending) - _CONTEXT)
        for sample in self.pending[:stop]:
            for spot in sample.row:
                if spot[0] not in self.confirmed:
                    spot[7] = -1
                spot[0] = self.shown.get(spot[0], spot[0])
            self.observe(self.index, sample.at, sample.row, sample.cut)
        del self.pending[:stop]
        keep = {r.serial for r in self.waiting.values()}
        keep.update(spot[0] for sample in self.pending for spot in sample.row)
        self.confirmed.intersection_update(keep)
        self.shown = {k: v for k, v in self.shown.items() if k in keep}

    def _open(self, p: ContactPoint) -> tuple[_Return, list[int]] | None:
        # The end of a path shown by the block before, while it is still held back.
        # Only a block that sees past the seam may be sure who goes on from there.
        # An end that already went on elsewhere stays with what both blocks agreed.
        if p in self.names:
            _, at, prior = self.names[p]
            for sample in self.pending:
                for spot in sample.row if sample.at == at else ():
                    if spot[0] == prior.serial and not spot[6]:
                        return prior, spot
        return None

    def _flush(self, stop: int, *, final: bool = False) -> None:
        if self.settle:
            self.settle()
        self._shades()
        things = fixed.things(self.found, self.size[0])  # Told anew each time.
        for frame in self.frames:
            frame.points = fixed.without(frame.points, things, self.size[0])
        rows = [r.points for r in self.frames]
        by_tick = _screen_paths(rows)
        found = joins.extend(by_tick, rows, self.size[0])
        joined = {j.after.point for j in found if j.outcome == "sure"}
        hidden.fill(by_tick, PEOPLE)
        for frame in self.frames[self.first : stop]:
            row = []
            proof: dict[int, int] = {}
            points = frame.points
            marks = by_tick.get(points[0].tick, []) if points else []
            if frame.cut:
                self.waiting.clear()
            for m in marks:
                p = m.point
                prior = self.waiting.pop(p, None)
                late = None
                if prior is None and p in joined and m.previous:
                    late = self._open(m.previous)
                    prior = late[0] if late else None
                back = 0
                key = m.shirt
                color = m.color
                if (
                    prior
                    and prior.source is m.previous
                    and (not prior.color or not color or prior.color == color)
                    and (not prior.key or not key or prior.key == key)
                ):
                    back = p.tick - prior.source.tick
                    if late:
                        late[1][6] = back
                    serial = prior.serial
                    key = prior.key or key
                    color = prior.color or color
                    if p in joined:
                        # A join keeps the marker. It never lets one side's
                        # reading confirm or number the other.
                        self.serial += 1
                        self.shown[self.serial] = self.shown.get(serial, serial)
                        serial = self.serial
                else:
                    self.serial += 1
                    serial = self.serial
                ahead = 0
                shown = _Return(p, serial, key, color)
                if m.following:
                    ahead = m.following.tick - p.tick
                    self.waiting[m.following] = shown
                if m.shirt and m.proof is not None and m.quality == 2:
                    proof[serial] = m.proof
                path = self.shown.get(serial, serial)
                self.names[p] = path, frame.at, shown
                if p.vote:
                    self.reads.setdefault(path, []).append((frame.at, p.vote.key[0]))
                if p.number:
                    self.numbers.setdefault(path, []).append((frame.at, *p.number))
                if p.trunk:
                    name = m.color if p.color == m.color else 0
                    self.worn.setdefault(path, []).append((frame.at, name, p.trunk))
                box = panorama.project(p.box, self.size)
                row.append(
                    [
                        serial,
                        *box,
                        back,
                        ahead,
                        m.shirt[0] if m.shirt else -1,
                        m.quality,
                        m.color,
                        p.hint,
                    ]
                )
            # Only the next measured return can consume an outstanding link.
            if points:
                self.waiting = {p: v for p, v in self.waiting.items() if p.tick > points[0].tick}
            self.pending.append(_Overlay(frame.at, frame.cut, row, proof))
        self._close(by_tick, found, self.frames[:stop], final)
        self._publish(final)

    def _close(
        self,
        by_tick: dict[int, list[_Mark]],
        found: list[joins.Join],
        frames: list[_Row],
        final: bool,
    ) -> None:
        # Somebody may go on from the last looks of a block in the next one, so
        # those paths wait for it. The end of the film ends them all.
        looks = {r.points[0].tick: r.points for r in self.frames if r.points}
        # Looks at an empty rink count too. They have no box to tell their number.
        latest = max((r.points[0].tick - i for i, r in enumerate(frames) if r.points), default=0)
        latest += len(frames) - 1
        marks = {m.point: m for row in by_tick.values() for m in row}
        on: dict[ContactPoint, list[joins.Join]] = {}
        for join in found:
            # A sure one that was not made, at the seam of two blocks, is still named.
            if join.after.point in self.names and join.chance:
                on.setdefault(join.before.point, []).append(join)
        for p in {path: p for p, (path, *_) in self.names.items()}.values():
            if latest - p.tick < MAX_STEPS and not final:
                continue
            path, at, _ = self.names[p]
            mark = marks.get(p)
            if p.tick == latest:
                why = "film"
            else:
                why = (
                    joins.reason(mark, looks.get(p.tick + 1, []), self.size[0]) if mark else "lost"
                )
            links = [
                joins.Link(path, self.names[j.after.point][0], min(j.chance, 99), j.by)
                for j in sorted(on.get(p, ()), key=lambda j: -j.chance)
            ]
            self.ends.append(
                joins.End(
                    path,
                    at,
                    why,
                    tuple(links),
                    tuple(self.reads.pop(path, ())),
                    tuple(self.numbers.pop(path, ())),
                    tuple(self.worn.pop(path, ())),
                )
            )
        self.names = {p: n for p, n in self.names.items() if latest - p.tick < MAX_STEPS}

    def finish(self) -> None:
        if self.frames:
            self._flush(len(self.frames), final=True)
            self.confirmed.clear()
            self.shown.clear()
            self.frames.clear()
            self.waiting.clear()
            self.names.clear()
            self.found.clear()
            self.first = 0


class Sight:
    """What one picture on its own says of everybody in it."""

    def __init__(self) -> None:
        self.reader: Reader | None = None
        try:
            self.reader = Reader(MODEL_SHA256)
        except ValueError:
            # A missing or incompatible network must not discard the game.
            pass

    def points(
        self, native: Image, contacts: list[Contact]
    ) -> tuple[list[ContactPoint], list[Image]]:
        """Everybody, at tick 0, and the cloth each of them wears."""
        boxes = [p.box for p in contacts]
        fabrics: list[Image] = []
        colors = garment.describe(native, boxes, fabrics=fabrics)
        guesses = None
        if self.reader:
            try:
                guesses = self.reader.predict(native, boxes)
            except ValueError:
                self.reader = None
        kinds = [c.kind for c in contacts if c.kind is not None]
        hints = roles.hint(
            native,
            np.array(boxes, np.int64).reshape(-1, 4),
            kinds if len(kinds) == len(contacts) else None,
        )
        points = []
        for i, (c, (shirt, gear)) in enumerate(zip(contacts, colors, strict=True)):
            evidence = None
            if not c.shared:
                mark = read_box(native, c.box) if c.primary else None
                evidence = vote(native, c.box, mark, guesses[i] if guesses else None)
            point = ContactPoint(0, c.box, c.score, c.ice, shirt, gear, evidence)
            point.hint = hints[i]
            point.behind = tuple(ContactPoint(0, box, 0.0, False, (), ()) for box in c.behind)
            points.append(point)
        return points, fabrics


class ReplayTracker:
    def __init__(self, source: Source, observe: Observer):
        if not source.panorama:
            raise ValueError("Expected a panorama")
        self.source = source
        source.measured_plane = False
        self.survey = (
            Survey(source.window.end_us)
            if source.replay_tracking and source.window and source.panorama.measured
            else None
        )
        source.transits = []
        self.motion = (
            TransitScan()
            if self.survey and source.angle == "rink" and 29.9 <= source.fps <= 30.1
            else None
        )
        self.size = source.panorama.size
        self.segment = Segment(source.index, self.size, observe)
        self.direct = source.review_prints
        self.tick = 0
        self.gray: Image | None = None
        self.last: list[ContactPoint] = []
        self.at = 0.0
        self.forward: list[Point | None] | None = None
        self.sight = Sight()
        self.numbers = numbers.reader()
        self.pace = numbers.Pace()
        self.beyond: list[Box] = []  # Cut off by the lower edge, yet in front of others.
        if self.numbers:
            self.segment.settle = self.numbers.flush

    def add(
        self,
        native: Image,
        gray: Image,
        contacts: list[Contact],
        players: list[Player],
        at: float,
        cut: bool,
        told: Crowd | None = None,
    ) -> dict[Box, Vote]:
        # Only original single-exposure readings can go to review. No
        # trajectory, identities, derived colors, or carried numbers.
        immediate: dict[Box, Vote] = {}
        if self.gray is not None and not 0.099999 <= at - self.at <= 0.300001:
            cut = True
        if self.survey:
            self.survey.sample(native, at, cut)
        boxes = [p.box for p in contacts]
        if self.motion:
            self.motion.add(native, boxes, round(at * US), cut)
        points, fabrics = (
            (told.points, told.fabrics) if told else self.sight.points(native, contacts)
        )
        for c, point in zip(contacts, points, strict=True):
            point.tick = self.tick
            for one in point.behind:
                one.tick = self.tick
            if self.direct and c.primary and c.ice and c.score > 0.30 and point.vote:
                immediate[c.box] = point.vote
        if self.numbers:
            clear = {
                p.box: p
                for p, c in zip(points, contacts, strict=True)
                if c.primary and c.ice and not c.shared
            }

            def heard(box: Box, said: tuple[int, float], at_look: dict = clear) -> None:
                at_look[box].number = said

            self.pace.look(self.numbers, native, at, clear, boxes + self.beyond, cut, heard)
        if self.gray is not None and not cut and self.last and points:
            forward = self.forward
            if forward is None:
                forward = garment.flow(self.gray, gray, [p.box for p in self.last], self.size)
            backward = told.backward if told else None
            if backward is None:
                backward = garment.flow(gray, self.gray, boxes, self.size)
            for p, move in zip(self.last, forward, strict=True):
                p.forward = move
            for p, move in zip(points, backward, strict=True):
                p.backward = move
        self.segment.add(at, cut, points, fabrics)
        self.gray, self.last, self.at = gray, points, at
        self.forward = told.forward if told else None
        self.tick += 1
        return immediate

    def prepare(self, looks: Iterable[tuple[float, Look]], read_at: float) -> None:
        """Have the numbers read that the next looks, each with its second, will ask for.
        `read_at`: when a review last asked for everybody's.
        """
        if self.numbers is None or self.numbers.helper is None:
            return
        looks = list(looks)
        rows = []
        for at, look in looks:
            marks = look.crowds[0].marks
            rows.append((at, legible(marks), [c.box for c in marks] + look.seen.clipped))
        wanted = []
        for (at, look), awake in zip(looks, self.pace.awake(rows), strict=True):
            due = self.direct and at - read_at >= numbers.REVIEW - 1e-6
            if due:
                read_at = at
            crops = [look.crops.get(box) for box in (look.crops if due else awake)]
            wanted.append(([crop for crop in crops if crop], due))
        self.numbers.prepare(wanted)

    def finish(self) -> list[joins.End]:
        """Every path that stopped, for whoever puts whole shifts together."""
        self.segment.finish()
        if self.survey:
            self.source.measured_plane = self.survey.finish()
            self.survey = None
        if self.motion:
            self.source.transits = self.motion.finish(self.source.measured_plane)
            self.motion = None
        self.last = []
        self.gray = None
        return self.segment.ends
