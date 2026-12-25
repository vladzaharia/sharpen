"""Old against new on the same frozen answers. A tie keeps the old one.

The part a version plays fixes its main score and limits when the version is added, before any test.
"""

from __future__ import annotations

import math
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from functools import cache
from typing import Any

import numpy as np
from numpy.typing import NDArray

from label import tasks
from label.store import USES, Store
from label.tasks import Record, Refused

# What each part must answer. The first task is its main score.
PARTS = {
    "numbers": (tasks.NUMBER,),
    "joiner": (tasks.FOLLOW, tasks.SAME),
    "finder": (tasks.FOLLOW, tasks.DOTS),
}
SWAPS = 10_000
CHANCE = 0.05
WRONG_MORE = 3 / 120
COVERAGE_DROP = 2.0
LINE_SMALL, LINE_LARGE = 40, 150
LINE_BLOCKS_SMALL, LINE_BLOCKS_LARGE, LINE_ASKS, DOTS_BLOCK = 15.0, 5.0, 5.0, 2.0
# A 10-point gain wins 78% of the time at 120. Fewer say nothing either way.
SMALLEST = 120
WINDOW = 5
ONLY_REPORTED = "class-archive"
OWN = "division-10"
UNSEEN = ("unseen-teams", "unseen-rink")
KEEP, OWNER, READY, SCORES = (
    "keep the old one",
    "the owner decides",
    "ready for rehearsal",
    "scores only",
)
_CLOSE = 1e-9
_MOST_BOXES = 200

Box = list[float]
Counts = NDArray[np.int64]


@dataclass
class Tally:
    """One row an item, `right`, `wrong` and `covered` with a column for old and one for new."""

    game: Counts
    of: Counts  # How many answers can be right: people for dots, windows for follows.
    right: Counts
    wrong: Counts
    covered: Counts
    lines: dict[str, NDArray[np.bool_]]
    by_item: bool = False  # A line's size counts items, not answers.
    notes: Record = field(default_factory=dict)

    def percent(self, counts: Counts, rows: NDArray[np.bool_] | None = None) -> tuple[float, float]:
        kept = slice(None) if rows is None else rows
        most = int(self.of[kept].sum())
        old, new = counts[kept].sum(0) * 100 / most if most else (0.0, 0.0)
        return float(old), float(new)

    def size(self, rows: NDArray[np.bool_]) -> int:
        return int((self.of[rows] > 0).sum() if self.by_item else self.of[rows].sum())


# The test


@cache
def _signs(games: int) -> NDArray[np.float32]:
    rng = np.random.default_rng(20_000 + games)
    return rng.choice(np.array([-1, 1], np.float32), (SWAPS, games))


def chance(tally: Tally) -> float:
    """How often swapping old and new by whole games does at least as well as the new one did."""
    better = tally.right[:, 1] - tally.right[:, 0]
    _, place = np.unique(tally.game, return_inverse=True)
    each = np.bincount(place, weights=better).astype(np.float32)
    return float((_signs(len(each)) @ each >= each.sum() - 1e-3).mean())


def _wins(tally: Tally) -> bool:
    gain = int((tally.right[:, 1] - tally.right[:, 0]).sum())
    return gain > 0 and chance(tally) < CHANCE


def _line(name: str, tally: Tally, dots: bool) -> Record:
    rows = tally.lines[name]
    size = tally.size(rows)
    old, new = tally.percent(tally.right, rows)
    drop = old - new
    says = "reported"
    if name != ONLY_REPORTED and size >= LINE_SMALL:
        large = size >= LINE_LARGE
        blocks = DOTS_BLOCK if dots else LINE_BLOCKS_LARGE if large else LINE_BLOCKS_SMALL
        asks = not dots and not large and drop >= LINE_ASKS - _CLOSE
        says = "blocks" if drop > blocks + _CLOSE else "owner" if asks else "holds"
    return {"line": name, "size": size, "old": round(old, 1), "new": round(new, 1), "says": says}


def decide(part: str, role: str, tallies: dict[str, Tally]) -> Record:
    """The scores, and for a final set the decision with every reason for it."""
    main, *others = PARTS[part]
    if main not in tallies or not tallies[main].of.sum():
        raise Refused("nothing to score in this set")
    scores = {}
    for task, tally in tallies.items():
        old, new = tally.percent(tally.right)
        cover_old, cover_new = tally.percent(tally.covered)
        lines = [_line(name, tally, task == tasks.DOTS) for name in sorted(tally.lines)]
        scores[task] = {
            "of": int(tally.of.sum()),
            "old": round(old, 1),
            "new": round(new, 1),
            "chance": round(chance(tally), 4),
            "wrong": [int(n) for n in tally.wrong.sum(0)],
            "coverage": [round(cover_old, 1), round(cover_new, 1)],
            "lines": lines,
            **tally.notes,
        }
    result: Record = {"part": part, "scores": scores}
    if role != "final":
        return {**result, "decision": SCORES, "reasons": [], "where": None}

    tally = tallies[main]
    against, ask, good = [], [], []
    dots = tallies.get(tasks.DOTS)
    if _wins(tally):
        good.append(f"{main} is better by more than chance")
    elif (
        part == "finder"
        and dots is not None
        and _tied(tally)
        and _wins(dots)
        and _no_more_wrong(dots)
    ):
        good.append("a tie on follow, and clearly more people found with no more false ones")
    else:
        against.append(f"{main} is not better by more than chance")
    # A finder that follows better may still see people who are not there, so dots limit it too.
    for task in (main, *(t for t in others if t == tasks.DOTS)):
        if task not in tallies:
            against.append(f"no {task} to check it on")
            continue
        tally = tallies[task]
        count, least = int((tally.of > 0).sum()), SMALLEST if task == main else LINE_SMALL
        if count < least:
            against.append(f"{task}: {count} to go on, {least} needed")
        old_wrong, new_wrong = tally.wrong.sum(0)
        if new_wrong - old_wrong > WRONG_MORE * tally.of.sum() + _CLOSE:
            against.append(f"{task}: wrong answers went from {old_wrong} to {new_wrong}")
        cover_old, cover_new = tally.percent(tally.covered)
        if cover_old - cover_new > COVERAGE_DROP + _CLOSE:
            against.append(f"{task}: coverage fell from {cover_old:.1f} to {cover_new:.1f}")
        own = tally.size(tally.lines[OWN]) if OWN in tally.lines else 0
        if own < LINE_SMALL:
            against.append(f"{task}, {OWN}: {own} to go on, {LINE_SMALL} needed")
        for line in scores[task]["lines"]:
            text = f"{task}, {line['line']}: {line['old']} to {line['new']} on {line['size']}"
            if line["says"] == "blocks":
                against.append(text)
            elif line["says"] == "owner":
                ask.append(text)
    sizes = {line["line"]: line["size"] for line in scores[main]["lines"]}
    everywhere = all(sizes.get(name, 0) >= LINE_SMALL for name in UNSEEN)
    decision = KEEP if against else OWNER if ask else READY
    return {
        **result,
        "decision": decision,
        "reasons": against + ask + good,
        "where": None if against else "every team" if everywhere else "our own teams only",
    }


def _tied(tally: Tally) -> bool:
    """Not clearly worse either."""
    turned = Tally(tally.game, tally.of, tally.right[:, ::-1], tally.wrong, tally.covered, {})
    return not _wins(turned)


def _no_more_wrong(tally: Tally) -> bool:
    old, new = tally.wrong.sum(0)
    return bool(new <= old)


# Scoring one answer. Each gives right, wrong, covered and how many could be right.


def _list(value: object, most: int) -> list[Any]:
    if not isinstance(value, list) or len(value) > most:
        raise Refused("list")
    return value


def _box(value: object) -> Box:
    box = [tasks.number(v, -10_000, 100_000) for v in _list(value, 4)]
    if len(box) != 4 or box[2] <= 0 or box[3] <= 0:
        raise Refused("box")
    return box


def _holds(box: Box, at: Sequence[float]) -> bool:
    return 0 <= at[0] - box[0] <= box[2] and 0 <= at[1] - box[1] <= box[3]


def _number(item: Record, said: object) -> tuple[int, int, int, int]:
    got = tasks.exact(said, {"number", "color"})["number"]
    tasks.check(tasks.NUMBER, said, (1, 1))
    true = item["truth"]["number"]
    if true is None:
        return 0, int(got is not None), 0, 0
    return int(got == true), int(got not in (None, true)), int(got is not None), 1


def _dots(item: Record, said: object) -> tuple[int, int, int, int]:
    boxes = [_box(b) for b in _list(tasks.exact(said, {"boxes"})["boxes"], _MOST_BOXES)]
    dots = item["truth"]["dots"]
    if dots is None:
        return 0, 0, 0, 0
    people = [d["at"] for d in dots if d["who"] != "referee"]
    referees = [d["at"] for d in dots if d["who"] == "referee"]
    held = tasks.pairs(len(people), len(boxes), lambda i, j: _holds(boxes[j], people[i]))
    # A box on a referee is neither right nor wrong.
    extra = [box for j, box in enumerate(boxes) if j not in held]
    spared = tasks.pairs(len(referees), len(extra), lambda i, j: _holds(extra[j], referees[i]))
    return len(held), len(extra) - len(spared), len(held), len(people)


def _tracks(said: object) -> list[list[Box | None]]:
    tracks = _list(tasks.exact(said, {"tracks"})["tracks"], _MOST_BOXES)
    out = [[None if b is None else _box(b) for b in _list(t, tasks.SECONDS + 1)] for t in tracks]
    if any(len(track) != tasks.SECONDS + 1 for track in out):
        raise Refused("track")
    return out


def _holder(tracks: list[list[Box | None]], second: int, at: Sequence[float]) -> int | None:
    """The track on this person: of several boxes over the click, the one with the nearest middle."""
    over = [
        (math.dist(at, (box[0] + box[2] / 2, box[1] + box[3] / 2)), i)
        for i, track in enumerate(tracks)
        if (box := track[second]) is not None and _holds(box, at)
    ]
    return min(over)[1] if over else None


def _clicks(item: Record) -> list[list[float] | None]:
    return [item["ask"]["start"], *item["truth"]["points"]]


def _held(item: Record, tracks: list[list[Box | None]], length: int) -> tuple[int, int, int, int]:
    clicks = _clicks(item)
    right = wrong = covered = of = 0
    for start in range(0, tasks.SECONDS, length):
        first, last = clicks[start], clicks[start + length]
        if first is None or last is None:
            continue
        of += 1
        track = _holder(tracks, start, first)
        if track is None:
            continue
        covered += 1
        if _holder(tracks, start + length, last) == track:
            right += 1
        elif tracks[track][start + length] is not None:
            wrong += 1
    return right, wrong, covered, of


def _switches(item: Record, tracks: list[list[Box | None]]) -> int:
    on = [_holder(tracks, s, at) for s, at in enumerate(_clicks(item)) if at is not None]
    seen = [track for track in on if track is not None]
    return sum(a != b for a, b in zip(seen, seen[1:], strict=False))


def _follow(item: Record, said: object) -> tuple[int, int, int, int]:
    return _held(item, _tracks(said), WINDOW)


def _same(item: Record, said: object) -> tuple[int, int, int, int]:
    got = tasks.check(tasks.SAME, said, (1, 1))["same"]
    true = item["truth"]["same"]
    if true == "unsure":
        return 0, 0, 0, 0
    sure = got != "unsure"
    return int(got == true), int(sure and got != true), int(sure), 1


_SCORES: dict[str, Callable[[Record, object], tuple[int, int, int, int]]] = {
    tasks.NUMBER: _number,
    tasks.DOTS: _dots,
    tasks.FOLLOW: _follow,
    tasks.SAME: _same,
}


def _notes(task: str, items: list[Record], both: list[dict[str, Any]]) -> Record:
    """Reported beside the score. Nothing is decided by these."""
    if task == tasks.NUMBER:
        colored = [i for i in items if i["truth"]["color"] is not None]
        return {
            "color": [
                sum(v[i["id"]]["color"] == i["truth"]["color"] for i in colored) for v in both
            ],
            "colored": len(colored),
        }
    if task == tasks.FOLLOW:
        tracks = [{i["id"]: _tracks(v[i["id"]]) for i in items} for v in both]
        whole = [[_held(i, t[i["id"]], tasks.SECONDS) for i in items] for t in tracks]
        minutes = sum(at is not None for i in items for at in i["truth"]["points"]) / 60
        turns = [sum(_switches(i, t[i["id"]]) for i in items) for t in tracks]
        return {
            "whole": [sum(row[0] for row in rows) for rows in whole],
            "whole_of": sum(row[3] for row in whole[0]),
            "switches_a_minute": [round(n / minutes, 2) if minutes else 0.0 for n in turns],
        }
    return {}


def tally(task: str, items: list[Record], old: dict[str, Any], new: dict[str, Any]) -> Tally:
    rows = np.array([[_SCORES[task](i, v[i["id"]]) for v in (old, new)] for i in items], np.int64)
    lines = {
        name: np.array([name in i["lines"] for i in items])
        for name in {name for i in items for name in i["lines"]}
    }
    if task == tasks.NUMBER:
        lines["single-digits"] = np.array([len(i["truth"]["number"] or "") == 1 for i in items])
    return Tally(
        game=np.array([i["game"] for i in items]),
        of=rows[:, 0, 3],
        right=rows[:, :, 0],
        wrong=rows[:, :, 1],
        covered=rows[:, :, 2],
        lines=lines,
        by_item=task == tasks.FOLLOW,
        notes=_notes(task, items, [old, new]),
    )


def compare(store: Store, set_id: str, old: str, new: str) -> Record:
    """Runs and keeps one comparison. A final set is worn out for a part after ten."""
    manifest = store.read_set(set_id)
    role = manifest["role"]
    if role == "training":
        raise Refused("a training set decides nothing")
    (part, old_said), (new_part, new_said) = store.version(old), store.version(new)
    if part != new_part or part not in PARTS:
        raise Refused("the versions do different jobs")
    if role == "final" and store.uses(set_id, part) >= USES:
        raise Refused("the games of this set are used up for this part")
    games = store.games({i["film"] for i in manifest["items"]})
    tallies = {}
    for task in PARTS[part]:
        items = [{**i, "game": games[i["film"]]} for i in manifest["items"] if i["task"] == task]
        for name, said in ((old, old_said), (new, new_said)):
            missing = sum(i["id"] not in said for i in items)
            if missing:
                raise Refused(f"{name} has not answered {missing} of {task}")
        if items:
            tallies[task] = tally(task, items, old_said, new_said)
    trained = {name: store.trained(name) for name in (old, new)}
    result = {
        "role": role,
        "old": old,
        "new": new,
        "trained": trained,
        **decide(part, role, tallies),
    }
    store.add_comparison(set_id, part, old, new, result)
    return result
