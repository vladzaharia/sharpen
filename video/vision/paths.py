"""Local, bidirectional Pano association. Never emits predicted positions."""

from __future__ import annotations

import math
from collections import Counter, defaultdict
from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field
from functools import cached_property
from typing import TypeVar

from .detection import Box, Point
from .shirt import Key, Read, Vote, witnesses

Vector = tuple[float, ...]
MAX_STEPS = 12


@dataclass(eq=False, slots=True)
class ContactPoint:
    tick: int
    box: Box
    score: float
    supported: bool
    shirt: Vector
    gear: Vector
    vote: Vote | None = None
    backward: Point | None = None
    forward: Point | None = None
    crowded: bool = False
    color: int = 0
    covered: bool = False
    number: tuple[int, float] | None = None  # What the store's reader said here, and how sure.
    hint: int = 0  # What this one look says about who it is, one of `roles`.
    trunk: Vector | None = None  # The cloth's own color, with a name or without.
    behind: tuple[ContactPoint, ...] = ()  # Dropped for this one: maybe somebody half hidden.
    x: float = field(init=False)
    y: float = field(init=False)

    def __post_init__(self) -> None:
        x, y, w, h = self.box
        self.x, self.y = x + w * 0.5, y + h * 0.44

    @property
    def h(self) -> int:
        return self.box[3]

    @property
    def strong(self) -> bool:
        return self.supported and self.score >= 0.30


def _mean(values: Sequence[Vector]) -> Vector:
    return tuple(sum(v) / len(values) for v in zip(*values, strict=True))


def _velocity(obs: list[ContactPoint]) -> Point:
    p, q = obs[0], obs[-1]
    if p is q:
        return 0.0, 0.0
    return (q.x - p.x) / (q.tick - p.tick), (q.y - p.y) / (q.tick - p.tick)


@dataclass(frozen=True, slots=True)
class Boundary:
    velocity: Point
    h: float
    tunic: Vector
    gear: Vector
    exposed: Vector
    equipment: Vector

    @classmethod
    def measure(cls, points: list[ContactPoint]) -> Boundary:
        close = points[:4]
        short = points[:7]
        clear = [p for p in points if not p.crowded and p.score > 0.22]
        cloth = clear if len(points) >= 5 and len(clear) > 2 else points
        return cls(
            _velocity(close),
            sum(p.h for p in close) / len(close),
            _mean([p.shirt for p in short]),
            _mean([p.gear for p in short]),
            _mean([p.shirt for p in cloth]),
            _mean([p.gear for p in cloth]),
        )


@dataclass(eq=False)
class Path:
    points: list[ContactPoint]

    @property
    def first(self) -> ContactPoint:
        return self.points[0]

    @property
    def last(self) -> ContactPoint:
        return self.points[-1]

    @cached_property
    def start(self) -> Boundary:
        return Boundary.measure(self.points[:9])

    @cached_property
    def end(self) -> Boundary:
        return Boundary.measure(self.points[-9:][::-1])

    @cached_property
    def strong(self) -> bool:
        return any(p.strong for p in self.points)

    @cached_property
    def reads(self) -> dict[int, Key]:
        return witnesses(
            [Read(p.tick, p.box, p.vote) for p in self.points if p.vote is not None]
        )

    @cached_property
    def color(self) -> int:
        # Count direct, clear reads only. Neither digits nor sleeve/gear
        # contrast can turn an ambiguous kit into a known one.
        clear = [p for p in self.points if p.strong and not p.covered]
        votes = Counter(p.color for p in clear if p.color)
        if votes:
            shade, n = votes.most_common(1)[0]
            if n >= 3 and n >= 0.72 * votes.total() and n >= 0.12 * len(clear):
                return shade
        return 0

    @cached_property
    def key(self) -> Key | None:
        keys = set(self.reads.values())
        return next(iter(keys)) if len(keys) == 1 else None


def _edge(recent: list[ContactPoint], other: ContactPoint) -> float:
    """Motion relative to apparent height, with independent forward and return flow."""
    p = recent[-1]
    size = (p.h + other.h) * 0.5
    dx, dy = other.x - p.x, other.y - p.y
    if abs(dx) > 1.42 * size or abs(dy) > 0.85 * size:
        return math.inf
    change = abs(math.log(other.h / p.h))
    shirt = math.dist(p.shirt, other.shirt)
    if change > 0.64 or shirt > 0.72:
        return math.inf
    velocities = (
        (p.forward, other.backward) if other.tick > p.tick else (p.backward, other.forward)
    )
    error = [
        math.hypot(dx - sign * v[0], dy - sign * v[1]) / size
        for sign, v in zip((1, -1), velocities, strict=True)
        if v
    ]
    offset = math.hypot(dx, dy) / size
    old = recent[-4] if len(recent) >= 4 else recent[0]
    dt = max(1, abs(p.tick - old.tick))
    residual = math.hypot(dx - (p.x - old.x) / dt, dy - (p.y - old.y) / dt) / size
    if not error and (residual > 0.72 or offset > 1.12):
        return math.inf
    kit = math.dist(other.gear, p.gear)
    if len(recent) > 2:
        window = recent[-5:]
        smooth = math.dist(other.shirt, _mean([d.shirt for d in window]))
        if smooth > 0.63:
            return math.inf
        shirt = 0.37 * shirt + 0.63 * smooth
        kit = 0.4 * kit + 0.6 * math.dist(other.gear, _mean([d.gear for d in window]))
    motion = 0.77 * residual + 0.14 * offset if len(recent) > 1 else 0.63 * offset + 0.09
    if error:
        motion = 0.29 * motion + 0.83 * sum(error) / len(error)
    return motion + 0.67 * shirt + 0.19 * change + 0.205 * kit + 0.04 * (1 - other.score)


def _direction(
    stream: Iterable[list[ContactPoint]],
) -> dict[ContactPoint, ContactPoint]:
    recent: dict[ContactPoint, list[ContactPoint]] = {}
    links = {}
    for row in stream:
        # A single box can cover two skaters. Leave equally plausible
        # endpoints to the later gap solver, independent of input order.
        pairs = []
        for a, history in recent.items():
            for b in row:
                cost = _edge(history, b)
                if cost < 0.82:
                    pairs.append((cost, a, b))
        pairs.sort(key=lambda item: item[0])
        chosen: dict[ContactPoint, list[ContactPoint]] = {}
        contested: set[ContactPoint] = set()
        for i, (cost, a, b) in enumerate(pairs):
            if a in links or b in chosen or a in contested or b in contested:
                continue
            for j in range(i + 1, len(pairs)):
                alternative, x, y = pairs[j]
                if alternative > cost + 0.042:
                    break
                if x not in links and y not in chosen and (x is a or y is b):
                    contested.update((a, b, x, y))
            if a not in contested:
                links[a] = b
                chosen[b] = [*recent[a][-4:], b]
        recent = {p: chosen.get(p, [p]) for p in row}
    return links


def _covered(p: ContactPoint, row: list[ContactPoint]) -> bool:
    # Skating near someone creates a motion tie. A sweater is hidden only
    # if their actual box reaches into the sampled shoulder and chest area.
    x, y, w, h = p.box
    a, b, c, d = x + 0.18 * w, y + 0.15 * h, x + 0.82 * w, y + 0.53 * h
    threshold = 0.12 * (c - a) * (d - b)
    for q in row:
        if q is p:
            continue
        i, j, k, m = q.box
        width = min(c, i + k) - max(a, i)
        if width > 0 and width * (min(d, j + m) - max(b, j)) > threshold:
            return True
    return False


def bilateral(rows: list[list[ContactPoint]]) -> list[Path]:
    """Only edges chosen in both time directions become the initial paths."""
    for row in rows:
        for p in row:
            p.covered = _covered(p, row)
            p.crowded = any(
                q is not p
                and abs(p.x - q.x) < 0.71 * (p.box[2] + q.box[2])
                and abs(p.y - q.y) < 0.43 * (p.h + q.h)
                for q in row
            )
    forward = _direction(rows)
    backward = _direction(reversed(rows))
    chains = []
    active: dict[ContactPoint, Path] = {}
    for row in rows:
        current = {}
        for p in row:
            prior = backward.get(p)
            if prior is not None and forward.get(prior) is p:
                chain = active[prior]
                chain.points.append(p)
            else:
                chain = Path([p])
                chains.append(chain)
            current[p] = chain
        active = current
    return chains


def _outward(v: Point | None, speed: Point, history: bool, sign: int) -> Point | None:
    if not v:
        return speed if history else None
    x, y = v[0] * sign, v[1] * sign
    return (0.6 * x + 0.4 * speed[0], 0.6 * y + 0.4 * speed[1]) if history else (x, y)


def reverse_gap(a: Path, b: Path) -> bool:
    """A gap cannot move backward against two independent motion measurements."""
    p, q = a.last, b.first
    dt = q.tick - p.tick
    if dt < 3:
        return False
    dx, dy = q.x - p.x, q.y - p.y
    span = math.hypot(dx, dy)
    h = (p.h + q.h) * 0.5
    if span < 0.08 * h * dt:
        return False

    def against(v: Point | None, sign: int) -> bool:
        return v is not None and sign * (v[0] * dx + v[1] * dy) < -0.065 * h * span

    # A skater can turn in place. Require both the trajectory and the
    # shirt motion to oppose a substantial jump. A weak or abruptly
    # resized endpoint at a line change cannot support a long reversal.
    source = against(p.forward, 1) and against(a.end.velocity, 1)
    target = against(q.backward, -1) and against(b.start.velocity, 1)
    if (
        dt >= 5
        and (source or target)
        and (abs(math.log(p.h / q.h)) > 0.30 or not p.strong or not q.strong)
    ):
        return True
    return source and target


def distance(a: Path, b: Path) -> float:
    """Reject implausible transitions before considering any number support."""
    p, q = a.last, b.first
    dt = q.tick - p.tick
    dx, dy = q.x - p.x, q.y - p.y
    if (
        not 1 <= dt <= MAX_STEPS
        or abs(dx) > 1.4 * dt * max(p.h, q.h)
        or abs(dy) > 0.84 * dt * max(p.h, q.h)
    ):
        return math.inf
    prev, nxt = a.end, b.start
    h = (prev.h + nxt.h) * 0.5
    scale = abs(math.log(prev.h / nxt.h))
    shirt = math.dist(prev.tunic, nxt.tunic)
    if scale > 0.55 + dt * 0.035 or shirt > 0.54:
        return math.inf
    ux, uy = dx / dt, dy / dt
    direct = math.hypot(ux, uy) / h
    if direct > 1.30 or reverse_gap(a, b):
        return math.inf
    v = _outward(p.forward, prev.velocity, len(a.points) > 1, 1)
    w = _outward(q.backward, nxt.velocity, len(b.points) > 1, -1)
    errors = [math.hypot(ux - s[0], uy - s[1]) / h for s in (v, w) if s]
    motion = sum(errors) / len(errors) if errors else direct
    if motion > 0.64 + 0.015 * dt or (dt > 2 and errors and min(errors) > 0.46):
        return math.inf
    if v and w:
        mean_error = math.hypot(ux - (v[0] + w[0]) * 0.5, uy - (v[1] + w[1]) * 0.5) / h
        motion = 0.55 * motion + 0.45 * mean_error
    base = (
        motion * 0.96
        + 0.103 * direct
        + 0.22 * scale
        + shirt * 0.81
        + math.dist(prev.gear, nxt.gear) * 0.245
    )
    if len(errors) < 2:
        base += 0.04
    if not (a.strong and b.strong):
        base += 0.042
    cost = base + (dt - 1) * 0.028
    if min(len(a.points), len(b.points)) >= 5:
        clear = math.dist(prev.exposed, nxt.exposed)
        gear = math.dist(prev.equipment, nxt.equipment)
        if clear > 0.48 or gear > 0.62:
            return math.inf
        cost += 0.32 * (clear - shirt) + 0.1 * gear
    if a.key and b.key:
        if a.key != b.key:
            return math.inf
        cost -= 0.155
    return cost


T = TypeVar("T")


def best(choices: list[tuple[float, T]], margin: float) -> T | None:
    choices.sort(key=lambda pair: pair[0])
    if not choices or (len(choices) > 1 and choices[1][0] <= choices[0][0] + margin):
        return None
    return choices[0][1]


def join(paths: list[Path], steps: int, limit: float, margin: float) -> list[Path]:
    """Exclusive mutual best endpoints across short gaps. No filling in missing boxes."""
    starts: dict[int, list[Path]] = defaultdict(list)
    for b in paths:
        starts[b.first.tick].append(b)
    forward: dict[Path, list[tuple[float, Path]]] = defaultdict(list)
    backward: dict[Path, list[tuple[float, Path]]] = defaultdict(list)
    for a in paths:
        for t in range(a.last.tick + 1, a.last.tick + steps + 1):
            for b in starts.get(t, ()):
                cost = distance(a, b)
                if cost < limit + 0.11:
                    forward[a].append((cost, b))
                    backward[b].append((cost, a))
    links = {}
    for a, candidates in forward.items():
        match = best(candidates, margin)
        # A color mismatch can veto a winning edge but must never
        # promote a runner-up in a crowd.
        if (
            match
            and candidates[0][0] < limit
            and best(backward[match], margin) is a
            and not (a.color and match.color and a.color != match.color)
        ):
            links[a] = match
    incoming = set(links.values())
    out = []
    for a in paths:
        if a in incoming:
            continue
        if a not in links:
            out.append(a)
            continue
        obs = a.points[:]
        while a in links:
            a = links[a]
            obs.extend(a.points)
        out.append(Path(obs))
    return out
