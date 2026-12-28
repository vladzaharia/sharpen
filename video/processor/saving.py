"""Buys half hours of rink film one after the other and hands out only what is cut to the allowed times.

A half hour also holds the ice before and after, other people's children among it. It lies in one folder,
which is gone before anything is offered, and the door gives out nothing but the pieces that were read back.

For each half hour the job says `claim` and waits for `buy`, so that the purchase is written down first. It
says `bought` as soon as the debit is confirmed, then `offered` with the pieces, and waits for `stored`."""

from __future__ import annotations

import hashlib
import hmac
import re
import secrets
import shutil
import sys
from http.server import BaseHTTPRequestHandler
from pathlib import Path
from threading import Thread
from typing import TYPE_CHECKING

from livebarn import Block, Limits, LiveBarn, LiveBarnError, Quote
from livebarn.planning import is_half_hour, middle_of
from livebarn.signin import sign_in
from reviewer.contract import Record
from vision import detection

from .contract import Half, JobError, require, save_order
from .cut import CutError, cut

if TYPE_CHECKING:
    from .server import Server

GIB = 1024**3
# The largest sheet makes about 2.7 GB in a half hour.
FILE_BYTES = 4 * GIB
# A file that is paid for is tried again, all tries within 45 minutes: the largest at 1.6 MiB a second.
# So a slow drip ends too, and two lost half hours still fit in the run's six hours.
LIMITS = Limits(
    file_bytes=FILE_BYTES,
    total_bytes=FILE_BYTES,
    file_seconds=None,
    paid_seconds=45 * 60,
    waits=(5, 15, 30, 60, 120, 240),
)
# This many paid half hours lost one after the other end the job: the next would likely be lost too.
LOSSES = 2
# How long the runner may take to write a claim down, and to move the pieces into the store.
CLAIM_SECONDS = 300
STORE_SECONDS = 1800
# After these LiveBarn gives nothing more, or nobody knows what it charges.
OVER = (
    "unauthorized",
    "restricted",
    "allowance_unknown",
    "insufficient_allowance",
    "charge_unconfirmed",
)


class SaveJob:
    """One job in one container. Its words are the status, under the server's lock."""

    def __init__(self, server: Server):
        self.server = server
        self.started = False
        self._rows: list[Record] = []
        # What the door gives out. Only ever pieces that were cut and read back.
        self._pieces: list[Path] = []
        # The question that waits, its answer, and the last one answered, for a reply that was lost.
        self._key: str | None = None
        self._words: tuple[str, ...] = ()
        self._word: str | None = None
        self._answered: tuple[str, str] | None = None
        self._stop = False
        self._order: list[Half] = []
        # Paid half hours lost since the last one that was stored.
        self._losses = 0

    def start(self, body: Record) -> int:
        with self.server.lock:
            try:
                order = save_order(body)
            except JobError:
                return 400
            if self.started:
                # The same order again, after a lost reply.
                return 202 if order == self._order else 409
            server = self.server
            if (
                server.worker
                or server.slots
                or server.staging
                or server.bodies.started
                or server.closing
            ):
                return 409
            self.started, self._order = True, order
            self._rows = [{"sheet": h.sheet, "at": h.at, "state": "due"} for h in order]
            self._say()
            server.worker = Thread(target=self._run, args=(order, body))
            server.worker.start()
            return 202

    def word(self, body: Record) -> int:
        """`stop` at any time: no further half hour is bought. The others answer the question that waits."""
        with self.server.lock:
            if not self.started:
                return 409
            if body == {"word": "stop"}:
                self._stop = True
                self.server.lock.notify_all()
                return 204
            key, word = body.get("key"), body.get("word")
            if (
                set(body) != {"key", "word"}
                or not isinstance(key, str)
                or not isinstance(word, str)
            ):
                return 400
            if not key.isascii():
                return 409
            if self._answered and hmac.compare_digest(key, self._answered[0]):
                return 204 if word == self._answered[1] else 409
            if (
                self._key is None
                or not hmac.compare_digest(key, self._key)
                or word not in self._words
            ):
                return 409
            if self._stop and word == "buy":
                return 409
            self._word, self._answered, self._key = word, (key, word), None
            if word == "buy":
                # From this answer on nobody may take the half hour for unbought.
                for row in self._rows:
                    if row["state"] == "claim":
                        row["state"] = "buying"
            # The question is gone from the status, so it is not answered twice.
            self._say()
            return 204

    def _say(self, state: str = "saving", **fields: object) -> None:
        """A new snapshot, so that one being sent is never changed. The server's lock is held."""
        halves = [dict(row) for row in self._rows]
        self.server.status = {"state": state, "protocol": 3, "halves": halves, **fields}
        self.server.lock.notify_all()

    def _set(self, row: Record, state: str, **fields: object) -> None:
        with self.server.lock:
            row.update(state=state, **fields)
            self._say()

    def _ask(
        self, words: tuple[str, ...], seconds: int, stoppable: bool, **fields: object
    ) -> str | None:
        """Says what waits and gives the answer, or nothing when none came."""
        with self.server.lock:
            if stoppable and self._stop:
                return None
            self._key, self._words, self._word = secrets.token_urlsafe(32), words, None
            self._say(key=self._key, **fields)
            self.server.lock.wait_for(
                lambda: self._word is not None or self.server.closing or (stoppable and self._stop),
                timeout=seconds,
            )
            self._key = None
            return self._word

    def _run(self, order: list[Half], job: Record) -> None:
        folder = self.server.root / "save"
        result: Record = {"state": "complete"}
        try:
            folder.mkdir(mode=0o700)
            client = self._enter(job)
            for half, row in zip(order, self._rows, strict=True):
                if self._stop or self.server.closing:
                    break
                self._half(client, half, row, folder)
        except (JobError, LiveBarnError) as failure:
            result = {"state": "failed", "error": failure.code}
        except OSError:
            result = {"state": "failed", "error": "storage"}
        except Exception:  # noqa: BLE001 - its words can name a file, a link or an address
            result = {"state": "failed", "error": "processing_failed"}
        finally:
            job.clear()
            detection.ended()
            with self.server.lock:
                self._pieces = []
                self._key = None
            shutil.rmtree(folder, ignore_errors=True)
            with self.server.lock:
                for row in self._rows:
                    # What was not stored goes with the folder.
                    if row["state"] in ("bought", "offered"):
                        row["state"] = "lost"
                    elif row["state"] == "buying":
                        row["state"] = "unsure"
                    elif row["state"] == "claim":
                        row["state"] = "due"
                extra = {k: v for k, v in result.items() if k != "state"}
                if self._stop:
                    extra["stopped"] = True
                self._say(result["state"], **extra)

    def _enter(self, job: Record) -> LiveBarn:
        """The one sign-in of the whole job."""
        email, password = job.pop("livebarnEmail"), job.pop("livebarnPassword")
        try:
            session = sign_in(email, password)
        except LiveBarnError as error:
            if error.step:
                print(f"livebarn_refused_{error.step}", file=sys.stderr)
            # Refused only when LiveBarn itself turned the password down. Anything else, a page that
            # is down or a token not issued, may be tried again.
            words = {"password": "sign_in_refused", "unanswered": "sign_in_unanswered"}
            raise JobError(words.get(error.step or "", "sign_in_failed")) from None
        return LiveBarn(session, limits=LIMITS)

    def _quote(self, client: LiveBarn, half: Half, row: Record, folder: Path) -> Quote | None:
        """What LiveBarn has of the half hour, or nothing when it cannot be bought. No money moves here."""
        try:
            quote = client.quote(
                half.venue, half.surface, *middle_of(half.at * 1000), view="pano"
            )
        except LiveBarnError as error:
            self._set(row, "skipped", error=error.code)
            # The others would fare no better.
            if error.code in ("unauthorized", "allowance_unknown"):
                raise
            return None
        sizes = quote.listed_bytes
        if len(quote.blocks) != 1 or not is_half_hour(quote.blocks[0], half.at * 1000):
            self._set(row, "skipped", error="clock")
        elif sizes is None or sizes[0] * 5 // 4 > LIMITS.file_bytes:
            self._set(row, "skipped", error="too_large")
        else:
            require(quote.affordable, "insufficient_allowance")
            # The half hour and its pieces lie beside each other for a while.
            need = (1 + len(half.films)) * sizes[0] * 5 // 4 + GIB
            require(shutil.disk_usage(folder).free >= need, "storage")
            return quote
        return None

    def _half(self, client: LiveBarn, half: Half, row: Record, folder: Path) -> None:
        quote = self._quote(client, half, row, folder)
        if quote is None:
            return
        raw, pieces = folder / "raw", folder / "pieces"
        # Both are made before the question, so that no purchase meets a disk that cannot take it.
        for made in (raw, pieces):
            made.mkdir(mode=0o700, exist_ok=True)
        with self.server.lock:
            row["state"] = "claim"
        word = self._ask(("buy", "skip"), CLAIM_SECONDS, True, remaining=quote.remaining_minutes)
        if word != "buy":
            stopped = self._stop
            self._set(row, "due" if word is None else "skipped")
            require(word is not None or stopped, "no_word")
            return
        offered = self._buy_and_cut(client, quote, half, row, raw, pieces)
        if offered is None:
            shutil.rmtree(pieces)
            return
        with self.server.lock:
            self._pieces = [path for path, _ in offered]
            row["state"] = "offered"
        word = self._ask(
            ("stored", "drop"), STORE_SECONDS, False, pieces=[piece for _, piece in offered]
        )
        with self.server.lock:
            self._pieces = []
        # Said first: a deletion that fails must not have the half hour bought again.
        if word == "stored":
            self._losses = 0
            self._set(row, "stored")
        shutil.rmtree(pieces)
        require(word is not None, "no_word")
        require(word == "stored", "dropped")

    def _buy_and_cut(
        self, client: LiveBarn, quote: Quote, half: Half, row: Record, raw: Path, pieces: Path
    ) -> list[tuple[Path, Record]] | None:
        """The only place where raw film exists. The folder is gone when this is left, however it is left."""
        try:
            try:
                (recording,) = client.download(
                    quote,
                    raw,
                    max_minutes=30,
                    charged=lambda minutes: self._set(row, "bought", minutes=minutes),
                )
            except LiveBarnError as error:
                if error.uncertain:
                    self._set(row, "unsure", error=error.code)
                    raise
                if error.charged_minutes:
                    self._set(row, "lost", minutes=error.charged_minutes, error=error.code)
                else:
                    self._set(row, "skipped", error=error.code)
                if error.code in OVER:
                    raise
                if error.charged_minutes:
                    self._losses += 1
                    require(self._losses < LOSSES, "lost_twice")
                return None
            made: list[tuple[Path, Record]] = []
            uncut = []
            for film in half.films:
                path = pieces / f"{film.start}.mp4"
                block = recording.block
                part = recording.filmed(
                    Block(
                        block.start_ms,
                        block.end_ms,
                        max(0, film.since * 1000 - block.start_ms),
                        min(block.end_ms, film.until * 1000) - block.start_ms,
                    )
                )
                try:
                    try:
                        begins, length = cut(recording.path, part, path)
                    except CutError:
                        # Once more, because the half hour is paid for and is deleted in any case.
                        begins, length = cut(recording.path, part, path)
                except CutError:
                    path.unlink(missing_ok=True)
                    uncut.append({"sheet": film.sheet, "start": film.start})
                    continue
                with path.open("rb") as file:
                    digest = hashlib.file_digest(file, "sha256").hexdigest()
                made.append(
                    (
                        path,
                        {
                            "film": {"sheet": film.sheet, "start": film.start},
                            "at": half.at,
                            "offset": round(
                                max(0.0, block.start_ms / 1000 + begins - film.since), 3
                            ),
                            "length": round(length, 3),
                            "bytes": path.stat().st_size,
                            "sha256": digest,
                        },
                    )
                )
            if uncut:
                with self.server.lock:
                    row["uncut"] = uncut
            if not made:
                # A cut that fails for every film may fail for the next half hour too, which costs money.
                self._set(row, "lost", error="cut_failed")
                raise JobError("cut_failed")
            return made
        finally:
            shutil.rmtree(raw, ignore_errors=True)
            require(not raw.exists(), "storage")

    def give(self, handler: BaseHTTPRequestHandler) -> None:
        """The one door for film: an offered piece, whole or one range of it."""
        match = re.fullmatch(r"/piece/([0-7])", handler.path)
        with self.server.lock:
            n = int(match[1]) if match else -1
            file = self._pieces[n].open("rb") if 0 <= n < len(self._pieces) else None
        if file is None:
            handler.send_error(404)
            return
        with file:
            size = file.seek(0, 2)
            first, last = 0, size - 1
            asked = re.fullmatch(
                r"bytes=([0-9]{1,12})-([0-9]{1,12})", handler.headers.get("Range", "")
            )
            if asked:
                first, last = int(asked[1]), min(int(asked[2]), last)
                if first > last:
                    handler.send_error(416)
                    return
            handler.send_response_only(206 if asked else 200)
            handler.send_header("Content-Length", str(last - first + 1))
            if asked:
                handler.send_header("Content-Range", f"bytes {first}-{last}/{size}")
            handler.send_header("Content-Type", "video/mp4")
            handler.send_header("Cache-Control", "no-store")
            handler.send_header("X-Hone-Program", self.server.program)
            handler.send_header("Connection", "close")
            handler.end_headers()
            file.seek(first)
            left = last - first + 1
            while left and (chunk := file.read(min(left, 256 * 1024))):
                handler.wfile.write(chunk)
                left -= len(chunk)
