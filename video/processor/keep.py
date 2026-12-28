"""What teaches, kept beside the record of a league film read whole.

numbers: every sweater cut the number network read and of each tracklet's other looks one a
second, at the picture's own size (numbers-<n>.tar, crops.jsonl), and the looks and readings the
shift solver was handed (solver.json). puck: the finders' two lists, the players as the puck's
search is handed them (puck.npz) and the periods (periods.json). record: the head, the numbers
and the record's files alone, with solver.json.

It is all taken by watching the search and the record: nothing they are handed or say is changed.
There is no pickle here, so that a file made while a film was decoded can run nothing later.
"""

from __future__ import annotations

import hashlib
import json
import shutil
import tarfile
from pathlib import Path
from typing import Any, Self

import cv2 as cv
import numpy as np
from reviewer.contract import Record
from vision import fixed, numbers, replay_tracker
from vision.record import build

from .contract import require

GAP = 1.0  # Seconds between two kept cuts of a tracklet that were not read.
CAP = 400_000_000  # Bytes of cuts of one film, past which every second one goes.
QUALITY = 92
TAR = 200_000_000  # Cuts in one tar.
MOST = 256_000_000  # What one answer of the courier holds.


def solver(path: Path) -> Record:
    """solver.json read back: the looks and readings as the shift solver was handed them."""
    held = json.loads(path.read_bytes())
    return {
        "looks": [(at, spots) for at, spots in held["looks"]],
        "reads": {int(i): [tuple(read) for read in some] for i, some in held["reads"].items()},
    }


def _up(size: int, block: int) -> int:
    return -(-size // block) * block


def _lists(looks: list[Any]) -> np.ndarray:
    """One row a sighting: the look, x, y and score."""
    rows = [
        np.column_stack([np.full(len(q.x), t), q.x, q.y, q.score])
        for t, q in enumerate(looks)
        if q is not None and len(q.x)
    ]
    return np.concatenate([np.zeros((0, 4)), *rows])


class Keep:
    """Watches one job, and afterwards packs what its parts ask for into `out`."""

    def __init__(self, parts: list[str], work: Path, out: Path) -> None:
        self.parts, self.out = parts, out
        self._room = work / "crops"
        # A cut waits until its tracklet ends: only then is its name known.
        self._waiting: dict[int, tuple[Any, ...]] = {}
        self._segments: dict[int, tuple[int, Any]] = {}
        self._last: dict[tuple[int, int], float] = {}
        self._rows: list[tuple[Any, ...]] = []
        self._undo: list[tuple[Any, str, Any]] = []

    def __enter__(self) -> Self:
        out = self.out
        out.mkdir(parents=True, exist_ok=True)
        if "numbers" in self.parts:
            self._room.mkdir(parents=True, exist_ok=True)
            self._watch_crops()
        # A second reading hides the same looks before and after: it brings them too.
        if {"record", "numbers"} & set(self.parts):
            shifts = build.shifts

            def kept_shifts(looks, places, rows, reads, *more):
                said = {"looks": looks, "reads": reads}
                (out / "solver.json").write_text(json.dumps(said, default=lambda v: v.item()))
                return shifts(looks, places, rows, reads, *more)

            self._wrap(build, "shifts", kept_shifts)
        if "puck" in self.parts:
            self._watch_puck()
        return self

    def __exit__(self, *_: object) -> None:
        while self._undo:
            owner, name, real = self._undo.pop()
            setattr(owner, name, real)

    def _wrap(self, owner: Any, name: str, ours: Any) -> None:
        self._undo.append((owner, name, getattr(owner, name)))
        setattr(owner, name, ours)

    def _watch_puck(self) -> None:
        out, find, play = self.out, build.find, build.only_in_play

        def kept_find(own, two, people, judge, length, width, check):
            men = [
                np.column_stack([np.full(len(q.x), t), q.ids, q.x, q.y, q.vx, q.vy])
                for t, q in enumerate(people)
                if len(q.x)
            ]
            np.savez_compressed(
                out / "puck.npz",
                looked=np.array([[q is not None for q in one] for one in (own, two)]),
                own=_lists(own),
                two=_lists(two),
                size=[length, width],
                men=np.concatenate([np.zeros((0, 6)), *men]),
            )
            return find(own, two, people, judge, length, width, check)

        def kept_play(way, clock, warmup=False):
            said = {
                name: [[p["from"], p["to"]] for p in clock[name]] if clock else []
                for name in ("periods", "stops")
            }
            (out / "periods.json").write_text(json.dumps({**said, "warmup": warmup}))
            return play(way, clock, warmup)

        self._wrap(build, "find", kept_find)
        self._wrap(build, "only_in_play", kept_play)

    def _watch_crops(self) -> None:
        real_look, real_close = numbers.Pace.look, replay_tracker.Segment._close
        keep = self

        def look(pace, reader, picture, at, boxes, others, cut, tell):
            points = tell.__defaults__[0]  # box -> the tracker's own point of it
            asked: dict[Any, list[Any]] = {}
            real_ask = reader.ask

            def ask(picture, some, everybody, heard):
                for box in some:
                    asked[box] = []

                def told(box, said):
                    if box in asked:
                        asked[box].append(said)
                    heard(box, said)

                real_ask(picture, some, everybody, told)

            reader.ask = ask
            try:
                real_look(pace, reader, picture, at, boxes, others, cut, tell)
            finally:
                del reader.ask
            for box in boxes:
                x, y, w, h = box
                if reader.failed or reader.stopped:
                    why = "stopped"
                elif box not in asked:
                    why = "rested"
                elif numbers.hidden(box, others):
                    why = "hidden"
                elif box not in reader._asked:
                    why = "blank"
                else:
                    why = None
                left = max(0, round(x + w / 2 - 0.28 * h))
                top = max(0, round(y + 0.066 * h))
                cut_out = picture[
                    top : max(0, round(y + 0.545 * h)), left : max(0, round(x + w / 2 + 0.28 * h))
                ]
                if cut_out.size:
                    keep._waiting[id(points[box])] = (
                        points[box],
                        float(at),
                        (w, h),
                        why,
                        asked.get(box),
                        cut_out.copy(),
                    )

        def close(segment, *args, **more):
            keep._name(segment)
            return real_close(segment, *args, **more)

        without = fixed.without

        def less(points, *more):
            left = without(points, *more)
            # What is taken off as a thing of the rink is never named: its cut goes too.
            for point in set(map(id, points)) - set(map(id, left)):
                keep._waiting.pop(point, None)
            return left

        self._wrap(fixed, "without", less)
        self._wrap(numbers.Pace, "look", look)
        self._wrap(replay_tracker.Segment, "_close", close)

    def _name(self, segment: Any) -> None:
        """Writes the cuts whose tracklet the segment has just named."""
        for point, (path, *_) in segment.names.items():
            got = self._waiting.pop(id(point), None)
            if got is None:
                continue
            _, at, box, why, said, picture = got
            index = self._segments.setdefault(id(segment), (len(self._segments), segment))[0]
            key = index, int(path)
            if why is not None:
                if at - self._last.get(key, -GAP) < GAP - 1e-6:
                    continue
                self._last[key] = at
            ok, jpeg = cv.imencode(".jpg", picture, [cv.IMWRITE_JPEG_QUALITY, QUALITY])
            if not ok:
                continue
            file = self._room / f"{len(self._rows)}.jpg"
            file.write_bytes(jpeg.tobytes())
            size = picture.shape[1], picture.shape[0]
            self._rows.append((key, at, box, size, why, said, file, len(jpeg)))

    def _crops(self) -> list[str]:
        """The tars of the cuts and their list. Past the cap, unread cuts are thinned first."""
        kept = self._rows
        for unread in (True, False):
            while sum(row[7] for row in kept) > CAP:
                seen: dict[tuple[int, int], int] = {}
                fewer = []
                for row in kept:
                    if (row[4] is not None) == unread:
                        seen[row[0]] = seen.get(row[0], 0) + 1
                        if seen[row[0]] % 2 == 0:
                            continue
                    fewer.append(row)
                if len(fewer) == len(kept):
                    break
                kept = fewer
        tars: list[str] = []
        index: list[str] = []
        tar = None

        def roll() -> tarfile.TarFile:
            if tar:
                done(tar)
            tars.append(f"numbers-{len(tars)}.tar")
            # USTAR and a bare header: a member takes its 512 bytes and its own, rounded up.
            return tarfile.open(self.out / tars[-1], "w", format=tarfile.USTAR_FORMAT)

        def done(full: tarfile.TarFile) -> None:
            full.close()
            require((self.out / tars[-1]).stat().st_size <= MOST, "too_large")

        try:
            ordered = sorted(kept, key=lambda row: (row[0], row[1]))
            for k, (key, at, box, size, why, said, file, length) in enumerate(ordered):
                segment, path = key
                answer = None
                if why is None:
                    if not said:
                        why = "never_read"
                    elif said[-1] is None:
                        why = "unreadable"
                    else:
                        answer = said[-1]
                name = f"t{segment}-{path}/{round(at * 10):06d}-{k}.jpg"
                member = tarfile.TarInfo(name)
                member.size = length
                # With the end blocks, and the whole rounded up to a record as `close` does.
                grown = (tar.offset if tar else 0) + 512 + _up(length, 512) + 1024
                if tar is None or (tar.offset and _up(grown, tarfile.RECORDSIZE) > TAR):
                    tar = roll()
                with file.open("rb") as picture:
                    tar.addfile(member, picture)
                row = {
                    "tracklet": f"t{segment}-{path}",
                    "path": name,
                    "second": round(at, 2),
                    "box": box,
                    "size": size,
                    "number": int(answer[0]) if answer else None,
                    "sure": round(float(answer[1]), 4) if answer else None,
                    "why": why,
                }
                index.append(json.dumps(row, default=lambda v: v.item()) + "\n")
            # The part is proven by its tar, also by one with nothing in it.
            done(tar or roll())
        finally:
            if tar:
                tar.close()
        shutil.rmtree(self._room)
        if not index:
            return tars
        (self.out / "crops.jsonl").write_text("".join(index))
        return [*tars, "crops.jsonl"]

    def write(self, made: Record, record: Path) -> list[Record]:
        """Everything that was asked for, each file with its size and SHA-256.

        `made` is what the job says of its record, and `record` the folder of its files. A part
        that the film gave nothing for has no file.
        """
        out = self.out
        (out / "head.json").write_text(json.dumps(made["record"]))
        (out / "numbers.json").write_text(json.dumps(made.get("numbers", [])))
        names = ["head.json", "numbers.json"]
        # A second reading is of the record alone, and so are the numbers' lessons.
        if {"record", "numbers"} & set(self.parts):
            with tarfile.open(out / "record.tar", "w") as tar:
                tar.add(record, "record")
            names.append("record.tar")
        if "numbers" in self.parts:
            names += self._crops()
        if "puck" in self.parts and not (out / "puck.npz").exists():
            # No puck was looked for: the part still has its file.
            np.savez_compressed(
                out / "puck.npz",
                looked=np.zeros((2, 0), bool),
                own=_lists([]),
                two=_lists([]),
                size=[0.0, 0.0],
                men=np.zeros((0, 6)),
            )
        names += [n for n in ("solver.json", "puck.npz", "periods.json") if (out / n).exists()]
        files = []
        for name in names:
            with (out / name).open("rb") as file:
                digest = hashlib.file_digest(file, "sha256").hexdigest()
            size = (out / name).stat().st_size
            require(size <= MOST, "too_large")
            files.append({"name": name, "bytes": size, "sha256": digest})
        return files
