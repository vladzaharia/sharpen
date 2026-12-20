"""Separate a shared box after two same-kit skaters collapse into a single detection."""

from bisect import bisect_right
from collections import Counter, defaultdict
from collections.abc import Iterator
from statistics import median

from .crossings import _fit
from .paths import ContactPoint, Path, distance
from .prints import Track, label


def _area(p: ContactPoint) -> int:
    return p.box[2] * p.h


def _collapse(a: Track, b: Track) -> tuple[int, int] | None:
    # Require two incoming observations, brief expansion, then a real exit.
    p, pts = a.points[-1], b.points
    t = p.tick
    if t - pts[0].tick < 3 or len(a.points) < 4:
        return None
    k = bisect_right(pts, t, key=lambda z: z.tick)
    if k < 4 or pts[k - 1].tick != t:
        return None
    x = pts[k - 1]
    if not (p.strong and x.strong and p.crowded and x.crowded):
        return None
    entering = (a.points[-4:], pts[k - 4 : k])
    if any(row[0].tick != t - 3 for row in entering):
        return None
    threshold = 1.5 * max(median(map(_area, row)) for row in entering)
    j = k
    while j < len(pts) and _area(pts[j]) >= threshold:
        j += 1
    if not 2 <= j - k <= 5 or j + 4 > len(pts) or pts[j + 3].tick != t + j - k + 4:
        return None
    if min(map(_area, pts[k:j])) < 1.5 * median(map(_area, pts[j : j + 4])):
        return None
    left, top, w, h = pts[k].box
    if all(left < z.x < left + w and top < z.y < top + h for z in (p, x)):
        return k, j
    return None


def _proof(track: Track, at: int) -> set[int]:
    return {
        z.vote.stamp
        for z in track.points
        if abs(z.tick - at) <= 100
        and z.tick in track.reads
        and z.vote
        and z.vote.key == track.key
        and z.color == track.color
        and z.strong
        and not z.crowded
    }


def _safe(a: Track, b: Track, k: int, j: int, tracks: list[Track]) -> bool:
    p, q = a.points[-1], b.points[j]
    if not (a.key and a.color and a.color == b.color == p.color == q.color):
        return False
    if any(z.color and z.color != a.color for z in b.points[:k]):
        return False
    if not all(z.strong for z in b.points[k : j + 4]):
        return False
    if (
        a.key != b.key
        or not a.reads
        or not b.reads
        or min(b.reads) < q.tick
        or max(a.reads) >= b.points[0].tick
        or p.tick - b.points[0].tick > 11
    ):
        return False
    before = _proof(a, p.tick)
    if len(before) < 3 or len(_proof(b, q.tick) - before) < 3:
        return False
    left, other, right = Path(a.points[-9:]), Path(b.points[:k]), Path(b.points[j : j + 9])
    cost = _fit(left, right)
    if cost >= 0.45 or distance(left, right) >= 0.55 or _fit(other, right) <= cost + 0.10:
        return False
    # Require an independent, different-number exit. Do not assign that
    # number to the anonymous lead. Any competing endpoint can veto.
    exits = []
    for c in tracks:
        if c is a or c is b:
            continue
        start, end = c.points[0], c.points[-1]
        if (
            start.tick <= q.tick + 2
            and end.tick >= b.points[0].tick
            and c.key
            and c.key[0] == a.key[0]
        ):
            return False
        if p.tick - 3 <= end.tick <= p.tick and _fit(Path(c.points[-9:]), right) <= cost + 0.10:
            return False
        if p.tick < start.tick <= q.tick + 2:
            tail = Path(c.points[:9])
            if _fit(left, tail) <= cost + 0.10:
                return False
            if start.tick >= q.tick and _fit(other, tail) < 0.55:
                exits.append(c)
    if len(exits) != 1:
        return False
    c = exits[0]
    return (
        c.key is not None
        and c.key[0] != a.key[0]
        and c.color == a.color
        and c.points[0].strong
        and c.points[0].color in (0, a.color)
        and len(_proof(c, c.points[0].tick)) >= 3
    )


def _entrances(tracks: list[Track]) -> Iterator[tuple[int, int]]:
    # A detector often loses BOTH numbers as skaters come together. Test
    # the silhouettes independently of whether either print is legible.
    ending: dict[int, list[int]] = defaultdict(list)
    for i, track in enumerate(tracks):
        p = track.points[-1]
        if p.strong and p.crowded and len(track.points) >= 4:
            ending[p.tick].append(i)
    for r, b in enumerate(tracks):
        for q in b.points[3:-6]:
            if q.strong and q.crowded:
                for i in ending.get(q.tick, ()):
                    yield i, r


def _apart(track: Track, points: list[ContactPoint]) -> Track:
    # Do not borrow color or votes from the other side of a collision.
    partial = Path(points)
    reads = {t: v for t, v in track.reads.items() if points[0].tick <= t <= points[-1].tick}
    if not reads or (track.color and partial.color != track.color):
        return Track(points, None, {}, partial.color)
    if reads == track.reads:
        return Track(points, track.key, reads, partial.color)
    proof = next(label([partial]))
    return proof if proof.key == track.key else Track(points, None, {}, partial.color)


def repair(tracks: list[Track]) -> list[Track]:
    """Keep every observation. Detach shared boxes even if a return fails."""
    candidates = []
    shared: dict[int, set[int]] = defaultdict(set)
    for i, r in _entrances(tracks):
        span = _collapse(tracks[i], tracks[r])
        if span:
            candidates.append((i, r, *span))
            shared[r].update(range(*span))
    used = Counter(z for i, r, _, _ in candidates for z in (i, r))
    # A long trajectory can include more than one collision. Retain each
    # clear stretch in between, but never reconnect competing entrances.
    out: dict[int, list[Track]] = {}
    for r, indices in shared.items():
        b = tracks[r]
        out[r] = []
        start = 0
        for k in sorted(indices):
            if k > start:
                out[r].append(_apart(b, b.points[start:k]))
            out[r].append(Track([b.points[k]], None, {}))
            start = k + 1
        out[r].append(_apart(b, b.points[start:]))
    for i, r, k, j in candidates:
        if used[i] != 1 or used[r] != 1:
            continue
        a, b = tracks[i], tracks[r]
        if out[r][-1].key and _safe(a, b, k, j, tracks):
            out[i] = [Track(a.points + b.points[j:], a.key, a.reads | b.reads, a.color)]
            out[r].pop()
    return [z for i, c in enumerate(tracks) for z in out.get(i, [c])]
