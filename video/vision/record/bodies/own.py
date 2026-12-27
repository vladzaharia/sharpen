"""Whose points a look has, where two players stand close.

The network reads whoever is in front, so the cut-out of somebody half hidden may show
the player before them. Two readings that agree joint by joint are one body. It belongs
to the path that it fits, by that path's looks before and after; the other path has no
points at that moment.
"""

from __future__ import annotations

from collections.abc import Sequence
from typing import NamedTuple

import numpy as np

from vision.record.bodies.join import RATE
from vision.record.bodies.space import Bools, Floats, film
from vision.rinkmap import Camera

# Distances are in heights of a player.
_ONE = 0.13  # Two readings this close are one body. Two that touch are at 0.25 or more.
_LIKE = 0.22  # A reading this close to what is expected of somebody may be theirs.
_NEAR = 1.0  # From one place to the other, or they have nothing to do with each other.
_BETTER = 0.6  # Another path's reading fits that path better by this much.
_HOLD = RATE  # Moments: what somebody looked like tells no more than this far.
_LEAST = 4  # Points that both have.
_TALL = 6.0  # Feet.


class Path(NamedTuple):
    first: int  # The moment of the first spot.
    spots: Floats
    looks: Floats  # Rows of `kept`, in order.


def _on(spots: Floats) -> Floats:
    """The places after the last one, on at the pace of the last half second."""
    back = min(5, len(spots) - 1)
    pace = (spots[-1] - spots[-1 - back]) / max(back, 1)
    return spots[-1] + np.arange(1, _HOLD + 1)[:, None] * pace


class _Body:
    """One path's readings, each from the place on the ice at its moment."""

    def __init__(self, path: Path, camera: Camera, least: float) -> None:
        # A path may end where the finder saw one box for two. Who was there went on.
        ends = [_on(path.spots[::-1])[::-1], path.spots, _on(path.spots)]
        self.first, self.looks = path.first - _HOLD, path.looks
        spots = np.concatenate(ends)
        level = np.column_stack((spots, np.zeros(len(spots))))
        self.foot = film(camera, level)
        top = film(camera, level + [0, 0, _TALL])
        self.tall = np.linalg.norm(top - self.foot, axis=1)
        self.at = np.floor(path.looks[:, 0] * RATE + 0.5).astype(int)
        got = path.looks[:, 1:43].reshape(-1, 14, 3)
        self.points, self.ok = got[:, :, :2], got[:, :, 2] >= least
        self.row = {int(at): i for i, at in enumerate(self.at)}
        self.unsure: set[int] = set()

    def place(self, at: int) -> Floats | None:
        """Where they stand on the canvas, while they are looked at or nearly."""
        if len(self.at) and self.at[0] - _HOLD <= at <= self.at[-1] + _HOLD:
            i = at - self.first
            return self.foot[i] if 0 <= i < len(self.foot) else None
        return None

    def expected(self, at: int) -> tuple[Floats, Bools] | None:
        """Their points at a moment, from the nearest looks at them that are sure."""
        i = int(np.searchsorted(self.at, at))
        sides = []
        for some in (range(i - 1, -1, -1), range(i, len(self.at))):
            for j in some:
                if abs(self.at[j] - at) > _HOLD:
                    break
                if self.at[j] != at and j not in self.unsure:
                    if 0 <= self.at[j] - self.first < len(self.foot):
                        sides.append(j)
                    break
        foot = self.place(at)
        if not sides or foot is None:
            return None
        rows = [self.points[j] - self.foot[self.at[j] - self.first] for j in sides]
        if len(sides) == 1:
            return foot + rows[0], self.ok[sides[0]]
        a, b = sides
        w = (at - self.at[a]) / (self.at[b] - self.at[a])
        return foot + rows[0] * (1 - w) + rows[1] * w, self.ok[a] & self.ok[b]

    def off(self, points: Floats, ok: Bools, at: int) -> float:
        """How far a reading is from what is expected of them."""
        expected = self.expected(at)
        return _apart(points, ok, *expected, self.tall[at - self.first]) if expected else np.inf


def _apart(a: Floats, a_ok: Bools, b: Floats, b_ok: Bools, tall: float) -> float:
    both = a_ok & b_ok
    if both.sum() < _LEAST:
        return np.inf
    return float(np.median(np.linalg.norm(a[both] - b[both], axis=1)) / tall)


def own(paths: Sequence[Path], camera: Camera, least: float) -> list[Floats]:
    """The looks of each path, without those that show somebody else."""
    bodies = [_Body(path, camera, least) for path in paths]
    # Each reading that may be another path's: who has it, who else, and when.
    asked: list[tuple[int, int, int]] = []
    for at in sorted({at for body in bodies for at in body.row}):
        here = [(n, foot) for n, b in enumerate(bodies) if (foot := b.place(at)) is not None]
        if len(here) < 2:
            continue
        feet = np.array([foot for _, foot in here])
        tall = np.array([bodies[n].tall[at - bodies[n].first] for n, _ in here])
        far = np.linalg.norm(feet[:, None] - feet, axis=2) / tall
        for i, j in zip(*np.nonzero(np.triu(far < _NEAR, 1)), strict=True):
            n, m = here[i][0], here[j][0]
            a, b = bodies[n], bodies[m]
            k, q = a.row.get(at), b.row.get(at)
            if k is None and q is None:
                continue
            if k is not None and q is not None:
                if _apart(a.points[k], a.ok[k], b.points[q], b.ok[q], tall[i]) > _ONE:
                    continue
                b.unsure.add(q)
            elif k is None:
                n, m, k = m, n, q
            assert k is not None
            bodies[n].unsure.add(k)
            asked.append((at, n, m))
    lost: list[set[int]] = [set() for _ in bodies]
    more: list[list[Floats]] = [[] for _ in bodies]
    for at, n, m in asked:
        a, b = bodies[n], bodies[m]
        k, q = a.row[at], b.row.get(at)
        if k in lost[n] or q in lost[m] or q == -1:
            continue
        mine, other = (body.off(a.points[k], a.ok[k], at) for body in (a, b))
        if q is None:
            if other <= _LIKE and other < _BETTER * mine:
                lost[n].add(k)
                b.row[at] = -1  # It has one now.
                more[m].append(a.looks[k])
        elif (mine, -len(a.at)) > (other, -len(b.at)):
            lost[n].add(k)
        else:
            lost[m].add(q)
    out = []
    for body, gone, got in zip(bodies, lost, more, strict=True):
        looks = np.concatenate(
            (
                np.delete(body.looks, sorted(gone), axis=0),
                np.reshape(got, (-1, body.looks.shape[1])),
            )
        )
        out.append(looks[np.argsort(looks[:, 0], kind="stable")])
    return out
