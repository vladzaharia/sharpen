"""Drawn scoreboards. A board that cannot be trusted says nothing, and never a wrong score."""

from __future__ import annotations

import io
import json
import subprocess
import tempfile
import unittest
from collections.abc import Callable, Sequence
from pathlib import Path
from typing import Any, NamedTuple

import cv2 as cv
import numpy as np
from numpy.typing import NDArray

from vision import board as boards
from vision.board import Board, Boards, Part, Reading, Refused, find, opened, read
from vision.media import decode, probe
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
        for one in text:
            if one in ":.":
                for dy in (-20, -4) if one == ":" else (-3,):
                    cv.rectangle(picture, (at + 4, y + dy), (at + 7, y + dy + 3), (255,) * 3, -1)
                at += 14
            else:
                cv.putText(picture, one, (at, y), cv.FONT_HERSHEY_SIMPLEX, 1.3, (255,) * 3, 3)
                at += 28
    return picture


def _stored(kind: str, film: Sequence[int] = (640, 320)) -> bytes:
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
        x0, y0, x1, y1 = BOXES["home"][1]
        for n in range(10):
            flat = _segments(Face(600, home=n)).mean(2) - arrays["empty"]
            cell = flat.clip(0)[y0 - 4 : y1 + 4, x0 - 3 : x1 + 3]
            cell = cv.resize(cell / np.percentile(cell, 96), (16, 24), interpolation=cv.INTER_AREA)
            shapes.append(cell.clip(0, 1))
    else:
        for n in range(10):
            found = boards._shapes(_type(Face(600, home=n)), TYPE_BOXES["home"][0], color=True)
            shapes.append(found[0][1])
    arrays["shapes"] = np.array(shapes, np.float32)
    return _file(about, arrays)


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


class PlaceTests(unittest.TestCase):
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


def _quick(t: float) -> Face:
    return Face(1080 - max(0, t - 20), 0, int(t >= 79))


if __name__ == "__main__":
    unittest.main()
