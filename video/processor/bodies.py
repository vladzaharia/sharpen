"""The bodies' job as the runner leads it: the record, then one piece of film at a time, then the files.

The record, the maps, the points and the files stay in memory. The one thing on the disk is
the film of a single piece, deleted before the next is asked for; where the body network
runs on the chip it is the film of the few pieces read at once. Every end that is not the
files is one fixed word.
"""

from __future__ import annotations

import os
import sys
import time
from collections.abc import Iterator
from io import BufferedIOBase
from pathlib import Path
from threading import Thread
from typing import TYPE_CHECKING

from vision import chip, detection
from vision.media import VisionError
from vision.record.bodies.make import Bodies, Piece
from vision.record.form import PARTS, Head, check_parts, unpack

from . import weights
from .contract import FILM_BYTES, MAP_BYTES, Order
from .game_record import _kept

if TYPE_CHECKING:
    from .server import Server

# The runner tries a step again for some minutes. After that nobody is coming.
PIECE_WAIT = 300
_CHUNK = 256 * 1024
# A piece that is broken fails the same way every time: the game is made without it.
_BROKEN = ("decode_failed", "invalid_map", "invalid_video")


class BodiesJob:
    """One per server, and nothing of it is used by a review."""

    def __init__(self, server: Server) -> None:
        self.server = server
        self.started = False
        self.record: dict[tuple[str, int], bytes] = {}
        self.files: dict[int, bytes] = {}
        self.film = server.root / "bodies.mp4"
        self._wanted: int | None = None
        self._map: bytes | None = None
        self._taking = False
        self._arrived = False

    def put_record(self, part: str, n: int, size: int, body: BufferedIOBase) -> int:
        if size > PARTS[part].packed:
            return 413
        data = body.read(size)
        if len(data) != size:
            return 400
        with self.server.lock:
            if self.server.worker or self.server.slots:
                return 409
            # The same file again: the runner's step was cut off.
            return 204 if self.record.setdefault((part, n), data) == data else 409

    def put_map(self, n: int, size: int, body: BufferedIOBase) -> int:
        if size > MAP_BYTES:
            return 413
        data = body.read(size)
        if len(data) != size:
            return 400
        with self.server.lock:
            if n != self._wanted or self._taking or self._arrived:
                return 409
            self._map = data
        return 204

    def put_film(self, n: int, size: int, body: BufferedIOBase) -> int:
        if size > FILM_BYTES:
            return 413
        with self.server.lock:
            if n != self._wanted or self._map is None or self._taking or self._arrived:
                return 409
            self._taking = True
        done = False
        try:
            remaining = size
            with self.film.open("wb") as file:
                while remaining and (chunk := body.read(min(remaining, _CHUNK))):
                    file.write(chunk)
                    remaining -= len(chunk)
            done = not remaining
        except OSError:
            pass
        finally:
            with self.server.lock:
                self._taking = False
                # The job may have given up on this piece while it was on its way.
                if done and n == self._wanted:
                    self._arrived = True
                    # Said before the answer: the runner must not be asked for it twice.
                    self.server.status = {"state": "working"}
                    self.server.lock.notify_all()
                else:
                    done = False
                    self.film.unlink(missing_ok=True)
        return 204 if done else 400

    def start(self, order: Order) -> int:
        with self.server.lock:
            if self.started:
                return 202
            if self.server.worker or self.server.slots or self.server.closing:
                return 409
            self.started = True
            self.server.status = {"state": "working"}
            self.server.worker = Thread(target=self._run, args=(order,))
            self.server.worker.start()
        return 202

    def _run(self, order: Order) -> None:
        began = time.monotonic()
        try:
            status, said = self._make(order)
        except Exception as error:  # noqa: BLE001 - its words can name a file or hold the film's text
            if isinstance(error, VisionError):
                code = error.code
            else:
                code = "failed"
            status, said = {"state": "failed", "code": code}, f"bodies_failed {code}"
        detection.ended()
        with self.server.lock:
            self._wanted = self._map = None
            self._arrived = False
            self.record.clear()
            for film in self.server.root.glob("bodies*.mp4"):
                film.unlink(missing_ok=True)
            self.server.status = status
        seconds = round(time.monotonic() - began)
        print(f"{said} seconds={seconds}", file=sys.stderr, flush=True)

    def _loaded(self, head: Head) -> dict:
        try:
            minutes = range(head["parts"]["places"]["files"])
            files = {"paths": [0], "places": minutes}
            if set(self.record) != {(part, n) for part, some in files.items() for n in some}:
                raise VisionError("no_record")
            loaded = {
                part: {n: unpack(part, self.record.pop((part, n)), head) for n in some}
                for part, some in files.items()
            }
            check_parts(loaded, head)
        except ValueError:
            raise VisionError("invalid_record") from None
        return loaded

    def _make(self, order: Order) -> tuple[dict, str]:
        model = weights.ready(self.server.root, "bodies")
        if model is None:
            raise VisionError("invalid_model")
        parts = self._loaded(order.head)
        chip.forget()
        os.environ["HONE_MODELS"] = str(self.server.root / "weights")
        looks = skipped = 0
        drawn = _kept({"rink": order.rink})
        with Bodies(model, order.head, parts, order.closed, chip.cpus(), drawn=drawn) as bodies:
            for n, told in bodies.look_each(self._pieces(order)):
                try:
                    looks += told()
                except VisionError as error:
                    if error.code not in _BROKEN:
                        raise
                    skipped += 1
                finally:
                    self._film(n).unlink(missing_ok=True)
            self._go_on()
            files, made = bodies.finish()
        self._go_on()
        self.files = files
        said = (
            f"bodies_done pieces={len(order.pieces)} skipped={skipped} looks={looks}"
            f" files={len(files)} off_chip={len(chip.off())}"
        )
        return {"state": "done", "body": made}, said

    def _go_on(self) -> None:
        if self.server.closing:
            raise VisionError("stopped")

    def _film(self, n: int) -> Path:
        return self.server.root / f"bodies-{n}.mp4"

    def _pieces(self, order: Order) -> Iterator[Piece]:
        """Each piece as the runner brings it, its film under a name of its own."""
        for n, start in order.pieces:
            with self.server.lock:
                self._go_on()
                self._wanted = n
                self.server.status = {"state": "film", "next": n}
                self.server.lock.wait_for(
                    lambda: self._arrived or self.server.closing, timeout=PIECE_WAIT
                )
                self._go_on()
                if not self._arrived:
                    self._wanted = None
                    raise VisionError("no_piece")
                data = self._map or b""
                film = self._film(n)
                self.film.replace(film)
                self._wanted = self._map = None
                self._arrived = False
            yield n, start, film, data
