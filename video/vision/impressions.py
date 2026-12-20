"""First-hand evidence for a review frame. Never accepts a replay track."""

from __future__ import annotations

from collections.abc import Iterable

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
    frame: Image, players: list[Player], readings: dict[Box, Vote], proposals: list[Box]
) -> None:
    """Add only legible raw impressions on primary skaters. Never propagate through a gap.

    A weaker digit or a folded tens digit can fool a network alone. Require the
    separate template check and both network digits on the exact same crop.
    The review still needs distinct observations with kit and model agreement.
    """
    for player in players:
        box = player.native_box
        if box is None:
            continue
        x, y, w, h = box
        if (
            min(x, y) <= 0
            or x + w >= frame.shape[1]
            or y + h >= frame.shape[0]
            or w < 14
            or h < 40
            or not isolated(box, (p for p in proposals if p != box))
        ):
            player.number = None
            continue
        v = readings.get(box)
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
