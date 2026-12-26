"""Drawn film: skaters as shapes with numbers, so everything here can be tried without real film."""

from __future__ import annotations

import secrets
from dataclasses import dataclass
from typing import Any

import cv2
import numpy as np
from numpy.typing import NDArray

from . import tasks
from .store import Store
from .tasks import Record

Image = NDArray[np.uint8]
Size = tuple[int, int]
FULL: Size = (1920, 800)
PER_SECOND = 5
PRACTICE = 20

_INKS = {
    "white": (238, 238, 238), "black": (28, 26, 26), "gray": (128, 128, 128), "red": (44, 40, 205),
    "maroon": (38, 24, 104), "orange": (30, 122, 240), "yellow": (40, 214, 246), "green": (62, 132, 30),
    "teal": (150, 150, 20), "blue": (214, 104, 28), "navy": (88, 42, 20), "purple": (142, 42, 104),
}  # fmt: skip
_LIGHT = ("white", "yellow", "orange", "gray")
_HALF_LENGTH, _HALF_WIDTH, _BLUE, _TALL = 100.0, 42.5, 25.5, 10.0
_GOAL = _HALF_LENGTH - 11
_END_DOT = _HALF_LENGTH - 31
_FONT = cv2.FONT_HERSHEY_SIMPLEX


@dataclass(frozen=True, slots=True)
class Person:
    who: str
    color: str
    number: str
    path: NDArray[np.float64]  # Feet from center ice, one row a picture. Far is up.


class View:
    """Where feet land in the picture: a flat sheet seen from the stands."""

    def __init__(self, size: Size, shift: float = 0.0) -> None:
        width, height = size
        self.size = size
        feet = np.array([[-100, 42.5], [100, 42.5], [100, -42.5], [-100, -42.5]], np.float32)
        far, near = (0.21 + shift, 0.79 + shift), (0.02 + shift, 0.98 + shift)
        spots = np.array(
            [
                [far[0] * width, 0.24 * height],
                [far[1] * width, 0.24 * height],
                [near[1] * width, 0.94 * height],
                [near[0] * width, 0.94 * height],
            ],
            np.float32,
        )
        self._to = cv2.getPerspectiveTransform(feet, spots)

    def at(self, x: float, y: float) -> tuple[float, float]:
        u, v, w = self._to @ (x, y, 1.0)
        return float(u / w), float(v / w)

    def scale(self, x: float, y: float) -> float:
        return self.at(x + 1, y)[0] - self.at(x, y)[0]

    def body(self, x: float, y: float) -> tuple[float, float]:
        u, v = self.at(x, y)
        return u, v - 0.55 * _TALL * self.scale(x, y)


def _whole(point: tuple[float, float]) -> tuple[int, int]:
    return round(point[0]), round(point[1])


def _sheet(view: View) -> Image:
    width, height = view.size
    image: Image = np.full((height, width, 3), (52, 46, 42), np.uint8)
    corners = [view.at(x, y) for x, y in ((-100, 42.5), (100, 42.5), (100, -42.5), (-100, -42.5))]
    cv2.fillPoly(image, [np.array(corners, np.int32)], (236, 232, 226), cv2.LINE_AA)
    thick = max(2, height // 160)
    red, blue = (56, 48, 196), (186, 98, 30)
    for x, ink, wide in (
        (0, red, 2),
        (-_BLUE, blue, 2),
        (_BLUE, blue, 2),
        (-_GOAL, red, 1),
        (_GOAL, red, 1),
    ):
        cv2.line(
            image,
            _whole(view.at(x, 42.5)),
            _whole(view.at(x, -42.5)),
            ink,
            thick * wide,
            cv2.LINE_AA,
        )
    dots = [(0.0, 0.0)]
    dots += [(a * x, b * 22.0) for a in (-1, 1) for b in (-1, 1) for x in (_BLUE - 5.5, _END_DOT)]
    for x, y in dots:
        k = view.scale(x, y)
        cv2.ellipse(
            image,
            _whole(view.at(x, y)),
            (round(1.6 * k), round(0.9 * k)),
            0,
            0,
            360,
            red,
            -1,
            cv2.LINE_AA,
        )
    cv2.polylines(image, [np.array(corners, np.int32)], True, (90, 200, 230), thick, cv2.LINE_AA)
    return image


def _text(
    image: Image, text: str, center: tuple[float, float], tall: float, ink: tuple[int, int, int]
) -> None:
    size = tall / 22
    thick = max(1, round(tall / 7))
    (w, h), _ = cv2.getTextSize(text, _FONT, size, thick)
    cv2.putText(
        image,
        text,
        _whole((center[0] - w / 2, center[1] + h / 2)),
        _FONT,
        size,
        ink,
        thick,
        cv2.LINE_AA,
    )


def _person(image: Image, view: View, one: Person, i: int) -> None:
    x, y = one.path[i]
    u, v = view.at(x, y)
    k = view.scale(x, y) * _TALL / 10
    ink = _INKS[one.color]
    dark = (40, 36, 34)
    cv2.ellipse(
        image,
        _whole((u, v)),
        (round(2.4 * k), round(0.7 * k)),
        0,
        0,
        360,
        (206, 200, 194),
        -1,
        cv2.LINE_AA,
    )
    for side in (-1, 1):
        cv2.line(
            image,
            _whole((u, v - 4 * k)),
            _whole((u + side * 1.2 * k, v)),
            dark,
            max(2, round(k)),
            cv2.LINE_AA,
        )
    if one.who != "referee":
        cv2.line(
            image,
            _whole((u + 1.5 * k, v - 5 * k)),
            _whole((u + 4 * k, v)),
            (70, 120, 160),
            max(1, round(k / 3)),
            cv2.LINE_AA,
        )
    wide = 2.6 if one.who == "goalie" else 2.0
    cv2.rectangle(
        image,
        _whole((u - wide * k, v - 8 * k)),
        _whole((u + wide * k, v - 3.4 * k)),
        ink,
        -1,
        cv2.LINE_AA,
    )
    if one.who == "referee":
        for step in (-1.3, 0.0, 1.3):
            cv2.line(
                image,
                _whole((u + step * k, v - 8 * k)),
                _whole((u + step * k, v - 3.4 * k)),
                _INKS["black"],
                max(1, round(k / 2)),
            )
    else:
        _text(
            image,
            one.number,
            (u, v - 5.7 * k),
            2.6 * k,
            _INKS["black" if one.color in _LIGHT else "white"],
        )
    if one.who == "goalie":
        for side in (-1, 1):
            cv2.line(
                image,
                _whole((u + side * 1.5 * k, v - 3 * k)),
                _whole((u + side * 1.5 * k, v)),
                _INKS["white"],
                max(2, round(1.6 * k)),
            )
    cv2.circle(image, _whole((u, v - 9 * k)), max(2, round(1.2 * k)), dark, -1, cv2.LINE_AA)


def _numbers(rng: np.random.Generator, count: int) -> list[str]:
    return [str(n) for n in rng.choice(99, count, replace=False) + 1]


def _people(rng: np.random.Generator, pictures: int) -> list[Person]:
    at = np.arange(pictures) / PER_SECOND
    kits = [str(c) for c in rng.choice(["white", "yellow"], 1)] + [
        str(c) for c in rng.choice(["navy", "red", "green", "purple", "black"], 1)
    ]
    out = []
    for side, color in enumerate(kits):
        names = _numbers(rng, 6)
        for i in range(5):
            home = rng.uniform((-60, -30), (60, 30))
            path = np.stack(
                [
                    home[axis]
                    + sum(
                        rng.uniform(0.4, 1)
                        * reach
                        * np.sin(at * rng.uniform(0.25, 0.7) + rng.uniform(0, 6.3))
                        for _ in range(2)
                    )
                    for axis, reach in ((0, 16.0), (1, 6.0))
                ],
                axis=1,
            )
            out.append(Person("skater", color, names[i], np.clip(path, (-94, -39), (94, 39))))
        sway = np.stack([np.full(pictures, (side * 2 - 1) * 86.0), 3 * np.sin(at + side)], axis=1)
        out.append(Person("goalie", color, names[5], sway))
    for x in (-34.0, 34.0):
        path = np.stack(
            [x + 5 * np.sin(at / 3), np.full(pictures, 38.0 if x < 0 else -36.0)], axis=1
        )
        out.append(Person("referee", "white", "", path))
    return out


def _frame(view: View, sheet: Image, people: list[Person], i: int) -> Image:
    image = sheet.copy()
    for one in sorted(people, key=lambda p: -p.path[i][1]):
        _person(image, view, one, i)
    return image


def jpeg(image: Image) -> bytes:
    done, data = cv2.imencode(".jpg", image, [cv2.IMWRITE_JPEG_QUALITY, 88])
    if not done:
        raise RuntimeError("picture")
    return data.tobytes()


def _put(store: Store, film: str, image: Image) -> str:
    return store.add_picture(film, jpeg(image), (image.shape[1], image.shape[0]))


def _spot(view: View, one: Person, i: int) -> list[float]:
    return [round(v, 1) for v in view.body(*one.path[i])]


@dataclass(frozen=True, slots=True)
class Drawn:
    """Twenty seconds of drawn film, its pictures already kept."""

    film: str
    moment: str
    view: View
    people: list[Person]
    pictures: list[str]

    @property
    def reach(self) -> int:
        return round(self.view.size[1] * 0.055)

    def dots(self, second: int) -> tuple[Record, Record]:
        i = second * PER_SECOND
        dots = [{"at": _spot(self.view, one, i), "who": one.who} for one in self.people]
        return {"pictures": [self.pictures[i]], "reach": self.reach}, {"dots": dots}

    def follow(self, who: int) -> tuple[Record, Record]:
        one = self.people[who]
        points = [_spot(self.view, one, s * PER_SECOND) for s in range(tasks.SECONDS + 1)]
        ask = {
            "pictures": self.pictures,
            "every": PER_SECOND,
            "start": points[0],
            "reach": self.reach,
        }
        return ask, {"points": points[1:]}

    def same(self, first: int, then: int, second: int) -> tuple[Record, Record]:
        """Two looks of two seconds with a short gap: the ring on one skater, then on one again."""
        a = range(second * PER_SECOND, (second + 2) * PER_SECOND)
        b = range(a.stop + 3, a.stop + 3 + len(a))
        rings = [_spot(self.view, self.people[first], i) for i in a]
        rings += [_spot(self.view, self.people[then], i) for i in b]
        ask = {
            "pictures": [self.pictures[i] for i in (*a, *b)],
            "every": PER_SECOND,
            "split": len(a),
            "rings": rings,
        }
        return ask, {"same": "same" if first == then else "different"}


def moment(store: Store, film: str, rng: np.random.Generator, size: Size = FULL) -> Drawn:
    view = View(size)
    people = _people(rng, tasks.SECONDS * PER_SECOND + 1)
    sheet = _sheet(view)
    pictures = [
        _put(store, film, _frame(view, sheet, people, i))
        for i in range(tasks.SECONDS * PER_SECOND + 1)
    ]
    return Drawn(film, secrets.token_hex(16), view, people, pictures)


def number(
    store: Store, film: str, rng: np.random.Generator, readable: bool
) -> tuple[Record, Record]:
    """Five looks at one sweater. Unreadable ones are blurred or show the front."""
    color = str(rng.choice(list(_INKS)))
    low = 10 if rng.random() < 0.3 else 100
    text = str(rng.integers(0, low))
    if low == 100 and rng.random() < 0.1:
        text = f"0{rng.integers(0, 10)}"
    clear = int(rng.integers(0, 5))
    pictures = []
    for look in range(5):
        image: Image = np.full((360, 300, 3), (232, 228, 222), np.uint8)
        shape = np.array(
            [
                [70, 70],
                [120, 52],
                [180, 52],
                [230, 70],
                [262, 170],
                [226, 184],
                [222, 320],
                [78, 320],
                [74, 184],
                [38, 170],
            ]
        )
        cv2.fillPoly(image, [shape], _INKS[color], cv2.LINE_AA)
        cv2.polylines(image, [shape], True, (120, 116, 112), 2, cv2.LINE_AA)
        cv2.circle(image, (150, 28), 30, (40, 36, 34), -1, cv2.LINE_AA)
        if readable or rng.random() < 0.5:
            _text(image, text, (150, 185), 92, _INKS["black" if color in _LIGHT else "white"])
        soft = (
            float(rng.uniform(1, 4)) if readable and look == clear else float(rng.uniform(26, 34))
        )
        turn = cv2.getRotationMatrix2D((150, 180), float(rng.uniform(-14, 14)), 1)
        image = cv2.warpAffine(image, turn, (300, 360), borderValue=(232, 228, 222)).astype(
            np.uint8
        )
        pictures.append(_put(store, film, cv2.GaussianBlur(image, (0, 0), soft).astype(np.uint8)))
    return {"pictures": pictures}, {"number": text if readable else None, "color": color}


def clip(
    store: Store, film: str, rng: np.random.Generator, clear: bool, size: Size = (1280, 534)
) -> tuple[Record, Record]:
    """A pass. Either the end is on the picture, or something stands in front of it."""
    view, frames = View(size), 5 * PER_SECOND
    people = _people(rng, frames)
    giver, taker = people[0], people[1]
    sheet = _sheet(view)
    pictures = []
    for i in range(frames):
        image = _frame(view, sheet, people, i)
        part = float(np.clip((i - 8) / 8, 0, 1))
        x, y = (1 - part) * giver.path[i] + part * taker.path[i]
        cv2.circle(
            image, _whole(view.at(x + 4, y)), max(4, size[1] // 90), (10, 10, 10), -1, cv2.LINE_AA
        )
        if not clear and i > 9:
            cv2.rectangle(image, (0, size[1] // 6), size, (70, 66, 62), -1)
        pictures.append(_put(store, film, image))
    ask = {"pictures": pictures, "every": PER_SECOND, "question": "Who has the puck at the end?"}
    return ask, {"can": "yes" if clear else "no"}


def rink(store: Store, film: str, size: Size = FULL) -> tuple[Record, Record]:
    """One empty sheet, moved to the side so that some marks are off the picture."""
    view = View(size, 0.12)
    spots = {
        "center-dot": (0.0, 0.0),
        "center-line-far-end": (0.0, 42.5),
        "center-line-far": (0.0, 22.0),
        "center-line-near": (0.0, -22.0),
    }
    for side, a in (("left", -1), ("right", 1)):
        spots[f"{side}-blue-line-far-end"] = (a * _BLUE, 42.5)
        spots[f"{side}-blue-line-near"] = (a * _BLUE, -22.0)
        for part, y in (("far", 22.0), ("near", -22.0)):
            spots[f"{side}-neutral-dot-{part}"] = (a * (_BLUE - 5.5), y)
            spots[f"{side}-end-dot-{part}"] = (a * _END_DOT, y)
            spots[f"{side}-goal-line-{part}"] = (a * _GOAL, y)
    marks: dict[str, Any] = {}
    for name in tasks.MARK_NAMES:
        u, v = view.at(*spots[name])
        marks[name] = [round(u, 1), round(v, 1)] if 0 <= u < size[0] and 0 <= v < size[1] else None
    return {"pictures": [_put(store, film, _sheet(view))], "reach": round(size[1] * 0.05)}, {
        "marks": marks
    }


def practice(store: Store, size: Size = FULL) -> None:
    """Twenty drawn items a task with known answers. The rink is one item of twenty marks."""
    rng = np.random.default_rng(20)
    film = store.add_film("practice")

    def add(task: str, at: str, place: int, made: tuple[Record, Record]) -> None:
        store.add_item(film, at, task, made[0], practice=(place, made[1]))

    drawn = [moment(store, film, rng, size) for _ in range(PRACTICE // 4)]
    for i in range(PRACTICE):
        one, part = drawn[i // 4], i % 4
        add(tasks.DOTS, one.moment, i, one.dots(part * 5 + 2))
        add(tasks.FOLLOW, one.moment, i, one.follow((0, 6, 3, 8)[part]))
        first = (1, 7, 2, 9)[part]
        add(
            tasks.SAME,
            one.moment,
            i,
            one.same(
                first, first if rng.random() < 0.5 else first + (1 if first < 4 else -1), part * 4
            ),
        )
        alone = secrets.token_hex(16)
        add(tasks.NUMBER, alone, i, number(store, film, rng, rng.random() < 0.65))
        add(
            tasks.ANSWERABLE,
            alone,
            i,
            clip(store, film, rng, rng.random() < 0.5, (size[0] * 2 // 3, size[1] * 2 // 3)),
        )
    add(tasks.MARKS, secrets.token_hex(16), 0, rink(store, film, size))


GAMES = (
    ("drawn-1", "class-archive"),
    ("drawn-2", "division-10"),
    ("drawn-3", "unseen-teams"),
    ("drawn-4", "unseen-rink"),
)


def sample(store: Store, size: Size = FULL, moments: int = 2) -> dict[str, Record]:
    """Four drawn games as if they were real ones. Returns what is true, which the folder does not hold."""
    rng = np.random.default_rng(4)
    truth: dict[str, Record] = {}
    for game, line in GAMES:
        film = store.add_film(game)
        for _ in range(moments):
            one = moment(store, film, rng, size)
            asked = [
                (tasks.DOTS, one.dots(10)),
                (tasks.FOLLOW, one.follow(2)),
                (tasks.FOLLOW, one.follow(7)),
            ]
            asked += [(tasks.SAME, one.same(1, int(rng.integers(1, 3)), 5))]
            asked += [
                (tasks.NUMBER, number(store, film, rng, rng.random() < 0.6)) for _ in range(4)
            ]
            asked += [(tasks.ANSWERABLE, clip(store, film, rng, rng.random() < 0.5))]
            for task, (ask, known) in asked:
                truth[store.add_item(film, one.moment, task, ask, lines=[line])] = known
        ask, known = rink(store, film, size)
        truth[store.add_item(film, secrets.token_hex(16), tasks.MARKS, ask)] = known
    return truth
