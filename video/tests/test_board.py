"""Drawn scoreboards. A board that cannot be trusted says nothing, and never a wrong score."""

from __future__ import annotations

import errno
import io
import json
import os
import subprocess
import tempfile
import unittest
from collections.abc import Callable, Sequence
from itertools import product
from pathlib import Path
from typing import Any, NamedTuple
from unittest import mock

import cv2 as cv
import numpy as np
from numpy.typing import NDArray

from vision import board as boards
from vision.board import Board, Boards, Part, Reading, Refused, find, opened, read
from vision.media import Source, decode, probe
from vision.record.form import check_part

Film = NDArray[np.uint8]

WIDE, HIGH, ROOM = 240, 120, 24
CORNERS = np.float32([[0, 0], [WIDE, 0], [WIDE, HIGH], [0, HIGH]]) + ROOM
SEGMENTS = {
    "a": ((3, 3), (16, 3)), "b": ((17, 5), (17, 14)), "c": ((17, 18), (17, 27)),
    "d": ((3, 29), (16, 29)), "e": ((2, 18), (2, 27)), "f": ((2, 5), (2, 14)),
    "g": ((3, 16), (16, 16)),
}  # fmt: skip
DIGITS = ("abcdef", "bc", "abged", "abgcd", "fgbc", "afgcd", "afgedc", "abc", "abcdefg", "abcdfg")


def _row(xs: tuple[int, ...], y: int) -> list[list[int]]:
    return [[x, y, x + 20, y + 32] for x in xs]


BOXES = {
    "clock": _row((66, 92, 126, 152), 8),
    "home": _row((8, 34), 60),
    "guest": _row((186, 212), 60),
    "period": _row((110,), 72),
}
TYPE_BOXES = {
    "clock": [[4, 4, 236, 48, 22, 40]],
    "home": [[4, 58, 60, 110, 22, 40]],
    "guest": [[180, 58, 236, 110, 22, 40]],
    "period": [[100, 62, 140, 112, 22, 40]],
}
EMPTY = cv.GaussianBlur(
    np.random.default_rng(1).integers(0, 90, (HIGH, WIDE, 3), np.uint8), (0, 0), 3
)


class Face(NamedTuple):
    clock: float
    home: int = 0
    guest: int = 0
    period: int = 1
    lit: bool = True
    tens: bool = True  # Of the minutes.


def _segments(face: Face) -> Film:
    picture = EMPTY.copy()
    if not face.lit:
        return picture
    left = int(face.clock)
    text = {
        "clock": f"{left // 60:2}{left % 60:02}" if left >= 60 else f"{left:2}5 ",
        "home": f"{face.home:2}",
        "guest": f"{face.guest:2}",
        "period": str(face.period),
    }
    if not face.tens:
        text["clock"] = " " + text["clock"][1:]
    for field, digits in text.items():
        for (x, y, *_), digit in zip(BOXES[field], digits, strict=True):
            for one in DIGITS[int(digit)] if digit != " " else "":
                a, b = (np.add((x, y), p).tolist() for p in SEGMENTS[one])
                cv.line(picture, a, b, (255, 255, 255), 3)
    return picture


def _type(face: Face) -> Film:
    picture = np.full((HIGH, WIDE, 3), 40, np.uint8)
    if not face.lit:
        return picture
    left = int(face.clock)
    clock = f"{left // 60}:{left % 60:02}" if left >= 60 else f"0:{left:02}.5"
    for text, x, y in (
        (clock, 60, 40), (str(face.home), 20, 100),
        (str(face.guest), 196, 100), (str(face.period), 110, 104),
    ):  # fmt: skip
        at = x
        for n, one in enumerate(text):
            if n == 0 and text is clock and left >= 600 and not face.tens:
                at += 28
            elif one in ":.":
                for dy in (-20, -4) if one == ":" else (-3,):
                    cv.rectangle(picture, (at + 4, y + dy), (at + 7, y + dy + 3), (255,) * 3, -1)
                at += 14
            else:
                cv.putText(picture, one, (at, y), cv.FONT_HERSHEY_SIMPLEX, 1.3, (255,) * 3, 3)
                at += 28
    return picture


def _shape(picture: Film) -> NDArray[Any]:
    """The last digit of home, as a rink's file has it."""
    x0, y0, x1, y1 = BOXES["home"][1]
    flat = picture.mean(2) - EMPTY.mean(2).astype(np.float32)
    cell = flat.clip(0)[y0 - 4 : y1 + 4, x0 - 3 : x1 + 3]
    cell = cv.resize(cell / np.percentile(cell, 96), (16, 24), interpolation=cv.INTER_AREA)
    return cell.clip(0, 1)


def _parts(kind: str, film: Sequence[int] = (640, 320)) -> tuple[dict[str, Any], dict[str, Any]]:
    """A rink's file as it is made: its shapes are the board's own digits."""
    about: dict[str, Any] = {
        "v": 1, "rink": "drawn", "kind": kind, "film": list(film), "look": [480, 288, 80, 16],
        "corners": (CORNERS + (120, 60)).tolist(), "size": [WIDE, HIGH],
        "boxes": BOXES if kind == "segment" else TYPE_BOXES, "names": "0123456789",
    }  # fmt: skip
    arrays: dict[str, Any] = {"still": _around(Face(840, 1, 1))}
    shapes = []
    if kind == "segment":
        about |= {"up": 0, "light": "mean", "lit": 60, "zero_dark": False}
        arrays["empty"] = EMPTY.mean(2).astype(np.float32)
        shapes = [_shape(_segments(Face(600, home=n))) for n in range(10)]
    else:
        for n in range(10):
            found = boards._shapes(_type(Face(600, home=n)), TYPE_BOXES["home"][0], color=True)
            shapes.append(found[0][1])
    arrays["shapes"] = np.array(shapes, np.float32)
    return about, arrays


def _stored(kind: str, film: Sequence[int] = (640, 320)) -> bytes:
    return _file(*_parts(kind, film))


def _file(about: dict[str, Any], arrays: dict[str, Any]) -> bytes:
    out = io.BytesIO()
    head = np.frombuffer(json.dumps(about).encode(), np.uint8)
    np.savez_compressed(out, about=head, **arrays)
    return out.getvalue()


def _around(face: Face) -> Film:
    """The wall the board hangs on, with the board in its place."""
    random = np.random.default_rng(4)
    wall = np.full((288, 480), 90, np.uint8)
    for x, y, w, h, light in zip(
        random.integers(0, 460, 160), random.integers(0, 270, 160),
        random.integers(6, 40, 160), random.integers(6, 30, 160),
        random.integers(20, 235, 160), strict=True,
    ):  # fmt: skip
        cv.rectangle(wall, (int(x), int(y)), (int(x + w), int(y + h)), int(light), -1)
    y, x = 60 + ROOM, 120 + ROOM
    wall[y : y + HIGH, x : x + WIDE] = _segments(face).mean(2)
    return wall


TIMES = np.arange(0, 760, 2.0)
HEAD: Any = {"parts": {"places": {"files": 13}}}  # As many minutes as TIMES has.


def _game(t: float) -> Face:
    """A minute at 18:00. A goal for home with the clock stopped, one for guest with it
    running, and two for home while the board is dark."""
    ran = max(0, t - 60) - min(14, max(0, t - 200))
    home = 0 if t < 206 else 1 if t < 516 else 3
    return Face(1080 - ran, home, int(t >= 400), lit=not 500 <= t < 540)


def _pictures(board: Board, face: Callable[[float], Face], times: Any = TIMES) -> Film:
    draw = _segments if board.kind == "segment" else _type
    room = ((ROOM, ROOM), (ROOM, ROOM), (0, 0))
    return np.stack([np.pad(draw(face(t)), room, constant_values=45) for t in times])


def _read(board: Board, film: Film, times: Any = TIMES) -> Reading:
    return read(board, [Part(times, film, CORNERS)])


def _scores(reading: Reading) -> list[tuple[str, int, int]]:
    return [(c.side, c.frm, c.to) for c in reading.changes]


GOALS = [("home", 0, 1), ("guest", 0, 1), ("home", 1, 3)]


class ReadingTests(unittest.TestCase):
    boards: dict[str, Board]
    films: dict[str, Film]

    @classmethod
    def setUpClass(cls) -> None:
        cls.boards = {kind: opened(_stored(kind)) for kind in ("segment", "type")}
        cls.films = {kind: _pictures(board, _game) for kind, board in cls.boards.items()}

    def _true(self, reading: Reading, face: Callable[[float], Face], times: Any = TIMES) -> None:
        """Whatever is given is what the board showed, and every gap has its reason."""
        for i, t in enumerate(times):
            shown = face(t)
            for f in boards.FIELDS:
                value, why = reading.values[f][i], reading.why[f][i]
                self.assertEqual(value is None, why != "", (f, t, why))
                if value is not None:
                    off = abs(value - int(getattr(shown, f)))
                    self.assertLessEqual(off, 1 if f == "clock" else 0, (f, t))
        for one in reading.changes:
            self.assertEqual(getattr(face(one.after), one.side), one.frm)
            self.assertEqual(getattr(face(one.by), one.side), one.to)

    def test_a_game_is_read_on_both_kinds_of_board(self) -> None:
        for kind, board in self.boards.items():
            with self.subTest(kind):
                reading = _read(board, self.films[kind])
                self._true(reading, _game)
                self.assertEqual(reading.whole, "")
                self.assertAlmostEqual(reading.periods[0], 60, delta=2)
                self.assertEqual(len(reading.periods), 1)
                self.assertEqual(sorted(_scores(reading)), sorted(GOALS))
                stopped, ran, dark = reading.changes
                self.assertEqual((stopped.after, stopped.by, stopped.ran), (204, 206, False))
                self.assertEqual(stopped.clock, (940, 940))
                self.assertEqual((ran.after, ran.by, ran.ran), (398, 400, True))
                # Two goals in one dark window stay one change by two.
                self.assertEqual((dark.after, dark.by), (498, 540))
                self.assertEqual(reading.why["home"][TIMES.tolist().index(520)], "dark")
                self.assertEqual(reading.why["home"][5], "before")

    def test_fourteen_bad_boards_give_nothing_wrong(self) -> None:
        film = self.films["segment"]
        random = np.random.default_rng(3)
        off = _pictures(self.boards["segment"], lambda _: Face(0, lit=False), [0])[0]
        end = film[-1]

        def noise(picture: Film, count: int = len(TIMES)) -> Film:
            noisy = picture[None] + random.normal(0, 3, (count, *picture.shape))
            return noisy.clip(0, 255).astype(np.uint8)

        def onward(picture: Film, t: int) -> Film:
            at = t // 2
            return np.concatenate([film[:at], noise(picture, len(film) - at)])

        def paint(x0: int, x1: int, since: int = 0, until: int = 10_000) -> Film:
            out = film.copy()
            out[since // 2 : until // 2, 16:-16, x0:x1] = 95, 100, 110
            return out

        def walked() -> Film:
            out = film.copy()
            for i, t in enumerate(TIMES):
                if t % 300 < 60:
                    x = int(ROOM + WIDE * (t % 300) / 60)
                    out[i, 16:-16, max(0, x - WIDE // 5) : x + WIDE // 5] = 60, 50, 45
            return out

        def moved(dx: int, dy: int) -> Film:
            return np.roll(film, (dy, dx), (1, 2))

        middle, right = ROOM + WIDE // 2, ROOM + WIDE + 8
        # For each: the reason for the whole film, or none, and the changes seen at most.
        cases: dict[str, tuple[Film, str, list[Any]]] = {
            "off": (noise(off), "dark", []),
            "off from 300 s": (onward(off, 300), "", GOALS[:1]),
            "never run": (noise(end), "", []),
            "stands from 300 s": (onward(film[149], 300), "", GOALS[:1]),
            "left from a game before": (np.concatenate([noise(end, 20), film[20:]]), "", GOALS),
            "left half covered": (paint(16, middle), "not_followed", []),
            "right half covered": (paint(middle, right), "not_followed", []),
            "covered whole": (paint(16, right), "dark", []),
            "covered whole a while": (paint(16, right, 230, 330), "", GOALS),
            "somebody walks past": (walked(), "", GOALS),
            "moved a little": (moved(2, 1), "", GOALS),
            "moved more": (moved(6, -5), "not_followed", []),
            "moved much": (moved(12, 8), "not_followed", []),
            "moved out of place": (moved(22, -16), "not_followed", []),
        }
        self.assertEqual(len(cases), 14)
        for name, (bad, whole, changes) in cases.items():
            with self.subTest(name):
                reading = _read(self.boards["segment"], bad)
                self.assertEqual(reading.whole, whole)
                self.assertEqual(sorted(_scores(reading)), sorted(changes))
                if name == "never run":
                    self.assertEqual(set(reading.why["home"]), {"before"})
                    self.assertEqual(set(reading.why["clock"]), {"stands"})
                if name == "stands from 300 s":
                    self.assertEqual(reading.why["home"][-1], "stands")

    def test_bad_boards_in_type_give_nothing_wrong(self) -> None:
        board, film = self.boards["type"], self.films["type"]
        off = _pictures(board, lambda _: Face(0, lit=False), [0])[0]

        def onward(picture: Film, t: int) -> Film:
            out = film.copy()
            out[t // 2 :] = picture
            return out

        def paint(x0: int, x1: int, since: int = 0, until: int = 10_000) -> Film:
            out = film.copy()
            out[since // 2 : until // 2, 16:-16, x0:x1] = 95, 100, 110
            return out

        middle, right = ROOM + WIDE // 2, ROOM + WIDE + 8
        cases: dict[str, tuple[Film, str, list[Any]]] = {
            "off": (onward(off, 0), "dark", []),
            "off from 300 s": (onward(off, 300), "", GOALS[:1]),
            "never run": (onward(film[-1], 0), "", []),
            "stands from 300 s": (onward(film[149], 300), "", GOALS[:1]),
            "left half covered": (paint(16, middle), "not_followed", []),
            "right half covered": (paint(middle, right), "not_followed", []),
            "covered whole": (paint(16, right), "dark", []),
            "covered whole a while": (paint(16, right, 230, 330), "", GOALS),
            "moved a little": (np.roll(film, (1, 2), (1, 2)), "", GOALS),
            "moved out of place": (np.roll(film, (-16, 22), (1, 2)), "dark", []),
        }
        for name, (bad, whole, changes) in cases.items():
            with self.subTest(name):
                reading = _read(board, bad)
                self.assertEqual(reading.whole, whole)
                self.assertEqual(sorted(_scores(reading)), sorted(changes))

    def test_a_clock_without_its_first_digit_is_not_known(self) -> None:
        for kind, board in self.boards.items():
            for since, until in ((300, 500), (70, 10_000), (0, 10_000)):
                with self.subTest(kind, since=since, until=until):

                    def face(t: float, a: int = since, b: int = until) -> Face:
                        return _game(t)._replace(tens=not a <= t < b)

                    reading = _read(board, _pictures(board, face))
                    self._true(reading, face)
                    guest = [c for c in reading.changes if c.side == "guest"]
                    self.assertEqual(len(guest), int(since > 0))
                    for one in guest:
                        self.assertEqual((one.clock, one.ran), ((None, None), None))
                    if since == 300:
                        at = TIMES.tolist().index
                        self.assertEqual(reading.why["clock"][at(350)], "unsure")
                        # Known again with its digit.
                        self.assertEqual(reading.values["clock"][at(600)], 554)

    def test_a_picture_that_does_not_fit_its_neighbors_is_not_believed(self) -> None:
        board, at = self.boards["type"], TIMES.tolist().index(300)
        film = self.films["type"].copy()
        film[at] = _pictures(board, lambda _: Face(100), [0])[0]
        reading = _read(board, film)
        self.assertAlmostEqual(reading.values["clock"][at] or 0, _game(300).clock, delta=1)

    def test_a_shape_that_is_no_digit_is_no_score(self) -> None:
        def face(t: float) -> Any:
            return _game(t)._replace(home="B") if 300 <= t < 360 else _game(t)

        about, arrays = _parts("type")
        ((_, shape),) = boards._shapes(_type(face(300)), TYPE_BOXES["home"][0], color=True)
        assert shape is not None
        shapes = np.stack([*arrays["shapes"], shape, shape * 0.99])
        # Far from every digit, and as near to one as to another.
        torn = opened(_file(about | {"names": "012345678983"}, arrays | {"shapes": shapes}))
        for name, board in (("far", self.boards["type"]), ("between", torn)):
            with self.subTest(name):
                reading = _read(board, _pictures(board, face))
                self.assertEqual({*reading.values["home"][150:180]}, {None})
                self.assertEqual({*reading.why["home"][150:180]}, {"unsure"})
                self.assertEqual(sorted(_scores(reading)), sorted(GOALS))

    def test_another_games_board_before_and_after_gives_no_score(self) -> None:
        def face(t: float) -> Face:
            if t < 40:
                return Face(340 - t, 4, 2, 3)
            return _game(t) if t < 700 else Face(1080, 0, 0)

        for kind, board in self.boards.items():
            with self.subTest(kind):
                reading = _read(board, _pictures(board, face))
                self._true(reading, face)
                self.assertEqual(sorted(_scores(reading)), sorted(GOALS))
                self.assertEqual({*reading.why["home"][:20]}, {"before"})
                self.assertEqual({*reading.why["guest"][355:]}, {"after"})

    def test_light_beside_a_dark_first_digit_is_no_digit(self) -> None:
        def face(t: float) -> Face:
            return Face(1080 - max(0, t - 10))

        board, times = self.boards["segment"], np.arange(0, 720, 2.0)
        film = _pictures(board, face, times)
        x, y = np.add(BOXES["clock"][0][:2], ROOM)
        for t, picture in zip(times, film, strict=True):
            if face(t).clock < 600:
                part = picture[y + 2 : y + 30, x + 12 : x + 20]
                part[:] = np.maximum(part, 140)
        reading = _read(board, film, times)
        self._true(reading, face, times)
        self.assertEqual(reading.periods, [10])
        self.assertGreater(np.mean([v is not None for v in reading.values["clock"][-60:]]), 0.9)

    def test_a_dim_first_digit_with_a_sure_shape_is_read(self) -> None:
        board, times = self.boards["segment"], np.arange(0, 300, 2.0)

        def face(t: float) -> Face:
            return Face(1080 - max(0, t - 10))

        film = _pictures(board, face, times)
        x, y = np.add(BOXES["clock"][0][:2], ROOM)
        empty = np.pad(EMPTY, ((ROOM, ROOM), (ROOM, ROOM), (0, 0)), constant_values=45)
        place = np.s_[y - 4 : y + 36, x - 3 : x + 23]
        film[(slice(None), *place)] = 0.55 * film[(slice(None), *place)] + 0.45 * empty[place]
        reading = _read(board, film, times)
        self._true(reading, face, times)
        self.assertGreater(np.mean([v is not None for v in reading.values["clock"]]), 0.9)

    def test_a_dim_and_blurred_digit_of_a_score_is_not_dark(self) -> None:
        board, times = self.boards["segment"], np.arange(0, 500, 2.0)
        for home in (10, 11, 17):
            with self.subTest(home=home):

                def face(t: float, home: int = home) -> Face:
                    return Face(1080 - max(0, t - 10), home)

                film = _pictures(board, face, times)
                x, y = np.add(BOXES["home"][0][:2], ROOM)
                place = np.s_[y - 4 : y + 36, x - 3 : x + 23]
                empty = np.pad(EMPTY, ((ROOM, ROOM), (ROOM, ROOM), (0, 0)), constant_values=45)
                for picture in film[100:]:
                    soft = cv.GaussianBlur(picture[place], (0, 0), 3).astype(float)
                    picture[place] = 0.6 * soft + 0.4 * empty[place]
                seen = boards._look(board, film[100:101], boards._straight(board, CORNERS))
                # Something is lit there that is no digit.
                self.assertTrue(seen.lit["home"][0, 0])
                self.assertGreater(seen.far["home"][0, 0].min(), boards._STRANGE)
                reading = _read(board, film, times)
                self._true(reading, face, times)

    def test_the_last_minute_shows_seconds_and_tenths(self) -> None:
        def face(t: float) -> Face:
            return Face(max(0, 1080 - max(0, t - 10)), int(t >= 1060))

        times = np.arange(0, 1088, 4.0)
        for kind, board in self.boards.items():
            with self.subTest(kind):
                reading = _read(board, _pictures(board, face, times), times)
                self._true(reading, face, times)
                (goal,) = reading.changes
                self.assertEqual((goal.after, goal.by, goal.clock), (1056, 1060, (34, 30)))

    def test_a_clock_that_ran_through_the_dark_is_known_there(self) -> None:
        reading = _read(self.boards["segment"], self.films["segment"])
        at = TIMES.tolist().index(520)
        self.assertEqual((reading.values["clock"][at], reading.values["home"][at]), (634, None))

    def test_a_clock_without_its_last_digit_is_not_the_last_minute(self) -> None:
        board = self.boards["segment"]
        film = _pictures(board, lambda t: Face(300 - t), TIMES[:150])
        # 4:5 and a dark place could also be four seconds and five tenths.
        film[:, ROOM + 4 : ROOM + 44, ROOM + 149 : ROOM + 175] = EMPTY[4:44, 149:175]
        self.assertEqual(_read(board, film, TIMES[:150]).whole, "not_followed")

    def test_the_record_holds_the_reading(self) -> None:
        for kind, board in self.boards.items():
            with self.subTest(kind):
                reading = _read(board, self.films[kind])
                part = boards.rows(reading)
                check_part("scoreboard", json.loads(json.dumps(part)), HEAD)
                self.assertEqual(np.cumsum(part["at"]).tolist(), (TIMES * 10).tolist())
                for f in boards.FIELDS:
                    each = [one for count, one in part[f] for _ in range(count)]
                    told = zip(reading.values[f], reading.why[f], strict=True)
                    self.assertEqual(each, [why or value for value, why in told])
                self.assertEqual([one["period"] for one in part["periods"]], [1])
                self.assertEqual(
                    part["changes"][0],
                    {
                        "side": "home", "from": 0, "to": 1, "after": 2040, "by": 2060,
                        "clock": [940, 940], "ran": False, "period": 1,
                    },
                )  # fmt: skip
        nothing = boards.rows(_read(board, _pictures(board, lambda _: Face(0, lit=False))))
        check_part("scoreboard", nothing, HEAD)
        self.assertEqual((nothing["why"], nothing["at"], nothing["home"]), ("dark", [], []))

    def test_no_picture_says_nothing(self) -> None:
        none = np.zeros((0, HIGH, WIDE, 3), np.uint8)
        self.assertEqual(_read(self.boards["segment"], none, np.zeros(0)).whole, "dark")


def _told(face: Callable[[float], Face], until: int) -> tuple[Reading, Any]:
    """What a board that is read without a fault says of a long game."""
    times = np.arange(0, until, 2.0)
    faces = [face(t) for t in times]
    values: Any = {
        f: [int(getattr(one, f)) if one.lit else None for one in faces] for f in boards.FIELDS
    }
    lit = {f: np.array([[one.lit] * 4 for one in faces]) for f in boards.FIELDS}
    reading = boards._game(times.tolist(), values, lit)
    return reading, boards.rows(reading)


HEAD_LONG: Any = {"parts": {"places": {"files": 20}}}


def _long(t: float) -> Face:
    """Three periods of 18 minutes from 100, 1300 and 2500 s, and overtime from 3700 s."""
    n = min(3, max(0, int((t - 100) // 1200)))
    full = 300 if n == 3 else 1080
    return Face(max(0, full - max(0, t - 100 - 1200 * n)), period=n + 1)


class SegmentTests(unittest.TestCase):
    """Digits that differ by one segment, and a file that has only one of them soft."""

    PAIRS = ((8, 6, "b"), (8, 0, "g"), (8, 9, "e"), (6, 5, "e"), (9, 5, "b"), (9, 3, "f"))

    def _home(self, shown: int, soft: int, part: str = "", light: int = 0) -> Reading:
        """Read with `part` of the digit lit with this light."""

        def blurred(n: int, half: str = "") -> Film:
            picture = _segments(Face(600, n))
            for one in half:
                a, b = (np.add(BOXES["home"][1][:2], p).tolist() for p in SEGMENTS[one])
                cv.line(picture, a, b, (light,) * 3, 3)
            return cv.GaussianBlur(picture, (0, 0), 1.7)

        about, arrays = _parts("segment")
        shapes = np.array([*arrays["shapes"], _shape(blurred(soft))], np.float32)
        names = {"names": f"0123456789{soft}"}
        board = opened(_file(about | names, arrays | {"shapes": shapes}))
        times = np.arange(0, 300, 2.0)
        film = _pictures(board, lambda t: Face(1080 - max(0, t - 10), shown), times)
        x0, y0, x1, y1 = BOXES["home"][1]
        inside = film[:, ROOM + y0 - 4 : ROOM + y1 + 4, ROOM + x0 - 3 : ROOM + x1 + 3]
        inside[:] = blurred(shown, part)[y0 - 4 : y1 + 4, x0 - 3 : x1 + 3]
        return _read(board, film, times)

    def test_the_one_segment_that_differs_tells_two_digits_apart(self) -> None:
        for more, less, _ in self.PAIRS:
            for shown, soft in ((less, more), (more, less)):
                with self.subTest(shown=shown, soft=soft):
                    self.assertEqual({*self._home(shown, soft).values["home"][5:]}, {shown})

    def test_a_segment_that_is_half_lit_tells_nothing(self) -> None:
        # At 115 half of its light, at 100 a third: worn, not dark.
        for (more, less, part), light in product(self.PAIRS, (100, 115)):
            with self.subTest(more=more, less=less, light=light):
                reading = self._home(less, more, part, light)
                self.assertEqual({*reading.values["home"]}, {None})
                self.assertEqual({*reading.why["home"][5:]}, {"unsure"})


class PeriodTests(unittest.TestCase):
    def _period(self, face: Callable[[float], Face]) -> Any:
        (one,) = _told(face, 4000)[1]["changes"]
        return one["period"]

    def test_each_period_is_told_and_overtime_keeps_its_clock(self) -> None:
        reading, part = _told(lambda t: _long(t)._replace(home=int(t >= 3800)), 4000)
        self.assertEqual([one["period"] for one in part["periods"]], [1, 2, 3])
        (goal,) = part["changes"]
        self.assertEqual((goal["period"], goal["clock"], goal["ran"]), (4, [202, 200], True))
        self.assertEqual(reading.values["clock"][-1], 2)

    def test_five_minutes_left_is_no_overtime(self) -> None:
        # A period begins with its first digit dark, and the board says 4 too early.
        def face(t: float) -> Face:
            one = _long(t)
            if 2500 <= t < 3700:
                left = int(one.clock)
                return one._replace(clock=left % 600, period=4)
            return one

        reading, _ = _told(face, 3700)
        for i, v in enumerate(reading.values["clock"]):
            if v is not None:
                self.assertEqual(v, int(_long(reading.times[i]).clock))

    def test_a_clock_put_back_by_hand_leads_on(self) -> None:
        def face(t: float) -> Face:
            # It stands from 400 s, is put back 10 s at 410, and runs again from 420.
            left = _long(min(t, 400)).clock if t < 420 else _long(t).clock + 20
            return Face(left + 10 * (t >= 410), home=int(t >= 600))

        reading, part = _told(face, 1200)
        self.assertEqual(reading.values["clock"], [int(face(t).clock) for t in reading.times])
        self.assertEqual(part["changes"][0]["clock"], [612, 610])

    def test_a_clock_set_up_by_more_is_not_known(self) -> None:
        def face(t: float) -> Face:
            return _long(t)._replace(clock=_long(t).clock + 90 * (t >= 400))

        reading, _ = _told(face, 1200)
        self.assertEqual({*reading.values["clock"][200:]}, {None})

    def test_a_minute_read_too_high_is_never_known(self) -> None:
        # With one lamp dark an 8 is a 9, seen at once or after a gap.
        for gap in (0, 6, 14, 30):
            with self.subTest(gap):

                def face(t: float, gap: int = gap) -> Face:
                    one = _long(t)
                    wrong = int(one.clock) // 60 % 10 == 8
                    return one._replace(clock=one.clock + 60 * wrong, lit=not 650 - gap <= t < 650)

                reading, _ = _told(face, 1200)
                self.assertEqual(reading.values["clock"][300], 580)
                for t, v in zip(reading.times, reading.values["clock"], strict=True):
                    if v is not None:
                        self.assertLessEqual(abs(v - int(_long(t).clock)), 1, t)

    def test_one_reading_too_high_is_dropped(self) -> None:
        for more in (3, 30, 300):
            with self.subTest(more):
                reading, _ = _told(
                    lambda t, more=more: _long(t)._replace(
                        clock=_long(t).clock + more * (t == 600)
                    ),
                    1200,
                )
                clock: Any = [int(_long(t).clock) for t in reading.times]
                clock[300] = None
                self.assertEqual(reading.values["clock"], clock)

    def test_a_break_counted_down_is_no_clock_put_back(self) -> None:
        for more in (40, 58, 60, 300):
            with self.subTest(more):
                reading, _ = _told(
                    lambda t, more=more: (
                        _long(t)._replace(clock=more - (t - 1200))
                        if 1200 <= t < 1200 + more
                        else _long(t)
                    ),
                    1200 + more,
                )
                self.assertEqual({*reading.values["clock"][600:]}, {None})

    def test_a_goal_has_the_period_that_the_board_shows(self) -> None:
        def goal(at: float, dark: tuple[float, float], late: float = 0) -> Any:
            def face(t: float) -> Face:
                period = _long(t - late if t > 2000 else t).period
                return _long(t)._replace(
                    home=int(t >= at), lit=not dark[0] <= t < dark[1], period=period
                )

            return self._period(face)

        self.assertEqual(goal(3600, (0, 0)), 3)
        self.assertEqual(goal(3800, (0, 0)), 4)
        # The start of the third was not seen.
        self.assertEqual(goal(3500, (2300, 3300)), 3)
        # It fell before or after that start.
        self.assertEqual(goal(2400, (2300, 2600)), None)
        # The board got its 3 a minute after the start.
        self.assertEqual(goal(2520, (0, 0), late=60), None)


type Shown = Callable[[float], int | None]


class FallTests(unittest.TestCase):
    """A goal for home at 400 s, one at 600 s that falls at 640 s, and one for guest at 900 s."""

    def _goals(
        self, after: Callable[[float, Face], Face], first: tuple[int, int] = (1, 2)
    ) -> tuple[list[tuple[str, int, int]], Any]:
        def face(t: float) -> Face:
            home = 0 if t < 400 else first[0] if t < 600 else first[1]
            now = _long(t)._replace(home=home, guest=int(t >= 900))
            return after(t, now) if t >= 640 else now

        reading, part = _told(face, 1200)
        check_part("scoreboard", json.loads(json.dumps(part)), HEAD_LONG)
        return _scores(reading), reading

    def test_a_goal_taken_back_leaves_and_the_count_goes_on(self) -> None:
        def back(t: float, now: Face) -> Face:
            return now._replace(home=1)

        goals, reading = self._goals(back)
        self.assertEqual(goals, [("home", 0, 1), ("guest", 0, 1)])
        self.assertNotIn("after", reading.why["home"] + reading.why["guest"])
        # The board is told as it was.
        self.assertEqual(reading.values["home"][310], 2)

        def again(t: float, now: Face) -> Face:
            return now._replace(home=1 if t < 1000 else 2)

        goals, reading = self._goals(again)
        self.assertEqual(goals, [("home", 0, 1), ("guest", 0, 1), ("home", 1, 2)])
        # Entered again minutes later it counts once, where it was entered again.
        self.assertEqual(reading.changes[-1].by, 1000)

    def test_a_number_that_is_back_at_once_never_fell(self) -> None:
        for until in (654, 690):
            with self.subTest(until=until):
                goals, reading = self._goals(
                    lambda t, now, until=until: now._replace(home=1 if t < until else 2)
                )
                self.assertEqual(goals, [("home", 0, 1), ("home", 1, 2), ("guest", 0, 1)])
                self.assertEqual((reading.changes[1].after, reading.changes[1].by), (598, 600))
                self.assertEqual({*reading.why["home"][320 : until // 2]}, {"unsure"})
                self.assertEqual({*reading.why["home"][until // 2 :]}, {""})

    def _ruled(self, home: Shown, guest: Shown, clock: Shown = lambda t: 1180 - t) -> Reading:
        """Only the game's rules, on what a board was read to show. Its period starts at 100."""
        times = np.arange(0, 1400, 2.0).tolist()
        fields = {"clock": clock, "period": lambda _: 1, "home": home, "guest": guest}
        values = {f: [one(t) for t in times] for f, one in fields.items()}
        values["clock"] = [v and min(v, 1080) for v in values["clock"]]
        lit = {f: np.ones((len(times), 4), bool) for f in fields}
        return boards._game(times, values, lit)

    def test_a_fall_that_nobody_can_judge_ends_the_score(self) -> None:
        def goal(t: float, back: float = 9999) -> int:
            return int(200 <= t < 300 or t >= back)

        def none(_: float) -> int:
            return 0

        self.assertEqual(_scores(self._ruled(goal, none)), [])
        self.assertEqual(_scores(self._ruled(lambda t: goal(t, 314), none)), [("home", 0, 1)])
        ended: dict[str, tuple[Shown, Shown, Shown]] = {
            # Nothing of the other side is seen after it.
            "unseen": (goal, lambda t: 0 if t < 300 else None, lambda t: max(0, 1180 - t)),
            "unseen and back": (
                lambda t: goal(t, 314), lambda t: 0 if t < 300 else None, lambda t: max(0, 1180 - t),
            ),
            # The other side falls too, a little later.
            "both": (goal, lambda t: int(t < 330), lambda t: max(0, 1180 - t)),
            # The clock was set for the next game before the numbers were.
            "started": (
                lambda t: int(200 <= t < 1250),
                none,
                lambda t: max(0, 1180 - t) if t < 1190 else 2340 - t,
            ),
            # Back, but by a clock set anew.
            "set anew": (lambda t: goal(t, 314), none, lambda t: max(0, 1180 - t) if t < 302 else max(0, 1390 - t)),
            # Another number than the one it fell from.
            "another": (lambda t: goal(t) + 2 * (t >= 314), none, lambda t: max(0, 1180 - t)),
        }  # fmt: skip
        for name, shown in ended.items():
            with self.subTest(name):
                reading = self._ruled(*shown)
                self.assertEqual(_scores(reading), [("home", 0, 1)])
                self.assertEqual(reading.why["home"][-1], "after")

    def test_the_clock_may_stand_while_a_goal_is_taken_back(self) -> None:
        def stood(t: float, now: Face) -> Face:
            return now._replace(home=1, clock=now.clock + min(t - 640, 100))

        self.assertEqual(self._goals(stood)[0], [("home", 0, 1), ("guest", 0, 1)])

    def test_any_other_fall_ends_the_score(self) -> None:
        def anew(t: float, now: Face) -> Face:
            return now._replace(home=1, clock=1720 - t)

        def both(t: float, now: Face) -> Face:
            return now._replace(home=1 if t < 660 else 0)

        def far(t: float, now: Face) -> Face:
            return now._replace(home=0)

        def unlit(t: float, now: Face) -> Face:
            return now._replace(home=1, lit=t < 660)

        for after in (anew, both, far, unlit):
            with self.subTest(after.__name__):
                goals, reading = self._goals(after)
                self.assertEqual(goals, [("home", 0, 1), ("home", 1, 2)])
                self.assertEqual({*reading.why["guest"][320:]}, {"after"})

    def test_a_fall_at_the_end_of_a_period_ends_the_score(self) -> None:
        reading, _ = _told(lambda t: _long(t)._replace(home=int(1000 <= t < 1150)), 1600)
        self.assertEqual(_scores(reading), [("home", 0, 1)])
        self.assertEqual({*reading.why["guest"][575:]}, {"after"})

    def test_a_number_the_side_never_had_ends_the_score(self) -> None:
        goals, _ = self._goals(lambda t, now: now._replace(home=2), (1, 3))
        self.assertEqual(goals, [("home", 0, 1), ("home", 1, 3)])


class PlaceTests(unittest.TestCase):
    def test_a_screen_with_another_page_is_in_its_place(self) -> None:
        board, film = opened(_stored("type")), _around(Face(700))
        page = np.random.default_rng(7).integers(0, 255, (HIGH, WIDE), np.uint8)
        y, x = board.corners[0][::-1].astype(int)
        film[y : y + HIGH, x : x + WIDE] = page
        corners, agree = find(board, film)
        self.assertGreater(agree, 0.95)
        self.assertLess(np.abs(corners - board.corners).max(), 0.5)

    def test_a_board_out_of_its_place_or_half_covered_is_not_found(self) -> None:
        for kind in ("segment", "type"):
            board = opened(_stored(kind))
            film = np.array(board.still)
            left, top = (board.corners.min(0) - 14).astype(int)
            right, low = (board.corners.max(0) + 14).astype(int)
            for by in (2, 4, 8, 16):
                with self.subTest(kind, camera=by):
                    corners, agree = find(board, np.roll(film, (by // 2, by), (0, 1)))
                    self.assertGreater(agree, 0.95)
                    off = corners - board.corners - (by, by // 2)
                    self.assertLess(np.abs(off).max(), 0.5)
            for by in (8, 16):
                with self.subTest(kind, board=by):
                    moved = film.copy()
                    moved[top + by // 2 : low + by // 2, left + by : right + by] = film[
                        top:low, left:right
                    ]
                    self.assertLess(find(board, moved)[1], boards.AGREE)
            half, middle = (left + right) // 2, (top + low) // 2
            for place in (
                np.s_[top - 16 : low + 16, left - 16 : half],
                np.s_[top - 16 : low + 16, half : right + 16],
                np.s_[top - 16 : middle, left - 16 : right + 16],
                np.s_[middle : low + 16, left - 16 : right + 16],
            ):
                with self.subTest(kind, covered=place):
                    covered = film.copy()
                    covered[place] = 90
                    self.assertLess(find(board, covered)[1], boards.AGREE)
            self.assertLess(find(board, film[:, ::-1].copy())[1], boards.AGREE)

    def test_one_covered_side_is_enough(self) -> None:
        for kind in ("segment", "type"):
            board = opened(_stored(kind))
            film = np.array(board.still)
            left, top = (board.corners.min(0) - 40).astype(int)
            film[top : top + 38, left:] = 90
            with self.subTest(kind):
                self.assertLess(find(board, film)[1], boards.AGREE)

    def test_a_spot_of_light_on_a_plain_side_covers_nothing(self) -> None:
        about, arrays = _parts("type")
        still, corners = arrays["still"], np.array(about["corners"])
        left, top = corners.min(0).astype(int)
        grain = np.random.default_rng(3).normal(0, 20, (HIGH + 40, 60))
        still[top - 20 : top + HIGH + 20, left - 62 : left - 2] = 90 + cv.GaussianBlur(
            grain, (0, 0), 2
        )
        board = opened(_file(about, arrays))
        down, across = np.mgrid[: still.shape[0], : still.shape[1]]
        far = (across - (left - 20)) ** 2 + (down - (top + HIGH / 2)) ** 2
        for light in (5, 15, 40):
            with self.subTest(light=light):
                film = (still + light * np.exp(-far / (2 * 30**2))).clip(0, 255).astype(np.uint8)
                self.assertGreater(find(board, film)[1], 0.95)

    def test_a_moved_board_is_found_and_a_covered_one_is_not(self) -> None:
        board, film = opened(_stored("segment")), _around(Face(700, 2, 1))
        corners, agree = find(board, film)
        self.assertGreater(agree, boards.AGREE)
        self.assertLess(np.abs(corners - board.corners).max(), 0.5)
        turn = cv.getRotationMatrix2D((240, 144), 1.5, 1) + np.float32([[0, 0, -9], [0, 0, 6]])
        moved = cv.warpAffine(film, turn, (480, 288), borderMode=cv.BORDER_REPLICATE)
        corners, agree = find(board, moved)
        self.assertGreater(agree, boards.AGREE)
        self.assertLess(np.abs(corners - cv.transform(board.corners[None], turn)[0]).max(), 1)
        moved[80:220, 130:270] = 90
        self.assertLess(find(board, moved)[1], boards.AGREE)
        self.assertEqual(find(board, np.full_like(film, 90))[1], 0)

    def test_only_a_whole_plain_file_is_a_board(self) -> None:
        good = _stored("segment")
        with np.load(io.BytesIO(good)) as packed:
            arrays = {name: packed[name] for name in packed.files}
        about = json.loads(arrays.pop("about").tobytes())
        self.assertEqual(opened(_file(about, arrays)).cut, (288, 168, 200, 76))
        bad: list[tuple[dict[str, Any], dict[str, Any]]] = [
            (about | {"v": 2}, arrays),
            (about | {"more": 1}, arrays),
            (about | {"look": [480, 288, 200, 16]}, arrays),
            (about | {"names": "012345678n"}, arrays),
            (about | {"boxes": BOXES | {"home": [[0, 0, 400, 20]] * 2}}, arrays),
            (about, arrays | {"still": arrays["still"][:-1]}),
            (about, arrays | {"shapes": arrays["shapes"] * np.nan}),
            (about, arrays | {"empty": np.array([{}], object)}),
            (about, {k: v for k, v in arrays.items() if k != "empty"}),
            (about, arrays | {"more": np.zeros(20_000_000, np.uint8)}),
        ]
        for head, rest in bad:
            with self.assertRaises(Refused):
                opened(_file(head, rest))
        with self.assertRaises(Refused):
            opened(good[:-100])


class FilmTests(unittest.TestCase):
    """The program's own decode of a drawn film cuts the board out beside the search."""

    def _film(self, path: Path) -> None:
        def picture(t: float) -> bytes:
            wall = np.full((320, 640, 3), 90, np.uint8)
            wall[16:304, 80:560] = _around(Face(0))[..., None]
            y, x = 16 + 60 + ROOM, 80 + 120 + ROOM
            wall[y : y + HIGH, x : x + WIDE] = _segments(_quick(t))
            return wall.tobytes()

        subprocess.run(
            [
                "ffmpeg", "-nostdin", "-v", "error", "-f", "rawvideo", "-video_size", "640x320",
                "-pix_fmt", "bgr24", "-framerate", "2", "-i", "pipe:0", "-c:v", "libx264",
                "-threads:v", "1", "-preset", "ultrafast", "-crf", "8", "-pix_fmt", "yuv420p",
                str(path),
            ],
            input=b"".join(picture(n / 2) for n in range(260)),
            check=True,
        )  # fmt: skip

    def test_a_known_rink_is_read_and_another_costs_nothing(self) -> None:
        board = opened(_stored("segment"))
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "film.mp4"
            self._film(path)
            for known in ([board], []):
                src = probe(0, {"path": str(path), "angle": "rink", "offset": 30}, ordered=True)
                src.restrict(30, 7200)
                watched = Boards(known, Path(folder))
                watched.begin(src)
                self.assertEqual(len(src.beside), 2 * len(known))
                self.assertGreater(sum(1 for _ in decode(src)), 200)
                if known:  # The replay ends within the film.
                    self.assertEqual(watched.read(99)[0].times, [30.0 + 2 * n for n in range(35)])
                reading, found = watched.read(100_000)
                self.assertEqual(found, known[0] if known else None)
                watched.close()
                if not known:
                    self.assertEqual((reading.whole, reading.times), ("no_board", []))
                    continue
                # On the game's clock: the film begins 30 s into it.
                self.assertEqual(reading.times, [30.0 + 2 * n for n in range(65)])
                self.assertEqual(reading.whole, "")
                self.assertAlmostEqual(reading.periods[0], 50, delta=1)
                (goal,) = reading.changes
                self.assertEqual((goal.side, goal.after, goal.by), ("guest", 108, 110))
                self.assertEqual([p.name for p in Path(folder).iterdir()], ["film.mp4"])

    def test_films_that_overlap_are_read_once(self) -> None:
        board = opened(_stored("segment"))
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "film.mp4"
            self._film(path)
            watched = Boards([board], Path(folder))
            for n, offset in enumerate((0, 100, 20)):  # The last lies within the others.
                raw = {"path": str(path), "angle": "rink", "offset": offset}
                src = probe(n, raw, ordered=True)
                src.restrict(offset, 7200)
                watched.begin(src)
                self.assertGreater(sum(1 for _ in decode(src)), 200)
            times = watched.read(7200)[0].times
            watched.close()
        self.assertEqual(times, [*map(float, range(0, 230, 2))])

    def test_two_films_that_meet_have_no_moment_twice(self) -> None:
        board = opened(_stored("segment"))
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "film.mp4"
            self._film(path)
            watched = Boards([board], Path(folder))
            for n, offset in enumerate((0, 128.04)):  # The last picture of the first is at 128.
                src = probe(n, {"path": str(path), "angle": "rink", "offset": offset}, ordered=True)
                src.restrict(offset, 7200)
                watched.begin(src)
                self.assertGreater(sum(1 for _ in decode(src)), 200)
            part = boards.rows(watched.read(7200)[0])
            watched.close()
        self.assertEqual(part["at"][0], 0)
        self.assertGreater(min(part["at"][1:]), 0)

    def test_the_rink_that_fits_best_is_read(self) -> None:
        right = opened(_stored("segment"))
        # Another rink with a film of this size, whose wall is only like this one.
        about, arrays = _parts("segment")
        still = arrays["still"].copy()
        still[: still.shape[0] // 3] = still[: still.shape[0] // 3, ::-1]
        wrong = opened(_file(about | {"rink": "other"}, arrays | {"still": still}))
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "film.mp4"
            self._film(path)
            for known in ([right, wrong], [wrong, right]):
                watched = Boards(known, Path(folder))
                src = self._watch(watched, path)
                self.assertEqual(len(src.beside), 4)
                self.assertIs(watched.read(7200)[1], right)
                watched.close()

    def _watch(self, watched: Boards, path: Path) -> Source:
        src = probe(0, {"path": str(path), "angle": "rink", "offset": 0}, ordered=True)
        src.restrict(0, 7200)
        watched.begin(src)
        self.assertGreater(sum(1 for _ in decode(src)), 200)
        return src

    def test_a_disk_without_room_ends_no_search(self) -> None:
        board = opened(_stored("segment"))
        real = tempfile.TemporaryFile

        def full(**how: Any) -> Any:
            file = real(**how)
            broken = mock.Mock(wraps=file)
            broken.write.side_effect = OSError(errno.ENOSPC, "full")
            return broken

        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "film.mp4"
            self._film(path)
            for case in (
                mock.patch("vision.board.tempfile.TemporaryFile", side_effect=full),
                mock.patch("vision.board.shutil.disk_usage", return_value=mock.Mock(free=10**9)),
            ):
                watched = Boards([board], Path(folder))
                with case:
                    self._watch(watched, path)
                with self.assertRaises(OSError):
                    watched.read(7200)
                watched.close()

    def test_a_file_without_its_pipe_is_closed(self) -> None:
        board = opened(_stored("segment"))
        real = tempfile.TemporaryFile
        made: list[Any] = []

        def kept(**how: Any) -> Any:
            made.append(real(**how))
            return made[-1]

        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "film.mp4"
            self._film(path)
            watched = Boards([board], Path(folder))
            # Only the name in this module: the decoder opens pipes of its own.
            system = mock.Mock(wraps=os)
            system.pipe.side_effect = OSError(errno.EMFILE, "none")
            with (
                mock.patch("vision.board.tempfile.TemporaryFile", side_effect=kept),
                mock.patch("vision.board.os", system),
            ):
                self._watch(watched, path)
            self.assertTrue(made)
            self.assertTrue(all(file.closed for file in made))
            watched.close()


def _quick(t: float) -> Face:
    return Face(1080 - max(0, t - 20), 0, int(t >= 79))


if __name__ == "__main__":
    unittest.main()
