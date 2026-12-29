"""The form of a game's record, and the checks every file of it passes.

form.ts holds the same types, limits and checks. A change goes into both, and
into the made-up record both are tested on.
"""

from __future__ import annotations

import gzip
import hashlib
import json
import math
import re
import zlib
from collections.abc import Callable, Mapping
from functools import cache
from itertools import accumulate, pairwise
from pathlib import Path
from typing import Any, Literal, NamedTuple, NotRequired, TypedDict, TypeGuard

from . import body

type Side = Literal["a", "b"] | None
type Kind = Literal["skater", "goalie", "official", "other", "unknown"]
type PartName = str  # A name in PARTS.
type XY = list[float]
# Seconds, and the spots of the map. No spots where the film has no map.
type Look = tuple[float, list[list[int | None]] | None]
# A part's files by minute, one file at 0. Objects on purpose: ask open_record.
type Loaded = Mapping[PartName, Mapping[int, object]]


def number_and_color(spot: list[int | None]) -> tuple[int | None, int | None]:
    """The number read and the shirt color of a map's spot, each None where not told.

    A spot is a row of the director's map, never a tracker's row: the two have
    their columns in different places. A row of 12 tells neither.
    """
    if len(spot) < 15:
        return None, None
    return spot[14], spot[8] or None


Made = TypedDict("Made", {"make": str, "of": dict[str, str], "from": dict[str, str], "files": int})


class RinkOff(TypedDict):
    middle: float
    ends: float


class RinkForm(TypedDict):
    id: str
    version: int
    length: float
    width: float
    goals: list[XY]
    blue: list[float]
    dots: list[XY]
    off: RinkOff


class Cam(TypedDict):
    at: list[float]
    yaw: float
    pitch: float
    roll: float
    off: float


# The codes of two teams whose cloth has no color's name of its own: the darker, the lighter.
# They come after the colors and tell the sides apart, never what anybody wears.
UNNAMED = 17, 18


class Sides(TypedDict):
    a: int | None
    b: int | None


class PuckFigure(TypedDict):
    there: float  # the share of play in which the puck is there
    steady: bool  # steady enough to be drawn unasked


class Versions(TypedDict):
    """The numbers of a film's reading, a part each. None in an old record: 0."""

    places: int
    puck: int
    answers: int
    skeletons: int


@cache
def versions_now() -> Versions:
    """A part's number is how many raises it has in record-versions.json, as versions.ts reads it."""
    listed = json.loads((Path(__file__).parents[2] / "record-versions.json").read_text())
    return {name: len(listed[name]) for name in Versions.__annotations__}  # type: ignore[return-value]


class Head(TypedDict):
    v: Literal[1]
    seconds: float
    rate: Literal[10]
    looks: Literal[5]
    rink: RinkForm
    cam: Cam
    sides: Sides
    kits: NotRequired[dict[str, str]]  # a side's true color, for drawing only
    parts: dict[str, Made]
    prior: NotRequired[dict[str, Made]]
    puck: NotRequired[PuckFigure]  # only with a puck part
    versions: NotRequired[Versions]
    # Each network the store may change: the hash of the one that ran, "failed", or
    # "nothing" where nothing asked it. No key at all: an old record.
    nets: NotRequired[dict[str, str]]
    # Only where the graphics chip is: whether the network ran on it to the end.
    forms: NotRequired[dict[str, bool]]


PathMinute = TypedDict(
    "PathMinute",
    {"id": int, "from": int, "x": list[int], "y": list[int], "how": str, "off": list[int]},
)
MoveMinute = TypedDict(
    "MoveMinute",
    {
        "id": int,
        "from": int,
        "speed": list[int | None],
        "speedOff": list[int | None],
        "accel": list[int | None],
        "accelOff": list[int | None],
    },
)
# id, kind, how sure, side, how sure, first and last moment of the game.
type PathRow = tuple[int, Kind, int, Side, int, int, int]
Period = TypedDict("Period", {"from": int, "to": int, "left": Side})
Stop = TypedDict(
    "Stop", {"from": int, "to": int, "dot": int | None, "why": str | None, "sure": int}
)


class Clock(TypedDict):
    periods: list[Period]
    stops: list[Stop]


Play = TypedDict(
    "Play",
    {
        "kind": str,
        "from": int,
        "to": int,
        "side": Side,
        "about": int | None,
        "who": dict[str, int],
        "values": dict[str, int],
        "seen": int,
    },
)

# A way nobody saw. Tenths of a foot: the first whole, then steps.
Fill = TypedDict("Fill", {"from": int, "x": list[int], "y": list[int]})


class Shift(TypedDict):
    """One person from stepping on to stepping off: stretches of paths, and the way between.

    Every moment from on to off lies in one part or in one fill.
    """

    id: int
    side: Side
    kind: Kind
    on: int
    off: int
    parts: list[list[int]]  # Path, first and last moment of the game.
    # How sure, 0 to 100, and for how many moments. Nothing: not told.
    sure: list[list[int]]
    fill: list[Fill]


class Tally(TypedDict):
    """What was counted for each shift and for the team: shift 0 is side a, shift -1 side b.

    The Workshop knows which is ours. It stores that one as shift 0 and nothing of the other.

    Period 0: not known. A key is a place in `keys`. No share and no average.
    """

    list: int  # The version of stats.json.
    keys: list[str]  # Names of sums, in the order of stats.json.
    rows: list[list[int]]  # Shift, period, key, top, bottom.
    # Shift, period, key, and how many values lie in each step of the number.
    bins: list[tuple[int, int, int, list[int]]]


class Sum(TypedDict):
    key: str
    top: str
    bottom: str


class Stat(TypedDict):
    """form.ts says what each field means."""

    id: str
    name: str
    row: int
    kind: Literal["share", "count", "mean", "middle", "ratio", "best"]
    sums: list[str]
    unit: str
    about: Literal["player", "pair", "line", "goalie", "team", "scout"]
    least: int
    needs: list[PartName]
    limits: dict[str, float]
    spread: float
    steps: NotRequired[list[float]]


class StatList(TypedDict):
    version: int
    sums: list[Sum]
    stats: list[Stat]


# One value a moment. Tenths of a foot: the first whole, then steps. How: s seen, w worked
# out. Sure is 0 to 100, speed tenths of a foot a second, free the chance nobody has it.
PuckRun = TypedDict(
    "PuckRun",
    {
        "from": int,
        "x": list[int],
        "y": list[int],
        "how": str,
        "sure": list[int],
        "speed": list[int | None],
        "free": list[int],
    },
)


class Answer(TypedDict):
    """What the tracking says of one moment. says: 1 yes, 0 no, None not told. Weak: it
    hangs on a guess and is never an answer by itself."""

    kind: Literal["onTime", "recovery", "change", "pass"]
    at: int  # Moment of the game.
    path: int
    shift: int | None
    says: int | None
    sure: int
    weak: bool
    facts: dict[str, int]  # Of FACTS. took is in tenths of a second.


class PuckMinute(TypedDict):
    """A moment in no run has no place."""

    runs: list[PuckRun]
    who: list[tuple[int, int, int, int]]  # First and last moment, path, chance.
    bends: list[tuple[int, int, int, str, int | None]]  # Moment, x, y, why, path.


class ScorePeriod(TypedDict):
    at: int  # Moment of the game at which the clock left 18:00.
    period: int | None  # As the board showed it. None: not known.


# One side's number went up. after: the last moment with the old score, by: the first with
# the new one. clock: the seconds left on it at both. ran: whether it ran between them.
ScoreChange = TypedDict(
    "ScoreChange",
    {
        "side": Literal["home", "guest"],  # Of the board, never of the league's sheet.
        "from": int,
        "to": int,
        "after": int,
        "by": int,
        "clock": list[int | None],
        "ran": bool | None,
        "period": int | None,
    },
)


class Scoreboard(TypedDict):
    """What the rink's scoreboard showed. With a reason in `why` nothing else is known."""

    v: int
    why: str | None  # Of NO_BOARD, for the whole film.
    at: list[int]  # Moments of the pictures: the first whole, then steps.
    # For how many pictures in a row a field showed what: a value, or a word of UNREAD.
    clock: list[tuple[int, int | str]]  # Seconds left.
    period: list[tuple[int, int | str]]
    home: list[tuple[int, int | str]]
    guest: list[tuple[int, int | str]]
    periods: list[ScorePeriod]
    changes: list[ScoreChange]


RATE = 10
MINUTE = 60 * RATE
# One period lasts no longer. A longer one holds breaks that were not found.
LONGEST_PERIOD = 30 * MINUTE
HEAD_BYTES = 16 * 1024
MAX_PARTS = 16
MAX_OF = 16  # Versions a make names.
MAX_MINUTES = 240
MAX_IN_MINUTE = 400
MAX_AT_ONCE = 40
MAX_VALUES = 30_000  # Moments, over all paths of a minute.
MAX_PATHS = 20_000
MAX_PLAYS = 2_000
MAX_ANSWERS = 5_000
MAX_STOPS = 400
MAX_SHIFTS = 4_000
MAX_IN_SHIFT = 1_000  # Stretches of paths in a shift, and ways between.
MAX_OF_PATH = 400  # Stretches of one path.
MAX_STRETCHES = 20_000
MAX_PERIODS = 8
MAX_KEYS = 200
MAX_ROWS = 40_000
MAX_BINS = 6_000
BINS = 16  # Counts of a middle, and its steps.
MAX_SUM = 10_000_000
# Of the puck in a minute: no more than its moments can make.
MAX_RUNS = MINUTE // 2
MAX_WHO = 4 * MINUTE
MAX_BENDS = MINUTE
MAX_ID = 2**31 - 1
MAX_PICTURES = MAX_MINUTES * 30  # Of the scoreboard: one in two seconds.
MAX_CHANGES = 100
MAX_CLOCK = 99 * 60 + 59

KINDS = ("skater", "goalie", "official", "other", "unknown")
WHY = ("goal", "offside", "icing", "frozen", "period", "other")
YES_NO = ("open", "net_side", "attacked")
BENDS = ("touch", "board", "net")
ANSWERS = ("onTime", "recovery", "change", "pass")
FACTS = ("feet", "took", "back")
NO_BOARD = ("no_board", "not_found", "not_followed", "dark")
SHOWN = {"clock": (0, MAX_CLOCK), "period": (0, 5), "home": (0, 99), "guest": (0, 99)}
UNREAD = ("dark", "unsure", "stands", "before", "after")


class Names(NamedTuple):
    about: str | None  # The role a play judges. None: the team.
    who: tuple[str, ...]
    values: tuple[str, ...]


PLAYS: Mapping[str, Names] = {
    "entry": Names(None, ("lead", "defender"), ("attackers", "defenders", "gap_ft", "zone_s")),
    "support": Names(None, ("lead", "mate"), ("apart_ft", "angle", "open")),
    "forecheck": Names(
        None,
        ("turns", "first", "second", "high"),
        ("in_zone", "first_ft", "second_ft", "high_ft"),
    ),
    "backcheck": Names("back", ("late", "back"), ("behind_ft", "net_side", "took_s")),
    "change": Names(
        None,
        (*(f"off{n}" for n in range(1, 7)), *(f"on{n}" for n in range(1, 7))),
        ("off", "on", "cover", "attacked"),
    ),
    "attack": Names(None, (), ("ended", "held")),
    "pressure": Names(None, ("carrier", "presser"), ("gap_ft", "held")),
}

_REFUSED = "Not a game record"
_MAKE = re.compile(r"[0-9a-f]{12}")
_PART = re.compile(r"[a-z]{1,16}")
_WORD = re.compile(r"[A-Za-z0-9._:+-]{1,64}")
_NAME = re.compile(r"[A-Za-z0-9._-]{1,128}")
_KEY = re.compile(r"[a-z][a-z0-9_]{0,31}")


# ---- Small checks --------------------------------------------------------------


def _int(v: object, low: int, high: int) -> TypeGuard[int]:
    return type(v) is int and low <= v <= high


def _number(v: object, low: float, high: float) -> bool:
    # Refuses what is not finite too.
    return type(v) in (int, float) and low <= v <= high  # type: ignore[operator]


def _fields(v: object, *names: str) -> TypeGuard[dict[str, Any]]:
    return type(v) is dict and v.keys() == set(names)


def _text(v: object, form: re.Pattern[str]) -> TypeGuard[str]:
    return type(v) is str and form.fullmatch(v) is not None


def _rows(v: object, most: int) -> TypeGuard[list[Any]]:
    return type(v) is list and len(v) <= most


def _side(v: object) -> bool:
    return v is None or (type(v) is str and v in ("a", "b"))


def _one_of(v: object, words: tuple[str, ...]) -> bool:
    return type(v) is str and v in words


def _once(ids: list[int]) -> bool:
    return len(set(ids)) == len(ids)


def _moments(head: Head) -> int:
    return head["parts"]["places"]["files"] * MINUTE


# ---- The head ------------------------------------------------------------------


def _made(v: object) -> bool:
    return (
        _fields(v, "make", "of", "from", "files")
        and _text(v["make"], _MAKE)
        and type(v["of"]) is dict
        and len(v["of"]) <= MAX_OF
        and all(_text(k, _WORD) and _text(w, _WORD) for k, w in v["of"].items())
        and type(v["from"]) is dict
        and len(v["from"]) <= MAX_PARTS
        and all(_text(k, _PART) and _text(m, _MAKE) for k, m in v["from"].items())
        and _int(v["files"], 1, MAX_MINUTES)
    )


def _parts(v: object, seconds: float) -> bool:
    if type(v) is not dict or len(v) > MAX_PARTS or not {"places", "movement", "paths"} <= v.keys():
        return False
    if not all(_text(name, _PART) and _made(one) for name, one in v.items()):
        return False
    for name, rule in PARTS.items():
        if name not in v:
            continue
        if v[name]["files"] != (math.ceil(seconds / 60) if rule.minutes else 1):
            return False
        if any(k not in v or v[k]["make"] != make for k, make in v[name]["from"].items()):
            return False
        if not set(rule.needs) <= v[name]["from"].keys():
            return False
    return True


def _point(v: object, length: float, width: float) -> bool:
    return _rows(v, 2) and len(v) == 2 and _number(v[0], 0, length) and _number(v[1], 0, width)


def _rink(v: object) -> bool:
    if (
        not _fields(v, "id", "version", "length", "width", "goals", "blue", "dots", "off")
        or not _text(v["id"], _NAME)
        or not _int(v["version"], 1, 1_000_000)
        or not _number(v["length"], 170, 215)
        or not _number(v["width"], 75, 105)
    ):
        return False
    length, width = v["length"], v["width"]
    goals, blue, dots, off = v["goals"], v["blue"], v["dots"], v["off"]
    return (
        _rows(goals, 2)
        and len(goals) == 2
        and all(_point(p, length, width) for p in goals)
        and goals[0][0] < goals[1][0]
        and _rows(blue, 2)
        and len(blue) == 2
        and all(_number(x, 0, length) for x in blue)
        and blue[0] < blue[1]
        and _rows(dots, 9)
        and len(dots) == 9
        and all(_point(p, length, width) for p in dots)
        and all(a < b for a, b in pairwise(dots))
        and _fields(off, "middle", "ends")
        and _number(off["middle"], 0, 100)
        and _number(off["ends"], 0, 100)
    )


def _cam(v: object) -> bool:
    return (
        _fields(v, "at", "yaw", "pitch", "roll", "off")
        and _rows(v["at"], 3)
        and len(v["at"]) == 3
        and all(_number(n, -1000, 1000) for n in v["at"])
        and all(_number(v[k], -6.3, 6.3) for k in ("yaw", "pitch", "roll"))
        and _number(v["off"], 0, 100)
    )


def _kits(v: object, sides: Sides) -> bool:
    """One lower-case hex a side, only for a side whose color is known."""
    return type(v) is dict and all(
        k in ("a", "b")
        and sides[k] is not None
        and type(c) is str
        and re.fullmatch("#[0-9a-f]{6}", c) is not None
        for k, c in v.items()
    )


def _figure(v: object, parts: object) -> bool:
    """What is said of the puck, only where there is a puck part."""
    return (
        _fields(v, "there", "steady")
        and _number(v["there"], 0, 1)
        and type(v["steady"]) is bool
        and type(parts) is dict
        and "puck" in parts
    )


def _versions(v: object) -> bool:
    return _fields(v, *Versions.__annotations__) and all(_int(n, 0, 1_000_000) for n in v.values())


def _nets(v: object) -> bool:
    return (
        type(v) is dict
        and v.keys() <= {"numbers", "puck-judge"}
        and all(
            type(n) is str and re.fullmatch("[0-9a-f]{64}|failed|nothing", n) is not None
            for n in v.values()
        )
    )


def _forms(v: object) -> bool:
    """Whether a network ran on the graphics chip to the end. The puck's judge never does."""
    return _fields(v, "numbers") and type(v["numbers"]) is bool


def check_head(raw: object) -> Head:
    """The head as given, or a ValueError. A part of a later version is left alone."""
    known = ("v", "seconds", "rate", "looks", "rink", "cam", "sides", "parts")
    optional = ("prior", "kits", "puck", "versions", "nets", "forms")
    if (
        type(raw) is not dict
        or not _fields(raw, *known, *(k for k in optional if k in raw))
        or not all(_int(raw[k], n, n) for k, n in (("v", 1), ("rate", RATE), ("looks", 5)))
        or not _number(raw["seconds"], 0.001, MAX_MINUTES * 60)
        or not _rink(raw["rink"])
        or not _cam(raw["cam"])
        or not _fields(raw["sides"], "a", "b")
        or not all(c is None or _int(c, 1, UNNAMED[1]) for c in raw["sides"].values())
        or ("kits" in raw and not _kits(raw["kits"], raw["sides"]))
        or ("puck" in raw and not _figure(raw["puck"], raw["parts"]))
        or ("versions" in raw and not _versions(raw["versions"]))
        or ("nets" in raw and not _nets(raw["nets"]))
        or ("forms" in raw and not _forms(raw["forms"]))
        or not _parts(raw["parts"], raw["seconds"])
        or ("prior" in raw and not _parts(raw["prior"], raw["seconds"]))
        or len(json.dumps(raw, separators=(",", ":"))) > HEAD_BYTES
    ):
        raise ValueError(_REFUSED)
    return raw  # type: ignore[return-value]


# ---- The parts -----------------------------------------------------------------


def _paths_of_minute(
    v: object,
    first: Callable[[dict[str, Any]], object],
    moments: int = MINUTE,
    most: int = MAX_VALUES,
) -> TypeGuard[list[dict[str, Any]]]:
    """Counts before content: how many paths, how many moments, how many at once.

    `first` gives a list of a row that has a value for every moment.
    """
    if not _rows(v, MAX_IN_MINUTE):
        return False
    total, change = 0, [0] * (moments + 1)
    for row in v:
        if (
            type(row) is not dict
            or not _int(row.get("id"), 1, MAX_ID)
            or not _int(row.get("from"), 0, moments - 1)
        ):
            return False
        values = first(row)
        if not _rows(values, moments - row["from"]) or not values:
            return False
        total += len(values)
        change[row["from"]] += 1
        change[row["from"] + len(values)] -= 1
    return (
        total <= most and max(accumulate(change)) <= MAX_AT_ONCE and _once([row["id"] for row in v])
    )


def _line(v: object, size: int, low: int, high: int) -> bool:
    return (
        type(v) is list
        and len(v) == size
        and set(map(type, v)) == {int}
        and min(v) >= low
        and max(v) <= high
    )


def _steps(v: object, size: int, feet: float) -> bool:
    if type(v) is not list or len(v) != size or set(map(type, v)) != {int}:
        return False
    at = list(accumulate(v))
    return min(at) >= -500 and max(at) <= (feet + 50) * 10


def _places(v: object, head: Head) -> bool:
    if not _paths_of_minute(v, lambda row: row.get("x")):
        return False
    rink = head["rink"]
    for row in v:
        size = len(row["x"])
        if not (
            _fields(row, "id", "from", "x", "y", "how", "off")
            and _steps(row["x"], size, rink["length"])
            and _steps(row["y"], size, rink["width"])
            and type(row["how"]) is str
            and len(row["how"]) == size
            and set(row["how"]) <= set("swf-")
            and _line(row["off"], size, 0, 999)
            and all(
                (off == 0) == (how == "-") and (how != "-" or x == y == 0)
                for how, off, x, y in zip(row["how"], row["off"], row["x"], row["y"], strict=True)
            )
        ):
            return False
    return True


def _pair(values: object, off: object, size: int, low: int, high: int) -> bool:
    """A value and how far off it may be are known together or not at all."""
    if not (_rows(values, size) and _rows(off, size) and len(values) == len(off) == size):
        return False
    if any((a is None) != (b is None) for a, b in zip(values, off, strict=True)):
        return False
    a, b = ([n for n in line if n is not None] for line in (values, off))
    return not a or (_line(a, len(a), low, high) and _line(b, len(b), 0, 999))


def _movement(v: object, head: Head) -> bool:
    return _paths_of_minute(v, lambda row: row.get("speed")) and all(
        _fields(row, "id", "from", "speed", "speedOff", "accel", "accelOff")
        and _pair(row["speed"], row["speedOff"], len(row["speed"]), 0, 400)
        and _pair(row["accel"], row["accelOff"], len(row["speed"]), -600, 600)
        for row in v
    )


def _movement_fits(files: Mapping[int, Any], parts: Loaded) -> bool:
    """A reader may be given fewer paths, never other ones. No speed without a place."""
    places: Any = parts.get("places", {})
    for n, rows in files.items():
        ways = {row["id"]: row for row in places.get(n, [])}
        for row in rows:
            way = ways.get(row["id"])
            if way is None or (way["from"], len(way["x"])) != (row["from"], len(row["speed"])):
                return False
            if any(
                how == "-" and (speed is not None or accel is not None)
                for how, speed, accel in zip(way["how"], row["speed"], row["accel"], strict=True)
            ):
                return False
    return True


def _paths(v: object, head: Head) -> bool:
    last = _moments(head) - 1
    return (
        _rows(v, MAX_PATHS)
        and all(
            _rows(row, 7)
            and len(row) == 7
            and _int(row[0], 1, MAX_ID)
            and _one_of(row[1], KINDS)
            and _int(row[2], 0, 100)
            and _side(row[3])
            and _int(row[4], 0, 100)
            and _int(row[6], 0, last)
            and _int(row[5], 0, row[6])
            for row in v
        )
        and _once([row[0] for row in v])
    )


def _apart(spans: list[tuple[int, int]]) -> bool:
    """No two at one moment."""
    return all(a[1] < b[0] for a, b in pairwise(sorted(spans)))


def _shift(v: object, head: Head) -> bool:
    if (
        not _fields(v, "id", "side", "kind", "on", "off", "parts", "sure", "fill")
        or not _int(v["id"], 1, MAX_ID)
        or not _side(v["side"])
        or not _one_of(v["kind"], KINDS)
        or not _int(v["off"], 0, _moments(head) - 1)
        or not _int(v["on"], 0, v["off"])
        or not _rows(v["parts"], MAX_IN_SHIFT)
        or not v["parts"]
        or not _rows(v["fill"], MAX_IN_SHIFT)
    ):
        return False
    on, off, size = v["on"], v["off"], v["off"] - v["on"] + 1
    if not all(
        _line(part, 3, 0, MAX_ID) and part[0] >= 1 and on <= part[1] <= part[2] <= off
        for part in v["parts"]
    ) or not all(
        _fields(way, "from", "x", "y")
        and _int(way["from"], on, off)
        and _rows(way["x"], off - way["from"] + 1)
        and way["x"]
        and _steps(way["x"], len(way["x"]), head["rink"]["length"])
        and _steps(way["y"], len(way["x"]), head["rink"]["width"])
        for way in v["fill"]
    ):
        return False
    spans = [(first, last) for _, first, last in v["parts"]]
    spans += [(way["from"], way["from"] + len(way["x"]) - 1) for way in v["fill"]]
    return (
        _apart(spans)
        and sum(b - a + 1 for a, b in spans) == size
        and _rows(v["sure"], size)
        and all(
            _rows(run, 2) and len(run) == 2 and _int(run[0], 0, 100) and _int(run[1], 1, size)
            for run in v["sure"]
        )
        and (not v["sure"] or sum(n for _, n in v["sure"]) == size)
    )


def _stretches(shifts: list[Shift]) -> dict[int, list[tuple[int, int]]]:
    of: dict[int, list[tuple[int, int]]] = {}
    for shift in shifts:
        for path, first, last in shift["parts"]:
            of.setdefault(path, []).append((first, last))
    return of


def _shifts(v: object, head: Head) -> bool:
    if (
        not _rows(v, MAX_SHIFTS)
        or not all(_shift(row, head) for row in v)
        or not _once([row["id"] for row in v])
    ):
        return False
    of = _stretches(v).values()
    # A moment of a path is in one shift.
    return sum(map(len, of)) <= MAX_STRETCHES and all(
        len(spans) <= MAX_OF_PATH and _apart(spans) for spans in of
    )


def _shifts_fit(files: Mapping[int, Any], parts: Loaded) -> bool:
    """Stretches of paths there are, inside their first and last moment."""
    rows: Any = parts.get("paths", {}).get(0, [])
    ends = {row[0]: (row[5], row[6]) for row in rows}
    return all(
        path in ends and all(ends[path][0] <= a and b <= ends[path][1] for a, b in spans)
        for shifts in files.values()
        for path, spans in _stretches(shifts).items()
    )


def _span(row: dict[str, Any], head: Head) -> bool:
    return _int(row["to"], 0, _moments(head)) and _int(row["from"], 0, row["to"])


def _clock(v: object, head: Head) -> bool:
    return (
        _fields(v, "periods", "stops")
        and _rows(v["periods"], MAX_PERIODS)
        and _rows(v["stops"], MAX_STOPS)
        and all(
            _fields(row, "from", "to", "left") and _span(row, head) and _side(row["left"])
            for row in v["periods"]
        )
        and all(
            _fields(row, "from", "to", "dot", "why", "sure")
            and _span(row, head)
            and (row["dot"] is None or _int(row["dot"], 0, 8))
            and (row["why"] is None or _one_of(row["why"], WHY))
            and _int(row["sure"], 0, 100)
            for row in v["stops"]
        )
    )


def _play(v: object, head: Head) -> bool:
    if (
        not _fields(v, "kind", "from", "to", "side", "about", "who", "values", "seen")
        or type(v["kind"]) is not str
        or v["kind"] not in PLAYS
        or not _span(v, head)
        or not _side(v["side"])
        or type(v["who"]) is not dict
        or type(v["values"]) is not dict
        or not _int(v["seen"], 0, 100)
    ):
        return False
    names = PLAYS[v["kind"]]
    return (
        all(k in names.who and _int(n, 1, MAX_ID) for k, n in v["who"].items())
        and all(
            k in names.values and (_int(n, 0, 1) if k in YES_NO else _int(n, -10_000, 10_000))
            for k, n in v["values"].items()
        )
        and (
            v["about"] is None
            if names.about is None
            else _int(v["about"], 1, MAX_ID) and v["who"].get(names.about) == v["about"]
        )
    )


def _plays(v: object, head: Head) -> bool:
    return _rows(v, MAX_PLAYS) and all(_play(row, head) for row in v)


def _answer(v: object, head: Head) -> bool:
    return (
        _fields(v, *Answer.__annotations__)
        and _one_of(v["kind"], ANSWERS)
        and _int(v["at"], 0, _moments(head))
        and _int(v["path"], 1, MAX_ID)
        and (v["shift"] is None or _int(v["shift"], 1, MAX_ID))
        and (v["says"] is None or _int(v["says"], 0, 1))
        and _int(v["sure"], 0, 100)
        and v["weak"] is (v["kind"] == "pass")
        and type(v["facts"]) is dict
        and all(k in FACTS and _int(n, -10_000, 10_000) for k, n in v["facts"].items())
    )


def _answers(v: object, head: Head) -> bool:
    return _rows(v, MAX_ANSWERS) and all(_answer(row, head) for row in v)


def _counted(v: list[Any], keys: int) -> bool:
    """Shift, period and key of a row, each together once: twice would count double."""
    return all(
        _int(row[0], -1, MAX_ID) and _int(row[1], 0, MAX_PERIODS) and _int(row[2], 0, keys - 1)
        for row in v
    ) and len({(row[0], row[1], row[2]) for row in v}) == len(v)


def _tally(v: object, head: Head) -> bool:
    return (
        _fields(v, "list", "keys", "rows", "bins")
        and _int(v["list"], 1, 1_000_000)
        and _rows(v["keys"], MAX_KEYS)
        and all(_text(key, _KEY) for key in v["keys"])
        and _once(v["keys"])
        and _rows(v["rows"], MAX_ROWS)
        and _rows(v["bins"], MAX_BINS)
        and all(_line(row, 5, -MAX_SUM, MAX_ID) and max(row[3:]) <= MAX_SUM for row in v["rows"])
        and all(
            _rows(row, 4) and len(row) == 4 and _line(row[3], BINS, 0, MAX_SUM) for row in v["bins"]
        )
        and _counted(v["rows"], len(v["keys"]))
        and _counted(v["bins"], len(v["keys"]))
    )


def _on_ice(v: object, size: int, feet: float) -> bool:
    """As _steps, and never off the sheet: there is no puck out there."""
    if not _line(v, size, -MAX_ID, MAX_ID):
        return False
    at = list(accumulate(v))  # type: ignore[arg-type]
    return min(at) >= 0 and max(at) <= feet * 10


def _puck_run(v: object, head: Head) -> bool:
    if (
        not _fields(v, "from", "x", "y", "how", "sure", "speed", "free")
        or not _int(v["from"], 0, MINUTE - 1)
        or not _rows(v["x"], MINUTE - v["from"])
        or not v["x"]
    ):
        return False
    size = len(v["x"])
    return (
        _on_ice(v["x"], size, head["rink"]["length"])
        and _on_ice(v["y"], size, head["rink"]["width"])
        and type(v["how"]) is str
        and len(v["how"]) == size
        and set(v["how"]) <= set("sw")
        and _line(v["sure"], size, 0, 100)
        and _line(v["free"], size, 0, 100)
        and _rows(v["speed"], size)
        and len(v["speed"]) == size
        # A speed is a number of the game: only what is seen has one.
        and all(
            speed is None or (how == "s" and _int(speed, 0, 1600))
            for how, speed in zip(v["how"], v["speed"], strict=True)
        )
    )


def _puck(v: object, head: Head) -> bool:
    if (
        not _fields(v, "runs", "who", "bends")
        or not _rows(v["runs"], MAX_RUNS)
        or not _rows(v["who"], MAX_WHO)
        or not _rows(v["bends"], MAX_BENDS)
        or not all(_puck_run(run, head) for run in v["runs"])
    ):
        return False
    length, width = head["rink"]["length"], head["rink"]["width"]
    return (
        # One puck: a run starts after the one before.
        all(a["from"] + len(a["x"]) <= b["from"] for a, b in pairwise(v["runs"]))
        and all(
            _rows(row, 4)
            and len(row) == 4
            and _int(row[1], 0, MINUTE - 1)
            and _int(row[0], 0, row[1])
            and _int(row[2], 1, MAX_ID)
            and _int(row[3], 20, 100)
            for row in v["who"]
        )
        # All stretches together: a reader asks about every moment of each.
        and sum(row[1] - row[0] + 1 for row in v["who"]) <= MAX_WHO
        and all(
            _rows(row, 5)
            and len(row) == 5
            and _int(row[0], 0, MINUTE - 1)
            and _int(row[1], 0, math.floor(length * 10))
            and _int(row[2], 0, math.floor(width * 10))
            and _one_of(row[3], BENDS)
            and (row[4] is None or (row[3] == "touch" and _int(row[4], 1, MAX_ID)))
            for row in v["bends"]
        )
    )


def _puck_fits(files: Mapping[int, Any], parts: Loaded) -> bool:
    """Whoever could have it is a path there is: nobody who was left out."""
    rows: Any = parts.get("paths", {}).get(0, [])
    ids = {row[0] for row in rows}
    return all(
        {row[2] for row in minute["who"]} <= ids
        and {row[4] for row in minute["bends"]} - {None} <= ids
        for minute in files.values()
    )


def _shown(v: object, pictures: int, low: int, high: int) -> bool:
    """A field's runs cover every picture once."""
    return (
        _rows(v, pictures)
        and all(
            _rows(run, 2)
            and len(run) == 2
            and _int(run[0], 1, pictures)
            and (_int(run[1], low, high) or _one_of(run[1], UNREAD))
            for run in v
        )
        and sum(run[0] for run in v) == pictures
    )


def _change(v: object, head: Head) -> bool:
    if not (
        _fields(v, "side", "from", "to", "after", "by", "clock", "ran", "period")
        and _one_of(v["side"], ("home", "guest"))
        and _int(v["to"], 1, 99)
        and _int(v["from"], 0, v["to"] - 1)
        and _int(v["by"], 1, _moments(head))
        and _int(v["after"], 0, v["by"] - 1)
        and _rows(v["clock"], 2)
        and len(v["clock"]) == 2
        and all(left is None or _int(left, 0, MAX_CLOCK) for left in v["clock"])
        and (v["period"] is None or _int(v["period"], 1, 5))
    ):
        return False
    a, b = v["clock"]
    return v["ran"] is (None if a is None or b is None else a != b)


def _scoreboard(v: object, head: Head) -> bool:
    if not (
        _fields(v, "v", "why", "at", *SHOWN, "periods", "changes")
        and _int(v["v"], 1, 1)
        and (v["why"] is None or _one_of(v["why"], NO_BOARD))
        and _rows(v["at"], MAX_PICTURES)
        and all(_int(step, 0 if n == 0 else 1, _moments(head)) for n, step in enumerate(v["at"]))
        and sum(v["at"]) <= _moments(head)
        and all(_shown(v[name], len(v["at"]), *limits) for name, limits in SHOWN.items())
        and _rows(v["periods"], MAX_PERIODS)
        and all(
            _fields(one, "at", "period")
            and _int(one["at"], 0, _moments(head))
            and (one["period"] is None or _int(one["period"], 1, 5))
            for one in v["periods"]
        )
        and all(a["at"] < b["at"] for a, b in pairwise(v["periods"]))
        and _rows(v["changes"], MAX_CHANGES)
        and all(_change(one, head) for one in v["changes"])
        and all(a["by"] <= b["by"] for a, b in pairwise(v["changes"]))
    ):
        return False
    # A film without a readable board says why, and no more.
    return not (v["at"] or v["periods"] or v["changes"]) if v["why"] else bool(v["at"])


def _first_body(row: dict[str, Any]) -> object:
    lists = row.get("body")
    return lists[0] if type(lists) is list and lists else None


def _body(v: object, head: Head) -> bool:
    """The envelope and the counts. What a version's rows hold is body.py's."""
    return (
        _fields(v, "v", "rows")
        and type(v["v"]) is int
        and v["v"] in body.BODIES
        and _paths_of_minute(v["rows"], _first_body, body.MOMENTS, body.MAX_VALUES)
        and all(map(body.BODIES[v["v"]], v["rows"]))
    )


class Part(NamedTuple):
    minutes: bool  # One file a minute, or one for the game.
    good: Callable[[object, Head], bool]
    # All its files against the other parts, once each has passed by itself.
    fits: Callable[[Mapping[int, Any], Loaded], bool] | None = None
    # Only a drawing opens it: nothing that judges, counts or moves is handed it.
    drawing: bool = False
    # The most KiB of a file, packed and unpacked, where not the usual.
    kib: tuple[int, int] | None = None
    # Parts its make must name.
    needs: tuple[PartName, ...] = ()

    @property
    def packed(self) -> int:
        return (self.kib[0] if self.kib else 128 if self.minutes else 512) * 1024

    @property
    def unpacked(self) -> int:
        return (self.kib[1] if self.kib else 512 if self.minutes else 2048) * 1024


# A new part is a line here and in form.ts.
PARTS: Mapping[PartName, Part] = {
    "places": Part(True, _places),
    "movement": Part(True, _movement, _movement_fits),
    "paths": Part(False, _paths),
    "body": Part(
        True, _body, body.body_fits, drawing=True, kib=(320, 1536), needs=("places", "paths")
    ),
    "shifts": Part(False, _shifts, _shifts_fit),
    "clock": Part(False, _clock),
    "plays": Part(False, _plays),
    "tally": Part(False, _tally),
    "puck": Part(True, _puck, _puck_fits),
    "scoreboard": Part(False, _scoreboard),
    "answers": Part(False, _answers, needs=("places", "paths", "shifts", "clock", "puck")),
}


def check_part(name: PartName, value: object, head: Head) -> object:
    """One unpacked file as given, or a ValueError."""
    if name not in PARTS or not PARTS[name].good(value, head):
        raise ValueError(_REFUSED)
    return value


def check_parts(parts: Loaded, head: Head) -> Loaded:
    """Every part by itself, then with the others, or a ValueError."""
    for name, files in parts.items():
        if name not in PARTS or name not in head["parts"]:
            raise ValueError("Not a part of this record")
        for n, value in files.items():
            if not _int(n, 0, head["parts"][name]["files"] - 1):
                raise ValueError("Not a file of a record")
            check_part(name, value, head)
    for name, files in parts.items():
        fits = PARTS[name].fits
        if fits and not fits(files, parts):
            raise ValueError(f"The {name} do not fit the other parts")
    return parts


# ---- Files ---------------------------------------------------------------------


def _float(text: str) -> float | int:
    """1.0 is 1, as it is in a browser."""
    value = float(text)
    return int(value) if value.is_integer() else value


def _never(_: str) -> object:
    raise ValueError(_REFUSED)


def _json(data: bytes) -> object:
    try:
        return json.loads(data.decode(), parse_float=_float, parse_constant=_never)
    except (ValueError, RecursionError):
        raise ValueError(_REFUSED) from None


def pack(rows: object) -> bytes:
    text = json.dumps(rows, separators=(",", ":"), allow_nan=False)
    return gzip.compress(text.encode(), 6, mtime=0)


def unpack(name: PartName, data: bytes, head: Head) -> object:
    """One checked file. Unpacking stops at the limit, however much is in it."""
    if name not in PARTS or len(data) > PARTS[name].packed:
        raise ValueError(_REFUSED)
    most = PARTS[name].unpacked
    stream = zlib.decompressobj(31)
    try:
        plain = stream.decompress(data, most + 1)
    except zlib.error:
        raise ValueError(_REFUSED) from None
    if len(plain) > most or not stream.eof or stream.unused_data:
        raise ValueError(_REFUSED)
    return check_part(name, _json(plain), head)


def record_file(part: PartName, make: str, n: int, files: int) -> str:
    """A file's place in the record's folder, from checked words only."""
    if (
        part not in PARTS
        or not _text(make, _MAKE)
        or not _int(files, 1, MAX_MINUTES)
        or not _int(n, 0, (files if PARTS[part].minutes else 1) - 1)
    ):
        raise ValueError("Not a file of a record")
    return f"{part}-{make}/{n}.gz"


def made(
    of: dict[str, str], from_: dict[str, str], files: int, make: str | None = None
) -> Made:
    text = json.dumps({"from": from_, "of": of}, sort_keys=True, separators=(",", ":"))
    make = make or hashlib.sha256(text.encode()).hexdigest()[:12]
    one: Made = {"make": make, "of": dict(of), "from": dict(from_), "files": files}
    if not _made(one):
        raise ValueError(_REFUSED)
    return one


def read_stats() -> StatList:
    """The one list of statistics: what is not in it is not counted.

    The film image holds only `video`, so this is a copy of
    src/team/coaching/record/stats.json; hone-tally-form.test.ts compares them.
    """
    return json.loads(Path(__file__).with_name("stats.json").read_text())


def read_maps(index: dict[str, Any], folder: Path) -> list[Look]:
    """Every look of a replay's maps, in seconds from the start of the fixture."""
    looks: list[Look] = []
    for n, part in enumerate(index["parts"]):
        path = folder / f"{n}.json"
        # A flat backup may stand without a map.
        if part.get("plain") and not path.exists():
            continue
        with path.open("rb") as file:
            data = file.read(512 * 1024 + 1)
        ticks = _json(data) if len(data) <= 512 * 1024 else None
        if type(ticks) is not list:
            raise ValueError("Not a replay map")
        for i, tick in enumerate(ticks):
            if (
                type(tick) is not list
                or len(tick) not in (5, 6)
                or not (tick[4] is None or type(tick[4]) is list)
            ):
                raise ValueError("Not a replay map")
            # A sixth value is the look's own time in microseconds.
            local = tick[5] / 1e6 if len(tick) == 6 else i / 5
            looks.append((part["start"] + local, tick[4]))
    return looks
