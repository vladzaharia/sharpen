"""The scoreboard of a known rink, read from the film: clock, period and both scores.

The search's one reading of the film also cuts the board out at full size, one picture in
two seconds. What a rink's board looks like comes in one private file for each camera.
Nothing here guesses: a value is given only when every other one is clearly worse, and a
board that moved, is covered or is not run says nothing for the whole film.
"""

from __future__ import annotations

import io
import json
import os
import re
import shutil
import tempfile
import zipfile
from collections import Counter
from collections.abc import Callable, Iterator, Sequence
from contextlib import suppress
from dataclasses import dataclass
from functools import partial
from hashlib import sha256
from itertools import groupby, pairwise, permutations
from pathlib import Path
from threading import Thread
from typing import IO, Any, Literal, NamedTuple

import cv2 as cv
import numpy as np
from numpy.typing import NDArray

from .media import Image, Source
from .record.form import RATE, Scoreboard

type Numbers = list[int | None]
Floats = NDArray[np.float32]

EVERY = 2  # Seconds from one picture of the board to the next.
_STILL = 60  # The same for the pictures of its surroundings.
_ROOM = 24  # Pixels around the board, for a camera that has moved.
_SOFT = 8  # Pixels. Light that changes more slowly over the wall is a lamp's or a shadow's.
AGREE = 0.85  # Between 0.96 for a board in its place and 0.64 for one moved by 4 pixels.
FOLLOWED = 0.80  # Of the pictures with a lit clock. A board in its place has 0.85 to 0.95.
_FULL = 18 * 60  # Every period of the league's games begins with this clock.
_EXTRA = 5 * 60  # And overtime with this one.
_BACK = 50  # Seconds. A clock put back by less: a wrong digit of the minutes is 60 off.
_TENS = 600  # Seconds by which a clock is wrong whose first digit is dark.
_STANDS = 180  # Seconds. A clock that stands longer is not run.
_WHOLE = 60  # Seconds from a clock value to a picture that shows the whole clock.
_GOES_ON = 60  # Seconds a lower score has to stand for a goal taken back.
_BYTES = 8_000_000  # Of a rink's file, packed and opened.
_CHUNK = 128  # Pictures in memory at once.
_SPARE = 4_000_000_000  # Bytes of the disk that stay free for the job itself.
_LATE = 10  # Seconds for the last bytes of a reading that is over.

FIELDS = ("clock", "period", "home", "guest")
_DIGITS = {"clock": 4, "home": 2, "guest": 2, "period": 1}
_TALL, _WIDE = 24, 16  # Of a digit's shape.
_DIM, _LIKE = 0.7, 0.05  # Of the brightest digit's light, and from the nearest digit.
# The lit segments of 0 to 9, and the pairs that differ by one: more, less, which.
_ON = ("abcdef", "bc", "abdeg", "abcdg", "bcfg", "acdfg", "acdefg", "abc", "abcdefg", "abcdfg")
_PAIRS = [
    (more, less, "abcdefg".index(*set(_ON[more]) - set(_ON[less])))
    for more, less in permutations(range(10), 2)
    if set(_ON[more]) > set(_ON[less]) and len(_ON[more]) == len(_ON[less]) + 1
]
_UNLIT, _LIT = 0.4, 0.6  # Of a segment's full light. Between them it tells nothing.
_EVEN = 0.3 * np.eye(8, dtype=np.float32)  # Holds a segment still that no shape tells apart.


class Refused(ValueError):
    pass


# ---- A rink's file ------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class Board:
    """One camera's board. Places are pixels of the film, boxes those of the board made
    straight."""

    rink: str
    kind: Literal["segment", "type"]
    film: tuple[int, int]
    look: tuple[int, int, int, int]  # Width, height, left, top: the board's surroundings.
    corners: Floats  # In the look.
    size: tuple[int, int]
    boxes: dict[str, list[list[int]]]
    names: str  # The digit of each shape, n for no digit.
    shapes: Floats
    still: Image  # The surroundings as they always are.
    sha: str  # Of the file.
    # Of a segment board only: room over the board, its light, how bright a lit digit is
    # over the empty board, whether a zero stays dark, and the empty board.
    up: int = 0
    light: str = "type"
    lit: int = 0
    zero_dark: bool = False
    empty: Floats | None = None

    @property
    def cut(self) -> tuple[int, int, int, int]:
        """The board with some room, as width, height, left and top in the film."""
        left, top = np.floor(self.corners.min(0) + self.look[2:] - _ROOM).astype(int)
        right, low = np.ceil(self.corners.max(0) + self.look[2:] + _ROOM).astype(int)
        # Even places: the film has one color for two pixels.
        left, top = max(0, left) // 2 * 2, max(0, top) // 2 * 2
        right, low = min(self.film[0], right), min(self.film[1], low)
        return int(right - left) // 2 * 2, int(low - top) // 2 * 2, int(left), int(top)


def _ints(value: Any, count: int, low: int, high: int) -> bool:
    return (
        type(value) is list
        and len(value) == count
        and all(type(v) is int and low <= v <= high for v in value)
    )


def _about(raw: bytes) -> dict[str, Any]:
    about = json.loads(raw)
    segment = about.get("kind") == "segment"
    names = {"v", "rink", "kind", "film", "look", "corners", "size", "boxes", "names"}
    if segment:
        names |= {"up", "light", "lit", "zero_dark"}
    if about.keys() != names or about["v"] != 1 or about["kind"] not in ("segment", "type"):
        raise Refused("not_a_board")
    corners, boxes = np.asarray(about["corners"], np.float32), about["boxes"]
    (wide, high), (w, h, x, y) = about["film"], about["look"]
    if (
        not re.fullmatch(r"[a-z0-9-]{1,40}", about["rink"])
        or not _ints(about["film"], 2, 64, 8192)
        or not _ints(about["look"], 4, 0, 8192)
        or not _ints(about["size"], 2, 32, 1024)
        or not (32 <= w <= 1600 and 32 <= h <= 1200 and x + w <= wide and y + h <= high)
        or corners.shape != (4, 2)
        or not ((corners >= 0) & (corners <= (w, h))).all()
        or type(boxes) is not dict
        or boxes.keys() != set(FIELDS)
        or type(about["names"]) is not str
        or not re.fullmatch(r"[0-9n]{1,200}", about["names"])
        or not set("0123456789") <= set(about["names"])
    ):
        raise Refused("not_a_board")
    for field, places in boxes.items():
        count, numbers = (_DIGITS[field], 4) if segment else (1, 6)
        if type(places) is not list or len(places) != count:
            raise Refused("not_a_board")
        for box in places:
            if not _ints(box, numbers, 0, 1100) or box[2] <= box[0] or box[3] <= box[1]:
                raise Refused("not_a_board")
            if box[2] > about["size"][0] or box[3] > about["size"][1] + about.get("up", 0):
                raise Refused("not_a_board")
    if segment and (
        not _ints([about["up"], about["lit"]], 2, 0, 255)
        or about["light"] not in ("mean", "max", "green")
        or type(about["zero_dark"]) is not bool
    ):
        raise Refused("not_a_board")
    return about


def opened(data: bytes) -> Board:
    """A rink's file, checked whole: plain numbers of the sizes it says, and no objects."""
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as packed:
            if len(data) > _BYTES or sum(i.file_size for i in packed.infolist()) > _BYTES:
                raise Refused("size")
        with np.load(io.BytesIO(data), allow_pickle=False) as arrays:
            held = {name: arrays[name] for name in arrays.files}
        if held["about"].dtype != np.uint8 or held["about"].ndim != 1:
            raise Refused("not_a_board")
        about = _about(held.pop("about").tobytes())
        (w, h), (wide, high) = about["look"][:2], about["size"]
        forms = {"still": (np.uint8, (h, w))}
        forms["shapes"] = (np.float32, (len(about["names"]), _TALL, _WIDE))
        if about["kind"] == "segment":
            forms["empty"] = (np.float32, (high + about["up"], wide))
        if {k: (v.dtype.type, v.shape) for k, v in held.items()} != forms or not all(
            np.isfinite(v).all() for v in held.values()
        ):
            raise Refused("not_a_board")
        del about["v"]
        about["corners"] = np.asarray(about["corners"], np.float32)
        plain = about | {k: tuple(about[k]) for k in ("film", "look", "size")}
        return Board(**plain, **held, sha=sha256(data).hexdigest())
    except Refused:
        raise
    except Exception:  # noqa: BLE001 - whatever is wrong with it, it is no board
        raise Refused("not_a_board") from None


# ---- Finding the board again --------------------------------------------------


def _sides(board: Board) -> list[NDArray[np.bool_]]:
    """What stands still at each of the four sides, without what the board itself shows: a
    screen's whole page can be laid out anew, of a segment board only the digits change."""
    middle = board.corners.mean(0)

    def filled(shape: Floats) -> Image:
        mask = np.zeros_like(board.still)
        return cv.fillConvexPoly(mask, shape.astype(np.int32), 1)  # type: ignore[return-value]

    def grown(by: float) -> Floats:
        return (board.corners - middle) * by + middle

    shown = np.zeros_like(board.still)
    if board.kind == "type":
        shown = filled(grown(1.04))
    else:
        back = np.linalg.inv(_straight(board, board.corners))
        for x0, y0, x1, y1 in (box for field in FIELDS for box in board.boxes[field]):
            box = np.array([[[x0, y0], [x1, y0], [x1, y1], [x0, y1]]], np.float32)
            shown |= filled(cv.perspectiveTransform(box, back)[0])
        shown = cv.dilate(shown, np.ones((5, 5), np.uint8))
    around, far = filled(grown(1.25)) > shown, grown(3)
    return [around & (filled(np.stack([middle, far[i - 1], far[i]])) > 0) for i in range(4)]


def _wall(picture: Image, still: NDArray[np.bool_]) -> Floats:
    """The picture without its slow light, by what stands still alone: a spot of light on a
    plain wall is brighter than all that the wall shows."""
    kept = still.astype(np.float32)
    light = cv.GaussianBlur(picture * kept, (0, 0), _SOFT)
    return picture - light / np.maximum(cv.GaussianBlur(kept, (0, 0), _SOFT), 1e-3)


def find(board: Board, look: Image) -> tuple[Floats, float]:
    """The board's corners in this film's look, and how well its surroundings agree there.

    1 is the same picture. The side that agrees least counts: one may be covered.
    """
    nowhere = board.corners, 0.0
    sift = cv.SIFT.create(4000, contrastThreshold=0.02)
    known, there = (sift.detectAndCompute(p, None) for p in (board.still, look))
    if known[1] is None or there[1] is None or min(len(known[0]), len(there[0])) < 20:
        return nowhere
    pairs = [
        a
        for a, b in cv.BFMatcher().knnMatch(known[1], there[1], k=2)
        if a.distance < 0.75 * b.distance
    ]
    if len(pairs) < 20:
        return nowhere
    turn, held = cv.findHomography(
        np.array([known[0][m.queryIdx].pt for m in pairs], np.float32),
        np.array([there[0][m.trainIdx].pt for m in pairs], np.float32),
        cv.RANSAC,
        2.0,
    )
    if turn is None or held.sum() < 20 or abs(np.linalg.det(turn)) < 1e-6:
        return nowhere
    corners = cv.perspectiveTransform(board.corners[None], turn)[0]
    high, wide = board.still.shape
    back = cv.warpPerspective(look, np.linalg.inv(turn), (wide, high))
    around = _sides(board)
    known_wall, wall = (_wall(p, np.any(around, 0)) for p in (board.still, back))
    sides = [(known_wall[side], wall[side]) for side in around]
    if not all(len(a) and a.std() and b.std() for a, b in sides):
        return nowhere
    return corners.astype(np.float32), min(float(np.corrcoef(a, b)[0, 1]) for a, b in sides)


# ---- A picture of the board ---------------------------------------------------


class Seen(NamedTuple):
    """What the pictures show before they are followed: for each field, which digits are
    lit, and how far each place is from every digit."""

    lit: dict[str, NDArray[np.bool_]]
    far: dict[str, Floats]
    uncovered: dict[str, NDArray[np.bool_]]


def _straight(board: Board, corners: Floats) -> NDArray[Any]:
    (w, h), up = board.size, board.up
    onto = np.array([[0, up], [w, up], [w, up + h], [0, up + h]], np.float32)
    return cv.getPerspectiveTransform(corners, onto)


def _flat(board: Board, picture: Image, turn: NDArray[Any]) -> NDArray[Any]:
    size = board.size[0], board.size[1] + board.up
    flat = cv.warpPerspective(
        picture, turn, size, flags=cv.INTER_CUBIC, borderMode=cv.BORDER_REPLICATE
    )
    if board.kind == "type":
        return flat
    light = {"mean": lambda p: p.mean(2), "max": lambda p: p.max(2), "green": lambda p: p[..., 1]}
    return light[board.light](flat).astype(np.float32)


def _shifted(shape: Floats) -> Iterator[Floats]:
    for dx in (-1, 0, 1):
        for dy in (-1, 0, 1):
            yield np.roll(shape, (dy, dx), (-2, -1)).reshape(*shape.shape[:-2], -1)


def _alone(board: Board) -> Floats:
    """What each segment alone, and the light beside them all, adds to a digit's picture:
    solved from the file's shapes, each moved to where it fits the others best."""
    known = [i for i, name in enumerate(board.names) if name != "n"]
    on = np.array([[s in _ON[int(board.names[i])] for s in "abcdefg"] + [True] for i in known])
    on = on.astype(np.float32)
    shapes = board.shapes[known].reshape(len(known), -1)
    for _ in range(4):
        parts = np.linalg.solve(on.T @ on + _EVEN, on.T @ shapes)
        for i, drawn in enumerate(on @ parts):
            here = shapes[i].reshape(_TALL, _WIDE)
            shapes[i] = min(_shifted(here), key=lambda one: float(((one - drawn) ** 2).sum()))
    return parts


def _by_segment(cells: Floats, far: Floats, board: Board) -> Floats:
    """Two digits that differ by one segment are told apart by its light alone: over the
    whole digit, a soft picture of a 6 may be nearer to a soft 8 than to a sharp 6."""
    parts = _alone(board)
    solve = np.linalg.solve(parts @ parts.T + _EVEN, parts).T
    fit = np.full(cells.shape[:2], np.inf, np.float32)
    light = np.zeros((*cells.shape[:2], len(parts)), np.float32)
    for one in _shifted(cells):
        now = one @ solve
        off = ((one - now @ parts) ** 2).mean(-1)
        light[off < fit] = now[off < fit]
        fit = np.minimum(fit, off)
    least = far[..., :10].min(-1, keepdims=True)
    asked, out = np.zeros(far.shape, bool), np.zeros(far.shape, bool)
    for more, less, s in _PAIRS:
        near = far[..., [more, less]].min(-1) == least[..., 0]
        asked[near, more] = asked[near, less] = True
        out[..., more] |= near & (light[..., s] <= _UNLIT)
        out[..., less] |= near & (light[..., s] >= _LIT)
    return np.where(out, 9, np.where(asked, least, far)).astype(np.float32)


def _distance(cells: Floats, board: Board) -> Floats:
    """Of every place's picture to each digit, and to "no digit there" (10): the nearest of
    its shapes and of small shifts."""
    n = cells.shape[:2]
    best = np.full((*n, 11), 9.0, np.float32)
    flat = cells.reshape(-1, _TALL * _WIDE)
    own = (flat**2).sum(1)
    for shape, name in zip(board.shapes, board.names, strict=True):
        k = 10 if name == "n" else int(name)
        for one in _shifted(shape):
            off = (own - 2 * flat @ one + (one**2).sum()).reshape(n) / one.size
            best[..., k] = np.minimum(best[..., k], off)
    return _by_segment(cells, best, board)


def _look(board: Board, pictures: NDArray[Any], turn: NDArray[Any]) -> Seen:
    """The digits of a segment board, each over the empty board."""
    assert board.empty is not None
    n = len(pictures)
    bright = {f: np.zeros((n, _DIGITS[f]), np.float32) for f in FIELDS}
    cells = {f: np.zeros((n, _DIGITS[f], _TALL, _WIDE), np.float32) for f in FIELDS}
    open_ = {f: np.ones(n, bool) for f in ("home", "guest")}
    for i, picture in enumerate(pictures):
        flat = _flat(board, picture, turn)
        over = (flat - board.empty).clip(0)
        for f in FIELDS:
            for j, (x0, y0, x1, y1) in enumerate(board.boxes[f]):
                cell = over[max(0, y0 - 4) : y1 + 4, max(0, x0 - 3) : x1 + 3]
                bright[f][i, j] = top = np.percentile(cell, 96)
                small = cv.resize(cell / max(top, 1), (_WIDE, _TALL), interpolation=cv.INTER_AREA)
                cells[f][i, j] = small.clip(0, 1)
        if board.zero_dark:
            # A dark digit is a zero only while its place looks like the empty board.
            for f, looks_empty in open_.items():
                x0, y0, x1, y1 = board.boxes[f][-1]
                k = np.s_[max(0, y0 - 14) : y1 + 14, max(0, x0 - 14) : x1 + 14]
                empty = board.empty[k].ravel()
                here = flat[k].ravel() + np.linspace(0, 0.01, empty.size)
                looks_empty[i] = np.corrcoef(here, empty)[0, 1] > 0.7
    far = {f: _distance(c, board) for f, c in cells.items()}
    lit = {}
    for f, b in bright.items():
        # Light of the digit beside it falls on a dark place: dim, and no digit's shape.
        glow = (b < _DIM * b.max(1, keepdims=True)) & (far[f][..., :10].min(-1) > _LIKE)
        lit[f] = b > board.lit
        if f == "clock":
            lit[f] &= ~glow
        else:  # No clock runs through a score, which could tell a blurred digit from a dark one.
            far[f][glow] = 9
    return Seen(lit, far, open_)


# ---- Segments: followed over the whole film -----------------------------------

# What a digit costs: its distance over the nearest one in steps of _STEP, and no more
# than _MOST. A place without a digit, a dark digit, and a shape that is none.
_STEP, _BLANK, _DARK, _MOST, _STRANGE = 0.012, 6.0, 0.4, 6.0, 0.11
_SURE = 6.0  # So much worse is every way through another value.
_CLOCKS = 1201


def _cost(lit: NDArray[np.bool_], far: Floats) -> Floats:
    """What each digit (0 to 9, 10 is nothing) costs at each place."""
    on = lit & (far.argmin(-1) != 10)
    far = far[..., :10]
    least = far.min(-1)
    known = on & (least < _STRANGE)
    cost = np.zeros((*far.shape[:2], 11), np.float32)
    cost[..., :10] = np.where(
        known[..., None], ((far - least[..., None]) / _STEP).clip(0, _MOST), 0
    )
    cost[..., 10] = np.where(known, _BLANK, 0)
    cost[..., :10] += np.where(~on & known.any(1)[:, None], _DARK, 0)[..., None]
    cost[(on & ~known).any(1)] = 0  # Something in front: this picture says nothing.
    return cost


def _clock_cost(cost: Floats) -> Floats:
    v = np.arange(_CLOCKS)
    m, s = v // 60, v % 60
    out = np.zeros((len(cost), _CLOCKS), np.float32)
    for i, digit in enumerate((np.where(m > 9, m // 10, 10), m % 10, s // 10, s % 10)):
        out += cost[:, i][:, digit]
    # The last minute: seconds and tenths, and the last place dark.
    last = v[v < 60]
    out[:, v < 60] = (
        cost[:, 0][:, np.where(last > 9, last // 10, 10)]
        + cost[:, 1][:, last % 10]
        + cost[:, 2, :10].min(1)[:, None]
        + cost[:, 3, 10][:, None]
    )
    return out


type _Step = Callable[[Floats, int, bool], Floats]


def _follow(cost: Floats, step: _Step) -> Floats:
    """For each picture and value, the cost of the best way through the film by it."""
    n = len(cost)
    to, back = np.zeros_like(cost), np.zeros_like(cost)
    to[0] = cost[0]
    for i in range(1, n):
        to[i] = cost[i] + step(to[i - 1], i, True)
    for i in range(n - 2, -1, -1):
        back[i] = step(back[i + 1] + cost[i + 1], i + 1, False)
    return to + back


def _clock_step(times: NDArray[Any]) -> _Step:
    whole = np.round(times).astype(int)

    def step(before: Floats, i: int, onward: bool) -> Floats:
        passed = int(whole[i] - whole[i - 1])
        least = before.min()
        out = np.full(before.shape, least + 30, np.float32)
        if onward:  # Set anew to a full minute.
            out[60::60] = np.minimum(out[60::60], least + 14)
        else:
            out = np.minimum(out, before[60::60].min() + 14)
        for lost in range(min(passed + 2, len(before))):
            near = lost in (1, passed + 1, passed - 1)
            cost = 0 if lost in (0, passed) else 1.5 if near else 2
            stays = len(before) - lost
            if onward:
                out[:stays] = np.minimum(out[:stays], before[lost:] + cost)
            else:
                out[lost:] = np.minimum(out[lost:], before[:stays] + cost)
        return out

    return step


def _number_step(before: Floats, i: int, onward: bool) -> Floats:
    out = np.minimum(before, before.min() + 25)
    if onward:
        out[1:] = np.minimum(out[1:], before[:-1] + 4)
    else:
        out[:-1] = np.minimum(out[:-1], before[1:] + 4)
    return out


def _given(ways: Floats, near: int) -> Numbers:
    """The best value of each picture, where any other than its neighbors is much worse."""
    out: Numbers = []
    for way in ways:
        k = int(way.argmin())
        other = way.copy()
        other[max(0, k - near) : k + near + 1] = np.inf
        out.append(k if other.min() - way[k] >= _SURE else None)
    return out


def _bridge(times: NDArray[Any], clock: Numbers) -> Numbers:
    """A dark spell in which the clock lost all the time that passed ran throughout, one
    in which it lost none stood. Any other stays not known."""
    out = list(clock)
    known = [(i, v) for i, v in enumerate(clock) if v is not None]
    for (a, before), (z, after) in pairwise(known):
        lost, passed = before - after, times[z] - times[a]
        if passed >= _TENS - 2:
            continue
        for i in range(a + 1, z):
            if lost == 0:
                out[i] = before
            elif abs(lost - passed) <= 1:
                out[i] = round(before - lost * (times[i] - times[a]) / passed)
    return out


def _segments(board: Board, times: NDArray[Any], seen: Seen) -> dict[str, Numbers]:
    cost = {f: _cost(seen.lit[f], seen.far[f]) for f in FIELDS}
    shown = _clock_cost(cost["clock"])
    clock = _given(_follow(shown, _clock_step(times)), 1)
    lit = seen.lit["clock"]
    whole = times[lit[:, 1] & lit[:, 2] & (lit[:, 3] | lit[:, 0])]
    clock = [
        v if len(whole) and np.abs(whole - t).min() <= _WHOLE else None
        for t, v in zip(times, clock, strict=True)
    ]
    clock = _bridge(times, clock)
    for i, v in enumerate(clock):
        if v is None:
            continue
        # The picture itself decides the last second. One that shows another clock: none.
        v = min((v, max(v - 1, 0), min(v + 1, _CLOCKS - 1)), key=lambda one: shown[i, one])
        clock[i] = v if shown[i, v] - shown[i].min() < _MOST / 2 else None
    out = {"clock": clock}
    for f in ("home", "guest"):
        v = np.arange(20)
        number = cost[f][:, 0][:, np.where(v > 9, v // 10, 10)] + cost[f][:, 1][:, v % 10]
        if board.zero_dark:
            zero = ~seen.lit[f].any(1) & lit.any(1) & seen.uncovered[f]
            number[zero] = 3
            number[zero, 0] = 0
        out[f] = _given(_follow(number, _number_step), 0)
    out["period"] = _given(_follow(cost["period"][:, 0, :6], _number_step), 0)
    return out


# ---- Normal type: each picture is read, and kept where its neighbors agree -----

_FAR, _GAP = 0.045, 0.012  # From the nearest digit, and how much farther the next one is.
_NEIGHBORS = 5  # Pictures: ten seconds.
_CLOCK = re.compile(r"(\d?\d):([0-5]\d)(?:\.\d)?")


def _shapes(flat: Image, box: list[int], color: bool) -> list[tuple[int, Floats | None]]:
    """Digits and dots of one field from left to right. A dot has no shape."""
    x0, y0, x1, y1, low, high = box
    part = flat[y0:y1, x0:x1]
    gray = (part.max(2) if color else part.min(2)).astype(np.float32)
    back, top = np.median(gray), np.percentile(gray, 99.5)
    if top - back < 60:
        return []
    mask = (gray - back > (top - back) * 0.5).astype(np.uint8)
    count, labels, stats, _ = cv.connectedComponentsWithStats(mask, connectivity=8)
    out: list[tuple[int, Floats | None]] = []
    for i in range(1, count):
        x, y, w, h = (int(v) for v in stats[i][:4])
        if low <= h <= high and w >= h * 0.2:
            # Small digits touch: a wide shape is cut into equal parts.
            parts = max(1, round(w / (h * 0.62))) if w > h * 0.8 else 1
            for n in range(parts):
                a, b = x + w * n // parts, x + w * (n + 1) // parts
                own = labels[y : y + h, a:b] == i
                cell = np.zeros((h, max(b - a, int(h * 0.66))), np.float32)
                at = (cell.shape[1] - b + a) // 2
                cell[:, at : at + b - a] = np.where(own, gray[y : y + h, a:b] - back, 0)
                cell /= top - back
                small = cv.resize(cell, (_WIDE, _TALL), interpolation=cv.INTER_AREA)
                out.append((a, small.clip(0, 1)))
        elif low * 0.08 <= h <= low * 0.36 and low * 0.08 <= w <= low * 0.36:
            out.append((x, None))
    return sorted(out, key=lambda one: one[0])


def _text(board: Board, flat: Image, field: str) -> tuple[str | None, int]:
    """What the field says, None when not sure, and how many digits are lit in it."""
    found = _shapes(flat, board.boxes[field][0], field in ("home", "guest"))
    dots = [x for x, shape in found if shape is None]
    digits = len(found) - len(dots)
    text = ""
    for x, shape in found:
        if shape is None:
            if text and text[-1] not in ":.":
                pair = sum(abs(x - other) < 6 for other in dots) > 1
                text += ":" if pair else "."
            continue
        far = sorted(
            (float(((shape - known) ** 2).mean()), name)
            for known, name in zip(board.shapes, board.names, strict=True)
        )
        near, name = far[0]
        other = next(d for d, k in far if k != name)
        if near > _FAR or other - near < _GAP:
            return None, digits
        text += name
    return text, digits


def _rhythm(times: NDArray[Any], clock: list[float | None]) -> Numbers:
    """A reading stays when most neighbors on one side fit a clock that stands or runs. A
    gap is filled where both its ends agree."""
    n = len(clock)

    def fits(i: int, j: int) -> bool:
        a, b = clock[i], clock[j]
        return a is not None and b is not None and -0.05 <= a - b <= times[j] - times[i] + 1.05

    kept: list[float | None] = [None] * n
    for i in range(n):
        if clock[i] is None:
            continue
        before = [fits(j, i) for j in range(max(0, i - _NEIGHBORS), i) if clock[j] is not None]
        after = [
            fits(i, j) for j in range(i + 1, min(n, i + _NEIGHBORS + 1)) if clock[j] is not None
        ]
        # One side is enough: the clock is set anew between periods.
        if any(len(side) >= 2 and sum(side) * 2 > len(side) for side in (before, after)):
            kept[i] = clock[i]
    out = list(kept)
    for i in range(n):
        if kept[i] is not None:
            continue
        a = next(
            (j for j in range(i - 1, max(-1, i - 1 - _NEIGHBORS), -1) if kept[j] is not None), None
        )
        z = next((j for j in range(i + 1, min(n, i + 1 + _NEIGHBORS)) if kept[j] is not None), None)
        if a is None or z is None:
            continue
        start, end = kept[a], kept[z]
        assert start is not None
        assert end is not None
        if abs(start - end) < 0.05:
            out[i] = start
        elif abs(start - end - (times[z] - times[a])) <= 1.05:
            out[i] = start - (times[i] - times[a])
    return [None if v is None else max(0, int(v)) for v in out]


def _held(read: Numbers, low: int, high: int) -> Numbers:
    """A number counts once it stands for ten seconds. Until then the old one stays."""
    out: Numbers = []
    now: int | None = None
    for i, v in enumerate(read):
        ahead = [x for x in read[i : i + _NEIGHBORS] if x is not None]
        steady = len(ahead) >= 3 and all(x == v for x in ahead)
        if v is not None and steady and low <= v <= high:
            now = v
        out.append(now if v == now else None)
    return out


class _Texts(NamedTuple):
    text: dict[str, list[str | None]]
    digits: dict[str, list[int]]


def _typed(times: NDArray[Any], read: _Texts) -> dict[str, Numbers]:
    def number(text: str | None) -> int | None:
        return int(text) if text and re.fullmatch(r"\d\d?", text) else None

    clock: list[float | None] = []
    for text in read.text["clock"]:
        said = _CLOCK.fullmatch(text or "")
        tenths = float(text[-2:]) if text and said and "." in text else 0.0
        clock.append(int(said[1]) * 60 + int(said[2]) + tenths if said else None)
    held = {"period": (1, 4), "home": (0, 99), "guest": (0, 99)}
    return {
        "clock": _rhythm(times, clock),
        **{f: _held([number(t) for t in read.text[f]], *limits) for f, limits in held.items()},
    }


# ---- A game's rules, the same for every board ---------------------------------

type Why = Literal[
    "",  # Known.
    "no_board",  # No file for this rink.
    "not_found",  # The board's surroundings are not where they were, or are covered.
    "not_followed",  # A lit clock that makes no sense: the board is out of its place.
    "dark",
    "unsure",
    "stands",  # The clock stands so long that nobody runs the board.
    "before",  # No period has begun: the board may still show another game.
    "after",  # The score fell: the board is set for the next game.
]


class Change(NamedTuple):
    side: Literal["home", "guest"]  # Of the board. The film does not know the teams.
    frm: int
    to: int
    after: float  # Film seconds of the last picture with the old score,
    by: float  # and of the first with the new one.
    clock: tuple[int | None, int | None]  # Seconds left on the clock in both.
    ran: bool | None  # None: the clock is not known in one of them.


class Reading(NamedTuple):
    """Each field has a value or a reason for every picture."""

    times: list[float]
    values: dict[str, Numbers]
    why: dict[str, list[Why]]
    periods: list[float]  # Film seconds at which one began.
    changes: list[Change]
    whole: Why  # The reason that holds for the whole film.


def _nothing(times: Sequence[float], why: Why) -> Reading:
    n = len(times)
    return Reading(
        list(times), {f: [None] * n for f in FIELDS}, {f: [why] * n for f in FIELDS}, [], [], why
    )


def _periods(times: Sequence[float], clock: Numbers) -> list[float]:
    """Where the clock leaves a full 18:00, also when it was set to it in the dark."""
    out: list[float] = []
    last: tuple[float, int] | None = None
    for t, v in zip(times, clock, strict=True):
        if v is None:
            continue
        begun = t - (_FULL - v)
        # Ten minutes down it could be a full clock without its first digit.
        if last is not None and _FULL - _TENS < v < _FULL - 2 and (not out or t - out[-1] > 600):
            left = last[1] >= _FULL - 2 and _FULL - v <= t - last[0] + 3
            if left or (v > last[1] + 2 and begun >= last[0] - 3):
                out.append(begun)
        last = t, v
    return out


def _trusted(
    times: Sequence[float], clock: Numbers, period: Numbers, periods: Sequence[float]
) -> Numbers:
    """The clock while a start that was seen leads to it, falling no faster than the film
    runs. One whose first digit went dark has fallen ten minutes at once."""

    def leads(a: tuple[float, int], b: tuple[float, int]) -> bool:
        passed = b[0] - a[0]
        return passed < _TENS - 2 and -1 <= a[1] - b[1] <= passed + 2

    known = [(t, v) for t, v in zip(times, clock, strict=True) if v is not None]
    out: Numbers = []
    last: tuple[float, int] | None = None  # The last one trusted.
    before, anew = 0, False
    starts = list(periods)
    for t, v, number in zip(times, clock, period, strict=True):
        while starts and starts[0] <= t:
            last = starts.pop(0), _FULL
        if v is None:
            out.append(None)
            continue
        # Overtime starts where the clock was set up to it, in a period after the third.
        anew = v > before + 1 or (anew and v == before)
        before, now = v, (t, v)
        known.pop(0)
        extra = anew and number is not None and number > 3 and _EXTRA - 2 <= v <= _EXTRA
        good = extra or _FULL - 2 <= v <= _FULL
        if last is not None and not good:
            ahead = known[:2]
            stays = len(ahead) == 2 and all(leads(now, one) for one in ahead)
            good = leads(last, now)
            if v > last[1] + 1 and stays:
                # Put back by hand, but not after it could have run out: then it counts a break.
                good = v - last[1] + t - last[0] < _BACK and t - last[0] < last[1]
                last = last if good else None
            elif good and len(ahead) == 2 and not stays:
                # Read too high, where the next ones follow the one before it.
                good = not all(leads(last, one) and not leads(now, one) for one in ahead)
        if good:
            last = now
        out.append(v if good else None)
    return out


def _standing(times: Sequence[float], clock: Numbers) -> NDArray[np.bool_]:
    """The pictures between the clock's last change before a long stand and the next one."""
    dead = np.zeros(len(times), bool)
    known = [i for i, v in enumerate(clock) if v is not None]
    first = 0
    for q in range(1, len(known) + 1):
        if q < len(known) and clock[known[q]] == clock[known[first]]:
            continue
        if times[known[q - 1]] - times[known[first]] > _STANDS:
            begin = known[first - 1] + 1 if first else 0
            dead[begin : known[q] if q < len(known) else len(times)] = True
        first = q
    return dead


def _fall(
    i: int,
    side: str,
    high: int,
    times: Sequence[float],
    values: dict[str, Numbers],
    starts: Sequence[float],
) -> int | None:
    """What it was that this side's number fell from `high` at picture i. The picture at
    which it is back: it was only read wrong, or put right at once. i: its goal was taken
    back and the game goes on. None: the board is set for the next game, or it is not clear.

    The game goes on where the same period's clock does and nothing else falls."""
    clock, low = values["clock"], values[side][i]
    a = next((k for k in range(i - 1, -1, -1) if clock[k] is not None), None)
    if a is None:
        return None
    before = clock[a]
    assert before is not None
    other = values["guest" if side == "home" else "home"]
    stood = next((v for v in reversed(other[:i]) if v is not None), 0)
    back: int | None = None
    seen = False  # The other side, since the fall.
    for z in range(i, len(times)):
        one, two, now, passed = values[side][z], other[z], clock[z], times[z] - times[a]
        if two is not None:
            if two < stood:
                return None
            stood, seen = two, True
        if back is None and one == high:
            back = z
        elif one is not None and (one != low if back is None else one < high):
            return None
        if any(times[a] < t <= times[z] for t in starts):
            return None
        if now is None:
            continue
        if not (0 <= before - now <= passed + 2 and passed < _TENS - 2):
            return None
        if back is not None and seen:
            return back
        if now == 0:
            return None
        if now < before and times[z] - times[i] >= _GOES_ON:
            return i if back is None and seen else None
    return None


def _changes(times: Sequence[float], values: dict[str, Numbers]) -> list[Change]:
    out = []
    for side in ("home", "guest"):
        last: tuple[int, int] | None = None
        for i, v in enumerate(values[side]):
            if v is None:
                continue
            if last and v < last[1]:
                # Taken back: after any other fall no score is given.
                out.remove(next(one for one in reversed(out) if one.side == side))
            elif last and v > last[1]:
                a, z = clock = values["clock"][last[0]], values["clock"][i]
                ran = None if a is None or z is None else a != z
                out.append(Change(side, last[1], v, times[last[0]], times[i], clock, ran))
            last = i, v
    return sorted(out, key=lambda one: one.by)


def _game(
    times: Sequence[float], values: dict[str, Numbers], lit: dict[str, NDArray[np.bool_]]
) -> Reading:
    """The score counts from the first start of a period until it falls, other than while
    the game goes on: by the last goal alone, taken back, or for a moment."""
    clock = values["clock"]
    on = lit["clock"].sum(1) >= 2
    if not on.any():
        return _nothing(times, "dark")
    if np.mean([v is not None for v, o in zip(clock, on, strict=True) if o]) < FOLLOWED:
        return _nothing(times, "not_followed")
    periods = _periods(times, clock)
    begin = periods[0] if periods else np.inf
    dead = _standing(times, clock)
    values = values | {"clock": _trusted(times, clock, values["period"], periods)}
    why: dict[str, list[Why]] = {
        f: [
            "" if v is not None else "unsure" if some else "dark"
            for v, some in zip(values[f], lit[f].any(1), strict=True)
        ]
        for f in FIELDS
    }
    for f in FIELDS:
        why[f] = ["stands" if d else w for d, w in zip(dead, why[f], strict=True)]
    end = np.inf
    for side in ("home", "guest"):
        stood: list[int] = []  # Every score that still counts.
        for i, (t, v, w) in enumerate(zip(times, values[side], why[side], strict=True)):
            if v is None or w or t < begin:
                continue
            if stood and v < stood[-1]:
                back = _fall(i, side, stood[-1], times, values, periods)
                if back is None or (back == i and stood[-2:-1] != [v]):
                    end = min(end, t)
                    break
                if back == i:
                    stood.pop()
                why[side][i:back] = ["unsure"] * (back - i)
            elif not stood or v > stood[-1]:
                stood.append(v)
    for side in ("home", "guest"):
        why[side] = [
            "before" if t < begin else "after" if t >= end else w
            for t, w in zip(times, why[side], strict=True)
        ]
    values = {f: [None if w else v for v, w in zip(values[f], why[f], strict=True)] for f in FIELDS}
    return Reading(list(times), values, why, periods, _changes(times, values), "")


# ---- For the record ------------------------------------------------------------


def rows(reading: Reading) -> Scoreboard:
    """The record's part of this reading. form.py says what each field means."""
    moments = [round(t * RATE) for t in reading.times]
    known = not reading.whole
    starts = [*reading.periods, np.inf]

    def runs(field: str) -> list[tuple[int, int | str]]:
        shown = zip(reading.values[field], reading.why[field], strict=True)
        each = groupby(why or value for value, why in shown)
        return [(len(list(same)), one) for one, same in each] if known else []  # type: ignore[misc]

    shown = [
        (t, v)
        for t, v in zip(reading.times, reading.values["period"], strict=True)
        if v is not None and v > 0
    ]

    def begun(n: int) -> int | None:
        """What the board showed most in the length of a period from its start."""
        end = min(starts[n] + _FULL, starts[n + 1])
        most = Counter(v for t, v in shown if starts[n] <= t < end).most_common(1)
        return most[0][0] if most else None

    def period(one: Change) -> int | None:
        """The nearest known ones before and after, where they agree. Nor is it an earlier
        one than the last start's: then the board was set late."""
        before = next((v for t, v in reversed(shown) if t <= one.after), None)
        after = next((v for t, v in shown if t >= one.by), None)
        n = sum(start <= one.after for start in reading.periods) - 1
        least = begun(n) if n >= 0 else None
        sure = before == after and before is not None and (least is None or before >= least)
        return before if sure else None

    return {
        "v": 1,
        "why": reading.whole or None,
        "at": [b - a for a, b in pairwise([0, *moments])] if known else [],
        "clock": runs("clock"),
        "period": runs("period"),
        "home": runs("home"),
        "guest": runs("guest"),
        "periods": [
            {"at": max(0, round(t * RATE)), "period": begun(n)}
            for n, t in enumerate(reading.periods)
        ],
        "changes": [
            {
                "side": one.side,
                "from": one.frm,
                "to": one.to,
                "after": round(one.after * RATE),
                "by": round(one.by * RATE),
                "clock": list(one.clock),
                "ran": one.ran,
                "period": period(one),
            }
            for one in reading.changes
        ],
    }


# ---- The whole film -----------------------------------------------------------


class Part(NamedTuple):
    """One film's pictures of the board. `corners` are places in those pictures."""

    times: NDArray[Any]
    pictures: NDArray[np.uint8]
    corners: Floats


def read(board: Board, parts: Sequence[Part]) -> Reading:
    """One game from the films of one camera, in their order."""
    times = np.concatenate([part.times for part in parts])
    if not len(times):
        return _nothing([], "dark")
    seen: list[Seen] = []
    typed = _Texts({f: [] for f in FIELDS}, {f: [] for f in FIELDS})
    for part in parts:
        turn = _straight(board, part.corners)
        for at in range(0, len(part.pictures), _CHUNK):
            pictures = np.asarray(part.pictures[at : at + _CHUNK])
            if board.kind == "segment":
                seen.append(_look(board, pictures, turn))
                continue
            for picture in pictures:
                flat = _flat(board, picture, turn)
                for f in FIELDS:
                    text, digits = _text(board, flat, f)
                    typed.text[f].append(text)
                    typed.digits[f].append(digits)
    if board.kind == "segment":
        whole = Seen(*({f: np.concatenate([s[k][f] for s in seen]) for f in seen[0][k]}
                       for k in range(3)))  # fmt: skip
        values, lit = _segments(board, times, whole), whole.lit
    else:
        values = _typed(times, typed)
        lit = {f: np.array(n)[:, None] > np.arange(_DIGITS[f]) for f, n in typed.digits.items()}
    return _game(times.tolist(), values, lit)


class Boards:
    """The boards of the rinks we know, cut out while the search reads the film.

    A film's size says which rinks it can be of. The board's surroundings say which it is.
    """

    def __init__(self, boards: Sequence[Board], folder: Path) -> None:
        self._boards, self._folder = boards, folder
        self._files: dict[tuple[int, int, bool], tuple[IO[bytes], Thread]] = {}
        self._sources: dict[int, Source] = {}
        self._bytes = 0.0  # Of all pictures there will be.
        self._lost = False

    def begin(self, src: Source) -> None:
        """Ask the film's next reading for its pictures of every board it could show."""
        if src.panorama is None or src.window is None:
            return
        for n, board in enumerate(self._boards):
            if board.film == src.panorama.native:
                self._sources[src.index] = src
                src.beside += [partial(self._cut, n, still) for still in (False, True)]
                seconds = (src.window.stop - src.window.first) * float(src.time_base)
                (w, h, *_), (wide, high, *_) = board.cut, board.look
                self._bytes += (seconds / EVERY + 1) * w * h * 3
                self._bytes += (seconds / _STILL + 1) * wide * high

    def _cut(self, n: int, still: bool, src: Source) -> tuple[str, int] | None:
        board = self._boards[n]
        w, h, x, y = board.look if still else board.cut
        self._drop((src.index, n, still))
        file = None
        try:
            here = sum(os.fstat(file.fileno()).st_size for file, _ in self._files.values())
            if shutil.disk_usage(self._folder).free < self._bytes - here + _SPARE:
                self._lose()
            if self._lost:
                return None
            # A file nobody else can open. It is gone with this program.
            file = tempfile.TemporaryFile(dir=self._folder, buffering=0)  # noqa: SIM115
            reads, writes = os.pipe()
        except OSError:
            if file:
                file.close()
            self._lose()
            return None
        # Not the decoder's own file: a full disk would end its reading of the film.
        thread = Thread(target=self._keep, args=(reads, file), daemon=True)
        thread.start()
        self._files[src.index, n, still] = file, thread
        step = f"/{_STILL if still else EVERY}+0.00001)"
        last = f"floor((prev_selected_t-start_t){step}"
        return (
            f"select='isnan(prev_selected_t)+gt(floor((t-start_t){step},{last})',"
            f"crop={w}:{h}:{x}:{y},format={'gray' if still else 'bgr24'}"
        ), writes

    def _keep(self, reads: int, file: IO[bytes]) -> None:
        """Takes all there is, also what the disk has no room for."""
        with os.fdopen(reads, "rb", 0) as pipe:
            while piece := pipe.read(1 << 20):
                try:
                    if self._lost:
                        file.truncate(0)
                        continue
                    left = memoryview(piece)
                    while left:
                        left = left[file.write(left) :]
                except (OSError, ValueError):
                    self._lose()

    def _lose(self) -> None:
        """Part of the pictures is as good as none, and the job needs the room."""
        self._lost = True
        for file, _ in list(self._files.values()):
            with suppress(OSError, ValueError):
                file.truncate(0)

    def _drop(self, key: tuple[int, int, bool]) -> None:
        if old := self._files.pop(key, None):
            old[1].join(_LATE)
            old[0].close()

    def _taken(self, src: Source, n: int, still: bool) -> tuple[list[int], NDArray[np.uint8]]:
        """The native times of the pictures, and the pictures."""
        assert src.window is not None
        board, (file, _) = self._boards[n], self._files[src.index, n, still]
        w, h = (board.look if still else board.cut)[:2]
        shape = (h, w) if still else (h, w, 3)
        pts = np.array(src.window.pts[int(src.skip_opening_frame) :], np.int64)
        count = os.fstat(file.fileno()).st_size // int(np.prod(shape))
        if not len(pts) or not count:
            return [], np.zeros((0, *shape), np.uint8)
        # The picture the decoder took of each step is the first one in it.
        seconds = (pts - pts[0]) * float(src.time_base)
        bins = np.floor(seconds / (_STILL if still else EVERY) + 0.00001)
        first = np.flatnonzero(np.diff(bins, prepend=-1) > 0)
        count = min(count, len(first))  # A search that ends early leaves half a picture.
        pictures = np.memmap(file, np.uint8, "r", shape=(count, *shape))  # type: ignore[call-overload]
        return pts[first[:count]].tolist(), pictures

    def read(self, seconds: float) -> tuple[Reading, Board | None]:
        """What the board said over a replay of this length, on its clock, and which it was.
        An OSError where the disk had no room for the pictures."""
        # All of them, before the first file is mapped: a late failure empties every file.
        for _, thread in self._files.values():
            thread.join(_LATE)
        if self._lost or any(thread.is_alive() for _, thread in self._files.values()):
            raise OSError
        sources = sorted(self._sources.values(), key=lambda s: s.offset_ms)
        best: tuple[float, Board, list[Part]] | None = None
        for n, board in enumerate(self._boards):
            parts, agree, last = [], 1.0, -1
            for src in sources:
                if (src.index, n, True) not in self._files:
                    continue
                _, looks = self._taken(src, n, True)
                pts, pictures = self._taken(src, n, False)
                if not len(looks) or not len(pictures):
                    continue
                corners, good = find(board, np.median(looks, 0).astype(np.uint8))
                agree = min(agree, good)
                corners = corners + np.float32(board.look[2:]) - np.float32(board.cut[2:])
                times = np.array([src.observed_at(p) for p in pts])
                # Two films of one camera may both hold the seconds between them. The record
                # counts in moments, and each picture has its own.
                moments = np.round(times * RATE)
                new = slice(int((moments <= last).sum()), int((times <= seconds).sum()))
                if new.start < new.stop:
                    parts.append(Part(times[new], pictures[new], corners))
                    last = moments[new][-1]
            if parts and (best is None or agree > best[0]):
                best = agree, board, parts
        if best is None:
            return _nothing([], "no_board"), None
        agree, board, parts = best
        if agree < AGREE:
            return _nothing(np.concatenate([p.times for p in parts]).tolist(), "not_found"), board
        return read(board, parts), board

    def close(self) -> None:
        for key in list(self._files):
            self._drop(key)
