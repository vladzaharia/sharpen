"""First-hand evidence for a review frame. Never accepts a replay track."""

from __future__ import annotations

from collections.abc import Iterable, Sequence

from . import numbers
from .detection import Box, Player
from .digits import Reader
from .jersey_anchor import read_box
from .media import Image
from .shirt import Vote, _stamp, vote


def inspect(frame: Image, players: list[Player], reader: Reader) -> dict[Box, Vote]:
    """Practice without a replay uses the same two independent readers."""
    boxes = [p.native_box for p in players if p.native_box is not None]
    guesses = reader.predict(frame, boxes)
    readings = {}
    for box, guess in zip(boxes, guesses, strict=True):
        v = vote(frame, box, read_box(frame, box), guess)
        if v is not None:
            readings[box] = v
    return readings


def isolated(box: Box, boxes: Iterable[Box]) -> bool:
    x, y, w, h = box
    return not any(
        u < x + 0.8 * w and u + a > x + 0.2 * w and v < y + 0.55 * h and v + b > y + 0.12 * h
        for u, v, a, b in boxes
    )


def attach(
    frame: Image,
    players: list[Player],
    readings: dict[Box, Vote],
    proposals: list[Box],
    due: bool = True,
    clipped: Sequence[Box] = (),
) -> None:
    """Add only legible raw impressions on primary skaters. Never propagate through a gap.

    A weaker digit or a folded tens digit can fool a network alone. Require the
    separate template check and both network digits on the exact same crop.
    The review still needs distinct observations with kit and model agreement.

    With the store's two readers, their one sure read says the number in place of
    all that, and whoever is shared or hidden behind another has none. They are
    asked only when a look is `due`; the others have no number. `clipped` skaters
    hide whoever is behind them, for those readers only.
    """
    reader = numbers.reader()
    said = None
    if reader is not None and not reader.failed:
        if not due:
            for player in players:
                player.number = None
            return
        clear = [
            p.native_box
            for p in players
            if p.native_box is not None and not p.shared and _complete(frame, p.native_box)
        ]
        said = reader.look(frame, clear, [*proposals, *clipped])
    for player in players:
        box = player.native_box
        if box is None:
            continue
        if not _complete(frame, box) or (
            said is None and not isolated(box, (p for p in proposals if p != box))
        ):
            player.number = None
            continue
        v = readings.get(box)
        if said is not None:
            one = said.get(box)
            if one is None or one[1] < numbers.SURE:
                player.number = None
                continue
            player.number = str(one[0])
            same = v is not None and v.key[0] == one[0]
            player.stamp = v.stamp if v and same else _stamp(frame, box)
            player.ink = v.key[1] if v and same else None
            continue
        if v and v.template and v.network >= 0.96 and v.strength >= 1.10 and v.key[0] >= 10:
            number = str(v.key[0])
            if player.number is not None and player.number != number:
                player.number = None
                continue
            player.number = number
            player.stamp = v.stamp
            player.ink = v.key[1]
        elif player.number is not None:
            player.stamp = _stamp(frame, box)


def _complete(frame: Image, box: Box) -> bool:
    """Large enough to read, and not cut by the picture's edge."""
    x, y, w, h = box
    return min(x, y) > 0 and x + w < frame.shape[1] and y + h < frame.shape[0] and w >= 14 and h >= 40
