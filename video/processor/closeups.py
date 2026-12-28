"""The pictures of one moment with one skater marked, cut from the replay's own film."""

from __future__ import annotations

import sys
from math import ceil
from pathlib import Path

import cv2
import numpy as np

from reviewer.advice import Spent, ask_moments, published
from reviewer.contract import Record
from reviewer.passes import Passes
from reviewer.providers import Ask
from vision.media import _FFMPEG, Image, _run
from vision.record.asked import Moment, choose
from vision.record.asked import Record as Moments
from vision.record.bodies import space
from vision.record.form import Head
from vision.rinkmap import Rink
from vision.rinks import maps
from vision.shape import CANVAS

_WIDE, _SMALL = 1280, 720
_LEAST, _MOST = 1024, 1920  # Pixels of the film a cut is wide.
_HEAD = 6.2  # Feet of a skater, from the ice.
_MARK = (0, 255, 255)
_SECONDS = 20  # For one picture.


class Film:
    """A record, its camera and the replay parts that show its whole rink."""

    def __init__(
        self,
        head: Head,
        record: Moments,
        folder: Path,
        replay: Record,
        sources: list[int],
        pano: set[int],
        rinks: list[Rink],
    ) -> None:
        self.record, self.folder = record, folder
        # The film's own map before a listed one of the same sheet.
        self.camera = space.camera_of(head, [*rinks, *(m.onto(CANVAS[1]) for m in maps())])
        # The canvas in the film's own proportions.
        self.size = CANVAS[0], 2 * round(CANVAS[1] / self.camera.tall / 2)
        self.parts = [
            (i, part)
            for i, (part, source) in enumerate(zip(replay["parts"], sources, strict=True))
            if source in pano and not part.get("plain")
        ]

    def still(self, at: float) -> Image:
        """The whole picture at a second of the replay."""
        wide, high = self.size
        i, seek = next(
            (i, at - p["start"]) for i, p in self.parts if 0 <= at - p["start"] < p["seconds"]
        )
        raw = _run(
            [
                *_FFMPEG, "-v", "error", "-ss", f"{seek:.3f}", "-i", str(self.folder / f"{i}.mp4"),
                "-map", "0:v:0", "-frames:v", "1", "-vf", f"scale={wide}:{high}",
                "-f", "rawvideo", "-pix_fmt", "bgr24", "pipe:1",
            ],
            i,
            "render_failed",
            _SECONDS,
        )  # fmt: skip
        return np.frombuffer(raw, np.uint8).reshape(high, wide, 3).copy()

    def pixel(self, x: float, y: float, z: float = 0.0) -> tuple[float, float]:
        """Feet of the rink to pixels of the film."""
        u = space.film(self.camera, np.array([[x, y, z]], float)).reshape(-1)
        return float(u[0]), float(u[1]) / self.camera.tall

    def window(self, moment: Moment) -> tuple[int, int, int, int]:
        """One cut for all pictures of a moment, 16:9, at the film's own size when it can:
        the puck where known and the marked skater."""
        game, points = self.record.game, []
        for t in moment.times:
            for place in (game.puck.get(t), game.pos.get(t, {}).get(moment.path)):
                if place:
                    points += [self.pixel(place[0], place[1]), self.pixel(place[0], place[1], 6)]
        found = np.array(points, float)
        (x0, y0), (x1, y1) = found.min(0), found.max(0)
        most = min(_MOST, self.size[1] * 16 / 9)
        wide = min(most, max(_LEAST, x1 - x0 + 260, (y1 - y0 + 260) * 16 / 9))
        high = wide * 9 / 16
        x = min(max(0, (x0 + x1) / 2 - wide / 2), CANVAS[0] - wide)
        y = min(max(0, (y0 + y1) / 2 - high / 2), self.size[1] - high)
        return round(x), round(y), round(wide), round(high)

    def holds(self, t: int) -> bool:
        """Whether a moment of the record is in film whose map is confirmed."""
        return any(0 <= t / 10 - p["start"] < p["seconds"] for _, p in self.parts)

    def shows(self, moment: Moment) -> bool:
        """Whether every picture is in the replay, with all of the skater inside the cut."""
        if not all(self.holds(t) for t in moment.times):
            return False
        x, y, wide, high = self.window(moment)
        for t in moment.times:
            place = self.record.game.pos[t][moment.path]
            for z in (0.0, _HEAD):
                u, v = self.pixel(place[0], place[1], z)
                if not (x <= u < x + wide and y <= v < y + high):
                    return False
        return True

    def mark(
        self, image: Image, moment: Moment, t: int, corner: tuple[int, int], scale: float
    ) -> None:
        """A yellow wedge over the head and two corners at the feet. Nothing on the body."""
        place = self.record.game.pos[t][moment.path]

        def at(z: float) -> tuple[int, int]:
            x, y = self.pixel(place[0], place[1], z)
            return round((x - corner[0]) * scale), round((y - corner[1]) * scale)

        (gx, gy), (x, y) = at(0), at(_HEAD)
        tall = max(
            20, (self.pixel(place[0], place[1])[1] - self.pixel(*place[:2], _HEAD)[1]) * scale
        )
        size = int(max(9, min(20, tall * 0.16)))
        y -= int(tall * 0.12)
        wedge = np.array(
            [[x - size, y - ceil(1.5 * size)], [x + size, y - ceil(1.5 * size)], [x, y]]
        )
        cv2.fillPoly(image, [wedge], _MARK, cv2.LINE_AA)
        cv2.polylines(image, [wedge], True, (0, 0, 0), 1, cv2.LINE_AA)
        half = int(tall * 0.36)
        for side in (-1, 1):
            start, end = gx + side * half, gx + side * (half - half // 2)
            cv2.line(image, (start, gy + 4), (end, gy + 4), _MARK, 2, cv2.LINE_AA)

    def pictures(self, moment: Moment) -> list[bytes]:
        """The cuts in time order, then the whole rink at the picture the question speaks of."""
        x, y, wide, high = self.window(moment)
        scale = _WIDE / wide
        out: list[bytes] = []
        whole = b""
        for i, t in enumerate(moment.times, 1):
            frame = self.still(t / 10)
            cut = frame[y : y + high, x : x + wide]
            resize = cv2.INTER_AREA if scale < 1 else cv2.INTER_CUBIC
            cut = cv2.resize(cut, (_WIDE, _SMALL), interpolation=resize)
            self.mark(cut, moment, t, (x, y), scale)
            out.append(_jpeg(cut))
            if i == moment.key:
                size = _WIDE, round(_WIDE * self.size[1] / self.size[0])
                rink = cv2.resize(frame, size, interpolation=cv2.INTER_AREA)
                self.mark(rink, moment, t, (0, 0), _WIDE / CANVAS[0])
                whole = _jpeg(rink)
        return [*out, whole]


def _jpeg(image: Image) -> bytes:
    ok, data = cv2.imencode(".jpg", image, [cv2.IMWRITE_JPEG_QUALITY, 90])
    if not ok:
        raise ValueError("picture")
    return data.tobytes()


def advise(
    job: Record,
    made: Record,
    folder: Path,
    replay: Record,
    sources: list[int],
    pano: set[int],
    rinks: list[Rink],
    ask: Ask,
    passes: Passes,
    until: float | None,
    spent: Spent,
) -> list[Record]:
    """The status `advice`: the moments of a finished record, those of them that were asked
    about, and the changes, which the record tells by itself."""
    head = made.get("record")
    if not head:
        return []
    try:
        record = Moments(head, folder / "record", made.get("numbers", []))
        film = Film(head, record, folder, replay, sources, pano, rinks)
        # A film without a confirmed map has no such part: nothing is said of it.
        moments = [m for m in record.moments() if film.holds(m.at)]
        chosen = choose(
            [m for m in moments if m.kind != "change" and film.shows(m)], job["maxClips"]
        )
    except Exception:  # noqa: BLE001 - the replay and record stand without advice
        print("advice_failed", file=sys.stderr)
        return []

    def pictures(moment: Moment) -> list[bytes] | None:
        try:
            return film.pictures(moment)
        except Exception:  # noqa: BLE001 - this one moment is not asked
            print("advice_no_pictures", file=sys.stderr)
            return None

    answers = ask_moments(
        chosen, pictures, job["openaiMicros"], ask, passes, until, spent
    )  # fmt: skip
    said = dict(zip(chosen, answers, strict=True))
    out = []
    for m in moments:
        change = m.kind == "change"
        readers = None if change else said.get(m)
        if not change and readers is None:
            continue
        out.append(
            {
                "kind": m.kind,
                "at": m.at,
                "path": m.path,
                "shift": m.shift,
                "question": not change,
                "says": m.says,
                "readers": readers,
                "published": change or published(m.says, readers or []),
                "clip": {"from": m.times[0] / 10, "to": m.times[-1] / 10},
            }
        )
    return out
