"""One path's looks joined into its moments, and the straight line between two looks."""

from __future__ import annotations

from typing import NamedTuple

import numpy as np
import numpy.typing as npt

from vision.record.bodies.read import Look, Use
from vision.record.bodies.space import Bools, Floats, film
from vision.rinkmap import Camera

RATE = 10  # Moments of the places a second.
NEVER = 900  # Moments to a look that is this far away, or not there.
KEPT = 73  # Numbers kept of a look.
# The network's points that are used: the 14, the stick's three, both skates' heel and toe.
_ORDER = [*range(14), 21, 22, 23, *range(14, 18)]

type Ints = npt.NDArray[np.int64]


class Seen(NamedTuple):
    """What was seen of one path. n moments, a tenth of a second apart."""

    kind: str
    spots: Floats  # n x 2: feet on the rink.
    points: Floats  # n x 17 x 2: on the canvas. The 14, then butt, heel and toe.
    chance: Floats  # n x 17. 0 where nothing was seen.
    feet: Floats  # n x 4 x 3: right heel and toe, left ones, on the canvas, and the chance.
    ways: Floats  # n x 4: chest, right skate, left skate, head. Radians on the rink.
    way_chance: Floats  # n x 4.
    line: Floats  # n: the stick's line. 0 where it was not seen.


def kept(look: Look) -> Floats:
    """What is held of a look until the whole path is known."""
    return np.concatenate(([look.at], look.points[_ORDER].ravel(), look.ways.ravel(), [look.line]))


def join(kind: str, first: int, spots: Floats, looks: Floats, camera: Camera, use: Use) -> Seen:
    """Rows of `kept`, in order. first is the moment of the first spot, from the film's start.

    What has less than its least chance counts as not seen.
    """
    n = len(spots)
    points, chance = np.zeros((n, 17, 2)), np.zeros((n, 17))
    feet, ways, way_chance = np.zeros((n, 4, 3)), np.zeros((n, 4)), np.zeros((n, 4))
    line = np.zeros(n)
    at = np.floor(looks[:, 0] * RATE + 0.5).astype(int) - first
    looks, at = looks[(at >= 0) & (at < n)], at[(at >= 0) & (at < n)]
    got = looks[:, 1:64].reshape(-1, 21, 3)
    sure = np.where(got[:, :, 2] >= use.seen, np.minimum(got[:, :, 2], 1), 0)
    points[at], chance[at] = got[:, :17, :2], sure[:, :17]
    feet[at] = np.concatenate((got[:, 17:, :2], sure[:, 17:, None]), 2)
    # The network says how somebody is turned to the way the camera looks at them.
    turn, still = looks[:, 64:72:2], looks[:, 65:72:2]
    toward = np.arctan2(spots[at, 1] - camera.y, spots[at, 0] - camera.x)
    ways[at] = np.radians(turn) + toward[:, None] + np.pi
    way_chance[at] = np.where(still >= use.seen, np.minimum(still, 1), 0)
    line[at] = np.where(looks[:, 72] >= use.line, np.minimum(looks[:, 72], 1), 0)
    return Seen(kind, spots, points, chance, feet, ways, way_chance, line)


def near(ok: Bools) -> tuple[Ints, Ints]:
    """Moments to the last look and to the next one."""
    at, i = np.arange(len(ok)), np.flatnonzero(ok)
    looks = np.r_[-NEVER * 2, i, len(ok) + NEVER * 2]
    before = looks[np.searchsorted(looks, at, "right") - 1]
    after = looks[np.searchsorted(looks, at, "left")]
    return np.minimum(at - before, NEVER), np.minimum(after - at, NEVER)


def spread(values: Floats, ok: Bools) -> Floats:
    """The values at the looks, straight between them and held at both ends."""
    at = np.arange(len(ok))
    return np.interp(at, at[ok], values[ok]) if ok.any() else np.zeros(len(ok))


def straight(seen: Seen, camera: Camera) -> Floats:
    """Each point straight from its last look to its next, carried with the place.

    Before the first look and after the last it is held. Never seen: 0.
    """
    level = np.column_stack((seen.spots, np.zeros(len(seen.spots))))
    foot = film(camera, level)
    a_foot = np.linalg.norm(film(camera, level + [0, 0, 3.0]) - foot, axis=1) / 3
    out = np.zeros(seen.points.shape)
    for j in range(17):
        ok = seen.chance[:, j] > 0
        if ok.any():
            apart = (seen.points[:, j] - foot) / a_foot[:, None]
            line = np.stack([spread(apart[:, c], ok) for c in (0, 1)], 1)
            out[:, j] = foot + line * a_foot[:, None]
    return out
