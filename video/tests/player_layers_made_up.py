"""Writes the drawn game the video player's layers are tested on.

Drawn skaters on a drawn sheet: no film, no names. Seventy seconds; the second minute is there
so that a test can go without it. With `video` and `video/tests` on the path:
python video/tests/player_layers_made_up.py
"""

from __future__ import annotations

import json
from collections.abc import Callable
from pathlib import Path
from typing import Any

from record_made_up import made_up, steps
from vision.record.form import MINUTE, check_head, check_parts, made
from vision.record.steady import puck_figure

FILE = Path(__file__).parents[2] / "test" / "fixtures" / "record" / "player-layers.json"
SECONDS = 70
END = SECONDS * 10
FILES = 2
CHANGE = 400  # The last moment of the first five.
# Somebody who asked to be left out: on the ice, with no number row and no shift.
LEFT_OUT = 66
ME = (1, 2, 3)
MINE = (1, 20)  # My shifts.

type Way = Callable[[int], tuple[float, float]]
# id, kind, side, first and last moment, the way, the number read.
type Skater = tuple[int, str, str | None, int, int, Way, int | None]


def line(x: float, y: float) -> Way:
    """Up and down the sheet at 6 feet a second."""
    return lambda m: (x + 6 * abs((m % 200) - 100) / 100, y)


def skating(m: int) -> tuple[float, float]:
    """Mine: 20 feet a second for 12 seconds, then 4, turning at the ends."""
    gone = 2.0 * min(m, 120) + 0.4 * max(m - 120, 0)
    along = gone % 280
    return 30 + (along if along <= 140 else 280 - along), 20


SKATERS: list[Skater] = [
    (1, "skater", "a", 0, 249, skating, 17),
    (2, "skater", "a", 280, CHANGE, skating, 17),
    (3, "skater", "a", 560, END - 1, skating, 17),
    (4, "skater", "a", 0, CHANGE, line(40, 30), 9),
    (5, "skater", "a", 0, CHANGE, line(60, 40), None),
    (6, "skater", "a", 0, CHANGE, line(80, 50), 44),
    (7, "skater", "a", 0, 99, line(100, 60), 23),
    # The same sweater again after two seconds with nothing.
    (19, "skater", "a", 120, CHANGE, line(100, 60), 23),
    *(
        (8 + i, "skater", "a", CHANGE + 1, END - 1, line(40 + 20 * i, 30 + 10 * i), n)
        for i, n in enumerate((2, 3, 4, 5, 8))
    ),
    (13, "goalie", "a", 0, END - 1, line(12, 42), 30),
    (14, "other", "a", 0, END - 1, line(90, 2), None),
    (15, "official", None, 0, END - 1, line(100, 12), None),
    (16, "skater", "b", 0, END - 1, line(120, 30), None),
    (17, "goalie", "b", 0, END - 1, line(182, 42), None),
    (18, "skater", "a", 0, CHANGE, line(130, 70), None),
]
# id, side, kind, first and last moment, the stretches of paths. Ours only.
SHIFTS: list[tuple[int, str | None, str, int, int, list[list[int]]]] = [
    (1, "a", "skater", 0, CHANGE, [[1, 0, 249], [2, 280, CHANGE]]),
    *((id, "a", "skater", 0, CHANGE, [[id, 0, CHANGE]]) for id in (4, 5, 6)),
    (7, "a", "skater", 0, CHANGE, [[7, 0, 99], [19, 120, CHANGE]]),
    *((id, "a", "skater", CHANGE + 1, END - 1, [[id, CHANGE + 1, END - 1]]) for id in range(8, 13)),
    (13, "a", "goalie", 0, END - 1, [[13, 0, END - 1]]),
    (14, "a", "other", 0, END - 1, [[14, 0, END - 1]]),
    (15, None, "official", 0, END - 1, [[15, 0, END - 1]]),
    (20, "a", "skater", 560, END - 1, [[3, 560, END - 1]]),
]
# Mine is not seen for two seconds, and worked out for a little over one.
HIDDEN = range(180, 200)
WORKED = range(100, 112)
# The puck: first moment, the moments, seen or worked out, how sure.
PUCK: list[tuple[int, int, str, int]] = [
    (10, 10, "s", 90),  # Coming and going within ten seconds.
    (30, 8, "s", 90),
    (50, 9, "s", 90),
    (70, 10, "s", 90),
    (120, 30, "w", 40),  # Faint.
    (160, 20, "w", 80),  # Worked out and sure.
    (200, 81, "s", 90),  # There for eight seconds.
    (620, 30, "s", 90),
]


def _how(id: int, m: int) -> str:
    if id == ME[0] and m in HIDDEN:
        return "f"
    return "w" if id == ME[0] and m in WORKED else "s"


def game() -> dict[str, Any]:
    places: dict[int, Any] = {n: [] for n in range(FILES)}
    movement: dict[int, Any] = {n: [] for n in range(FILES)}
    paths = []
    for id, kind, side, first, last, way, _ in SKATERS:
        paths.append([id, kind, 95, side, 95 if side else 0, first, last])
        for n in range(FILES):
            start, stop = max(first, n * MINUTE), min(last, (n + 1) * MINUTE - 1)
            if start > stop:
                continue
            moments = range(start, stop + 1)
            how = "".join(_how(id, m) for m in moments)
            at = [way(m) for m in moments]
            off = [{"s": 15, "w": 20, "f": 60}[h] for h in how]
            key = {"id": id, "from": start - n * MINUTE}
            x, y = (steps([round(10 * p[i]) for p in at]) for i in (0, 1))
            places[n].append({**key, "x": x, "y": y, "how": how, "off": off})
            speed = [
                None if h == "f" else (200 if m < 120 else 40) if id in ME else 60
                for m, h in zip(moments, how, strict=True)
            ]
            movement[n].append(
                {
                    **key,
                    "speed": speed,
                    "speedOff": [None if v is None else 12 for v in speed],
                    "accel": [None if v is None else 0 for v in speed],
                    "accelOff": [None if v is None else 30 for v in speed],
                }
            )
    shifts = []
    for id, side, kind, on, off, parts in SHIFTS:
        fill = []
        if len(parts) > 1:
            (path, _, last), (_, first, _) = parts
            way = next(row[5] for row in SKATERS if row[0] == path)
            between = [way(m) for m in range(last + 1, first)]
            x, y = (steps([round(10 * p[i]) for p in between]) for i in (0, 1))
            fill.append({"from": last + 1, "x": x, "y": y})
        row = {"id": id, "side": side, "kind": kind, "on": on, "off": off}
        shifts.append({**row, "parts": parts, "sure": [[90, off - on + 1]], "fill": fill})
    puck: dict[int, Any] = {n: {"runs": [], "who": [], "bends": []} for n in range(FILES)}
    for first, size, how, sure in PUCK:
        n = first // MINUTE
        puck[n]["runs"].append(
            {
                "from": first - n * MINUTE,
                "x": steps([1000 + 2 * k for k in range(size)]),
                "y": steps([400] * size),
                "how": how * size,
                "sure": [sure] * size,
                "speed": [20 if how == "s" else None] * size,
                "free": [50] * size,
            }
        )
    clock = {
        "periods": [{"from": 0, "to": END, "left": "a"}],
        "stops": [{"from": CHANGE, "to": 450, "dot": 4, "why": "offside", "sure": 80}],
    }
    drawn = made_up()[0]  # The same drawn sheet and camera.
    sets = {"places": made({"code": "made-up-1"}, {}, FILES)}
    for name, files in (("movement", FILES), ("paths", 1), ("shifts", 1), ("puck", FILES)):
        sets[name] = made({"code": "made-up-1"}, {"places": sets["places"]["make"]}, files)
    head = {**drawn, "seconds": SECONDS, "parts": sets}
    parts = {
        "places": places,
        "movement": movement,
        "paths": {0: paths},
        "shifts": {0: shifts},
        "puck": puck,
    }
    check_parts(parts, check_head(head))
    head["puck"] = puck_figure(check_head(head), parts, clock)
    check_head(head)
    colors = head["sides"]
    numbers = {
        str(n): [
            [id, number, colors[side], start, stop, 90]
            for id, kind, side, first, last, _, number in SKATERS
            if number is not None and side and kind in ("skater", "goalie")
            for start, stop in [(max(first, n * MINUTE), min(last, (n + 1) * MINUTE - 1))]
            if start <= stop
        ]
        for n in range(FILES)
    }
    text = {
        name: {str(n): value for n, value in parts[name].items()}
        for name in ("places", "movement", "puck")
    }
    # As the page is sent it.
    sent = {name: {"files": part["files"]} for name, part in head["parts"].items()}
    # As stored: each number read on a part of its path only. `numbers` is what the page is
    # sent of them, carried over the shifts.
    read = [
        [id, number, colors[side], 30, 90, first + (last - first) // 4, first + (last - first) // 2]
        for id, kind, side, first, last, _, number in SKATERS
        if number is not None and side and kind in ("skater", "goalie")
    ]
    return {
        "head": {**{k: v for k, v in head.items() if k != "versions"}, "parts": sent},
        "paths": paths,
        **text,
        "read": read,
        "numbers": numbers,
        # As sent to who played: mine are marked.
        "shifts": [{**s, "mine": True} if s["id"] in MINE else s for s in shifts],
        "figures": list(ME),
        "change": CHANGE,
        "leftOut": LEFT_OUT,
    }


if __name__ == "__main__":
    FILE.write_text(json.dumps(game(), separators=(",", ":")) + "\n")
