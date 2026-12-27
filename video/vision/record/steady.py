"""What the head says of the puck: its share of play, and whether it is steady enough to draw unasked.

Play is the clock's periods without its stoppages. Without a clock that knows a period it is the
time anybody is on the ice.
"""

from __future__ import annotations

from collections.abc import Mapping
from itertools import groupby
from typing import Any

from .form import MINUTE, RATE, Clock, Head, Loaded, PathMinute, PuckFigure
from .judge import open_record

_LASTS = 2 * RATE


def _play(moments: int, places: Mapping[int, list[PathMinute]], clock: Clock | None) -> list[bool]:
    play = [False] * moments

    def mark(first: int, last: int, on: bool) -> None:
        for m in range(first, min(last + 1, moments)):
            play[m] = on

    if clock and clock["periods"]:
        for period in clock["periods"]:
            mark(period["from"], period["to"], True)
        for stop in clock["stops"]:
            mark(stop["from"], stop["to"], False)
    else:
        for n, rows in places.items():
            for row in rows:
                for i, how in enumerate(row["how"]):
                    m = n * MINUTE + row["from"] + i
                    if how != "-" and m < moments:
                        play[m] = True
    return play


def puck_figure(head: Head, parts: Loaded, clock: Clock | None) -> PuckFigure | None:
    """`parts` holds the places, the paths the puck's part names and the puck.

    Steady: there at least half of play, and half of its pieces last 2 s or more. None: no play."""
    record = open_record(head, {k: parts[k] for k in ("paths", "puck")})
    places: Any = parts["places"]
    play = _play(int(head["seconds"] * RATE), places, clock)
    if not any(play):
        return None
    there: list[Any] = []
    for m, on in enumerate(play):
        found = record.puck(m / RATE) if on else None
        there.append(found is not None and found.as_ == "seen")
    share = sum(there) / sum(play)
    pieces = [sum(1 for _ in same) for value, same in groupby(there) if value]
    long = sum(length >= _LASTS for length in pieces)
    return {"there": round(share, 3), "steady": share >= 0.5 and 2 * long >= len(pieces)}
