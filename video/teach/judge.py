"""The frozen judge of one stored record. `parts/numbers.py` calls `judge` inside a
round; nothing starts it by itself. Numbers only.

A record folder is head.json, numbers.json and record/ as a job leaves them.

"play"   the moments (tenths of a second) inside the periods of the record's part `clock`; without
         a clock, the whole film, and the line says so.
"player" a shift of the part `shifts` whose kind is not official and not other. Goalies are in, and
         so is `unknown`: officials nobody recognised count as players.
"sure"   carry(...).of(shift, t) gives a number with sure >= carry.HIM (90). Its own function.

Shares. sure_players: of players' time. sure_ice: of the time of every shift, officials too.
sure_sided: of players' time with a side. sure_skaters, sure_goalies: of the time of shifts of that
kind. side: players' time with a side.

Hidden looks. A look is one stay of readings of one number on one path (kept inputs: the record's
own stays, readings no more than 3 s apart; rebuilt inputs: a row of the numbers, which may join
several such stays), with 2 readings or more and sure >= 80, that touches play. Every look is hidden
once, in
SOLVES solves of the whole film: the looks of one shift go into different solves, so a solve hides
about a fifth of them, far apart. A look is then judged by carry(...).at(path, t) over its own
moments: agree (most sure moments say its number), differ (another), unsure (no sure moment).

Inputs of the solve. A record keeps no raw readings, so they are rebuilt: paths and places are the
record's, readings come from the rows of numbers.json (as many as the row counts, 0.3 s apart from
its first moment, each READ_SURE at most), meetings and breaks from places alone: "inputs":
"rebuilt". A caller that has what the solver was given puts its own `load` in place: "inputs":
"kept". Compare hidden looks only between lines with the same "inputs". `resolve_sure_players` says
how near the unhidden solve comes to what the record says. The shares themselves never come from a
re-solve of a record folder: they are what the record says.
"""
from __future__ import annotations

import json
import math
import random
import sys
import time
from collections import Counter, defaultdict
from concurrent.futures import ProcessPoolExecutor
from itertools import accumulate
from pathlib import Path

SOLVES, LEAST_READS, LEAST_SURE, SEED = 5, 2, 80, 20261227
READ_SURE = 0.9  # A rebuilt reading. Set on spent evenings, where the kept inputs are known.


def use(code: str) -> None:
    """The record's own functions, from this video folder."""
    global F, M, K
    sys.path.insert(0, code)
    from vision.record import carry as K  # noqa: PLC0415
    from vision.record import form as F
    from vision.record import shifts as M


def part(folder: Path, head: dict, name: str):
    p = head["parts"].get(name)
    return p and [
        F.unpack(name, (folder / "record" / F.record_file(name, p["make"], k, p["files"])).read_bytes(), head)
        for k in range(p["files"])
    ]


# ---- shares ---------------------------------------------------------------


def shares(shifts: list, rows: list, periods: list[tuple[int, int]]) -> dict:
    """periods: first and last moment. rows: NumberRow or lists like them."""
    told = K.carry(None, shifts, [K.NumberRow(*r) for r in rows])
    n: Counter[str] = Counter()
    numbers: list[tuple[str, int, int]] = []  # side, number, moments: players with a side.
    for s in shifts:
        player = s["kind"] not in ("official", "other")
        worn: Counter[int] = Counter()
        for a, b in periods:
            for m in range(max(a, s["on"]), min(b, s["off"]) + 1):
                said = told.of(s["id"], m / 10)
                sure = said.number is not None and said.sure is not None and said.sure >= K.HIM
                keys = ["ice"]
                if player:
                    keys += ["players", s["kind"]] + (["sided"] if s["side"] else [])
                for k in keys:
                    n[k] += 1
                    n[k + "+"] += sure
                if sure and player and s["side"]:
                    worn[said.number] += 1
        numbers += [(s["side"], number, k) for number, k in worn.items()]
    share = lambda a, b: round(100 * n[a] / n[b], 2) if n[b] else None
    return {
        "play_min": round(sum(b - a + 1 for a, b in periods) / 600, 1),
        "ice_min": round(n["ice"] / 600, 1),
        "players_min": round(n["players"] / 600, 1),
        "sided_min": round(n["sided"] / 600, 1),
        "skater_min": round(n["skater"] / 600, 1),
        "goalie_min": round(n["goalie"] / 600, 1),
        "side": share("sided", "players"),
        "sure_players": share("players+", "players"),
        "sure_ice": share("ice+", "ice"),
        "sure_sided": share("sided+", "sided"),
        "sure_skaters": share("skater+", "skater"),
        "sure_goalies": share("goalie+", "goalie"),
        "_numbers": numbers,
    }


def off_roster(numbers: list, roster) -> float | None:
    """Of sure time with a side, the share whose number is on neither roster."""
    if roster is None:
        return None
    on = {int(x) for some in (roster.values() if isinstance(roster, dict) else [roster]) for x in some}
    total = sum(k for _, _, k in numbers)
    return round(100 * sum(k for _, n, k in numbers if n not in on) / total, 2) if total else None


# ---- the inputs of a solve ------------------------------------------------


def reads_of(row) -> list[tuple[float, int, float]]:
    """A row's readings back: 0.3 seconds apart from its first moment, closer where the row is short."""
    path, number, _, count, sure, first, last = row
    step = min(3.0, (last - first) / max(1, count - 1))
    each = min(READ_SURE, max(0.5, sure / 100))
    return [(round(first + step * i) / 10, number, each) for i in range(count)]


def looks_of(places: list) -> list:
    """One look a moment: a box of 3 feet at every path's place, so near ones lie over each other."""
    spots: dict[int, list] = defaultdict(list)
    for n, minute in enumerate(places):
        for r in minute:
            for i, (x, y, how) in enumerate(zip(accumulate(r["x"]), accumulate(r["y"]), r["how"])):
                if how != "-":
                    spots[n * 600 + r["from"] + i].append([r["id"], x / 10, y / 10, 3.0, 3.0])
    end = max(spots, default=0)
    return [(m / 10, spots.get(m, [])) for m in range(end + 1)]


# ---- hidden looks ---------------------------------------------------------


def chosen(rows: list, periods: list) -> list:
    """The looks that may be hidden, as rows: (path, number, color, readings, sure, first, last)."""
    return [
        tuple(r)
        for r in rows
        if r[1] is not None and r[3] >= LEAST_READS and r[4] >= LEAST_SURE
        and any(r[5] <= b and a <= r[6] for a, b in periods)
    ]


def stays(inputs: dict) -> list:
    """Kept inputs: each stay in view of each path, and each number read well in it, as a row."""
    other = {r[0] for r in inputs["rows"] if r[1] == "other"}
    out = []
    for path, some in sorted(inputs["reads"].items()):
        for stay in M._looks_at(M._moments(some)) if path not in other else ():
            for number in sorted({r[1] for r in stay}):
                at = [r[0] for r in stay if r[1] == number and r[2] >= 0.5]
                sure = M.said_of(M._single(stay), number)
                if at:
                    out.append((path, number, None, len(at), math.floor(100 * sure), at[0], at[-1]))
    return out


def grouped(looks: list, shifts: list) -> list[list]:
    of: dict[int, list] = defaultdict(list)
    for s in shifts:
        for path, a, b in s["parts"]:
            of[path].append((a, b, s["id"]))
    together: dict = defaultdict(list)
    for r in sorted(looks, key=lambda r: (r[0], r[5])):
        id = next((i for a, b, i in of[r[0]] if a <= r[6] and r[5] <= b), ("path", r[0]))
        together[id].append(r)
    dice, out = random.Random(SEED), [[] for _ in range(SOLVES)]
    for some in together.values():
        start = dice.randrange(SOLVES)
        for k, r in enumerate(some):
            out[(start + k) % SOLVES].append(r)
    return out


def without(inputs: dict, hidden: list) -> dict:
    gone: dict = defaultdict(list)
    for r in hidden:
        gone[r[0]].append((r[5], r[6], r[1]))
    reads = {
        path: [
            x for x in some
            if not any(a <= math.floor(x[0] * 10 + 0.5) <= b and x[1] == n for a, b, n in gone.get(path, []))
        ]
        for path, some in inputs["reads"].items()
    }
    return {**inputs, "reads": reads}


def verdict(told, row) -> str:
    path, number, first, last = row[0], row[1], row[5], row[6]
    said = Counter()
    for m in range(first, last + 1):
        s = told.at(path, m / 10)
        if s.number is not None and s.sure is not None and s.sure >= K.HIM:
            said[s.number] += 1
    if not said:
        return "unsure"
    return "agree" if said.most_common(1)[0][0] == number else "differ"


def solve(inputs: dict) -> tuple[list, list]:
    shifts, rows = M.shifts(
        inputs["looks"], inputs["places"], inputs["rows"], inputs["reads"], *inputs["sheet"],
    )
    return shifts, [tuple(r) for r in rows]


def _one(job):
    inputs, hidden = job
    shifts, rows = solve(without(inputs, hidden))
    told = K.carry(None, shifts, [K.NumberRow(*r) for r in rows])
    return [verdict(told, r) for r in hidden]


def hidden_looks(inputs: dict, rows: list, shifts: list, periods: list, pool) -> dict:
    groups = grouped(chosen(rows, periods), shifts)
    found = Counter(v for some in pool.map(_one, [(inputs, g) for g in groups]) for v in some)
    n = sum(found.values())
    share = lambda a, b: round(100 * a / b, 2) if b else None
    return {
        "looks_hidden": n,
        "solves": SOLVES,
        "looks_agree": share(found["agree"], n),
        "looks_differ": share(found["differ"], n),
        "looks_unsure": share(found["unsure"], n),
        "agree_where_sure": share(found["agree"], found["agree"] + found["differ"]),
    }


# ---- one record -----------------------------------------------------------


def load(source: Path):
    """(inputs, stored shifts, stored rows, periods, kind of play, kind of inputs)."""
    head = json.loads((source / "head.json").read_bytes())
    places = part(source, head, "places")
    paths = part(source, head, "paths")[0]
    shifts = part(source, head, "shifts")[0]
    rows = [tuple(r) for r in json.loads((source / "numbers.json").read_bytes())]
    clock = part(source, head, "clock")
    periods = [(p["from"], p["to"] - 1) for p in clock[0]["periods"]] if clock else []
    play = "clock" if periods else "whole film"
    periods = periods or [(0, math.floor(head["seconds"] * 10) - 1)]
    sheet = head["rink"]["length"], head["rink"]["width"]
    reads: dict[int, list] = defaultdict(list)
    for r in rows:
        if r[0] and r[1] is not None:
            reads[r[0]] += reads_of(r)
    inputs = {"looks": looks_of(places), "places": places, "rows": paths, "reads": dict(reads), "sheet": sheet}
    return inputs, shifts, rows, periods, play, "rebuilt"


def judge(source: Path, code: str, roster=None, jobs: int = 4) -> dict:
    t = time.time()
    use(code)
    inputs, shifts, rows, periods, play, kind = load(source)
    with ProcessPoolExecutor(jobs, initializer=use, initargs=(code,)) as pool:
        again = None
        if rows:  # A record without any number has nothing to hide.
            again = solve(inputs)
        line = {"inputs": kind, "play": play, **shares(shifts, rows, periods)}
        line["off_roster"] = off_roster(line.pop("_numbers"), roster)
        line["resolve_sure_players"] = shares(*again, periods)["sure_players"] if again else None
        base = rows if kind == "rebuilt" else stays(inputs)
        line.update(hidden_looks(inputs, base, again[0] if again else shifts, periods, pool))
    line["judge_s"] = round(time.time() - t)
    return line
