"""A quote is a one-use capability, bound to the client that read the account."""

from __future__ import annotations

import json
import shutil
import subprocess
import tempfile
from collections.abc import Callable
from dataclasses import dataclass, replace
from fractions import Fraction
from pathlib import Path
from threading import Lock
from time import monotonic, sleep
from typing import TypeVar

from vision.confine import CODECS, confined

from .catalog import Location, Media, allowance, catalog_path, resolve, select
from .planning import (
    FEEDS,
    MINUTE,
    Block,
    Instant,
    LiveBarnError,
    Quote,
    Recording,
    View,
    plan_blocks,
)
from .transport import Limits, Session, Transport

# A nominal block boundary need not be a video frame boundary. This is
# acceptance slack for a short file, never credit for unrecorded time.
MAX_SHORTFALL_MS = 100
_T = TypeVar("_T")


@dataclass(frozen=True, slots=True)
class _Offer:
    quote: Quote
    location: Location
    windows: tuple[Block, ...]
    media: tuple[Media, ...]


def _verify(probe: str, path: Path, block: Block) -> None:
    """Reject truncated files before fetching another recording."""
    try:
        result = subprocess.run(
            confined(
                [
                    probe,
                    "-v",
                    "error",
                    "-protocol_whitelist",
                    "file",
                    "-f",
                    "mov",
                    "-enable_drefs",
                    "0",
                    "-use_absolute_path",
                    "0",
                    "-codec_whitelist",
                    CODECS,
                    "-max_alloc",
                    str(128 * 1024**2),
                    "-select_streams",
                    "v:0",
                    "-count_packets",
                    "-show_entries",
                    "stream=duration,time_base,duration_ts,nb_frames,nb_read_packets",
                    "-of",
                    "json",
                    str(path.absolute()),
                ]
            ),
            env={},
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            timeout=60,
            check=True,
        )
        stream = json.loads(result.stdout)["streams"][0]
        duration = 1000 * (
            int(stream["duration_ts"]) * Fraction(stream["time_base"])
            if "duration_ts" in stream
            else Fraction(stream["duration"])
        )
        packets = int(stream["nb_read_packets"])
        if (
            duration <= block.trim_start_ms
            or duration + MAX_SHORTFALL_MS < block.trim_end_ms
            or abs(duration - (block.end_ms - block.start_ms)) > 1000
            or packets <= 0
            or int(stream.get("nb_frames", packets)) != packets
        ):
            raise LiveBarnError("incomplete")
    except (
        OSError,
        subprocess.SubprocessError,
        ValueError,
        KeyError,
        IndexError,
        TypeError,
        ArithmeticError,
    ):
        raise LiveBarnError("incomplete") from None


class LiveBarn:
    """Use one client per authorized job. The caller owns the cross-job reservation."""

    def __init__(self, session: Session, *, limits: Limits = Limits()):
        self._http = Transport(session)
        self._limits = limits
        # The last download's debit, also after a stop that is no LiveBarnError.
        self.charged_minutes = 0
        self.uncertain = False
        self._pending: _Offer | None = None
        self._lock = Lock()

    def _remaining(self) -> int:
        try:
            data = self._http.api("/user/getAccount")
        except LiveBarnError as error:
            error.step = "account"
            raise
        return allowance(data)

    def _patiently(self, read: Callable[[], _T], until: float | None = None) -> _T:
        """Read again after each wait this caller allows. Never for a charge."""
        for wait in self._limits.waits:
            try:
                return read()
            except LiveBarnError as error:
                if error.code not in ("unavailable", "incomplete"):
                    raise
                if until is not None and monotonic() + wait >= until:
                    raise
            sleep(wait)
        return read()

    def _media(
        self, location: Location, view: View, windows: tuple[Block, ...]
    ) -> tuple[Media, ...]:
        feed = FEEDS[view]
        data = self._http.api(catalog_path(location, feed, windows))
        return select(data, location, feed, windows)

    def quote(
        self,
        venue: str | int,
        surface: str | int,
        start: Instant,
        end: Instant,
        view: View = "auto",
        *,
        lead_seconds: int = 0,
        tail_seconds: int = 0,
    ) -> Quote:
        """Only read venue, account and availability metadata. No download links."""
        with self._lock:
            self._pending = None
            if view not in ("auto", "pano"):
                raise LiveBarnError("unsupported")
            windows = plan_blocks(start, end, lead_seconds=lead_seconds, tail_seconds=tail_seconds)
            location = resolve(self._http.api("/staticdata/venues"), venue, surface)
            remaining = self._remaining()
            media = self._media(location, view, windows)
            quote = Quote(
                venue_id=location.venue_id,
                surface_id=location.surface_id,
                view=view,
                blocks=tuple(m.block for m in media),
                remaining_minutes=remaining,
                game_start_ms=windows[0].start_ms + windows[0].trim_start_ms + lead_seconds * 1000,
                game_end_ms=windows[-1].start_ms + windows[-1].trim_end_ms - tail_seconds * 1000,
                bit_rate=location.bit_rate,
            )
            self._pending = _Offer(quote, location, windows, media)
            return quote

    def download(
        self,
        quote: Quote,
        directory: Path | str,
        *,
        max_minutes: int,
        max_bytes: int | None = None,
        each: Callable[[Recording], None] | None = None,
        wanted: Callable[[], bool] | None = None,
        skip: int = 0,
        charged: Callable[[int], None] | None = None,
    ) -> tuple[Recording, ...]:
        """Spend a reserved allowance once. Return files only after the whole run verifies.

        `each` is told of every file as soon as it has verified, and must not block. A file
        it has had stays on the disk if a later one fails. Nothing more is bought once
        `wanted` says no. The first `skip` half hours of the quote are here already: they
        are neither asked for nor paid, and not among the files returned.
        `charged` is told each debit as soon as it is confirmed, before any of the file is loaded.
        """
        with self._lock:
            self.charged_minutes = 0
            self.uncertain = False
            offer = self._pending
            if offer is None or quote is not offer.quote:
                raise LiveBarnError("stale_quote")
            self._pending = None
            if type(skip) is not int or not 0 <= skip < len(quote.blocks):
                raise LiveBarnError("incomplete")
            required = (len(quote.blocks) - skip) * 30
            if (
                type(max_minutes) is not int
                or required > max_minutes
                or required > quote.remaining_minutes
            ):
                raise LiveBarnError("insufficient_allowance")
            if max_bytes is None:
                max_bytes = self._limits.total_bytes
            if type(max_bytes) is not int or not 0 < max_bytes <= self._limits.total_bytes:
                raise LiveBarnError("too_large")
            probe = shutil.which("ffprobe")
            if not probe:
                raise LiveBarnError("unsupported")
            # LiveBarn names a recording anew in every answer. The same half hours are the same
            # recordings, and the names of this answer are the ones to ask with.
            media = self._media(offer.location, quote.view, offer.windows)
            if tuple(m.block for m in media) != quote.blocks:
                raise LiveBarnError("stale_quote")
            offer = replace(offer, media=media[skip:])
            if not isinstance(directory, (Path, str)) or not directory:
                raise LiveBarnError("storage")
            try:
                folder = Path(tempfile.mkdtemp(prefix="livebarn-", dir=directory))
            except (OSError, TypeError, ValueError):
                raise LiveBarnError("storage") from None
            handed: list[Recording] = []

            def hand(item: Recording) -> None:
                if each is not None:
                    handed.append(item)
                    each(item)

            try:
                return self._transfer(offer, folder, probe, max_bytes, hand, wanted, charged)
            except BaseException:
                if not handed:
                    shutil.rmtree(folder, ignore_errors=True)
                raise

    def _transfer(
        self,
        offer: _Offer,
        folder: Path,
        probe: str,
        remaining_bytes: int,
        hand: Callable[[Recording], None],
        wanted: Callable[[], bool] | None,
        charged: Callable[[int], None] | None,
    ) -> tuple[Recording, ...]:
        feed = FEEDS[offer.quote.view]
        files: list[Recording] = []
        try:
            if self._remaining() < len(offer.media) * 30:
                raise LiveBarnError("insufficient_allowance")
            # Verify every download option first, before charging for the first
            # file. Watch renews its links once per minute while the dialog is open.
            paths = [f"/media/download/mediaid/{m.media_id}/feedmodeid/{feed}" for m in offer.media]
            links = [(monotonic(), self._http.link(path)) for path in paths]
            if len({link for _, link in links}) != len(links):
                raise LiveBarnError("ambiguous_media")
            for index, item in enumerate(offer.media):
                if remaining_bytes <= 0:
                    raise LiveBarnError("too_large")
                if wanted is not None and not wanted():
                    raise LiveBarnError("unavailable")
                remaining = self._remaining()
                if remaining < (len(offer.media) - index) * 30:
                    raise LiveBarnError("insufficient_allowance")
                path = paths[index]
                issued, link = links[index]
                if monotonic() - issued >= 45:
                    link = self._http.link(path)
                    if any(other == link and i != index for i, (_, other) in enumerate(links)):
                        raise LiveBarnError("ambiguous_media")
                    links[index] = (issued, link)
                target = folder / f"{index + 1}.mp4"
                with target.open("xb") as file:
                    target.chmod(0o600)
                    # Watch GETs the download link and PUTs the same resource
                    # on selection. Confirm the debit before consuming any bytes.
                    self.uncertain = True
                    self._http.api(path, charge=True)
                    debit = remaining - self._patiently(self._remaining)
                    duration = item.block.end_ms - item.block.start_ms
                    # A listed half hour is 29.99 or 30.01 minutes long, and LiveBarn may round
                    # either way.
                    if not duration // MINUTE <= debit <= (duration + MINUTE - 1) // MINUTE:
                        raise LiveBarnError("charge_unconfirmed")
                    self.charged_minutes += debit
                    self.uncertain = False
                    if charged:
                        charged(debit)
                    unread = [link]
                    total = self._limits.paid_seconds
                    until = None if total is None else monotonic() + total

                    def fetch() -> tuple[int, str]:
                        file.seek(0)
                        file.truncate()
                        current = unread.pop() if unread else self._http.link(path)
                        limits = self._limits
                        if until is not None:
                            left = max(0, int(until - monotonic()))
                            limits = replace(limits, file_seconds=left)
                        return self._http.save(current, file, remaining_bytes, limits)

                    size, digest = self._patiently(fetch, until)
                remaining_bytes -= size
                if any(previous.sha256 == digest for previous in files):
                    raise LiveBarnError("ambiguous_media")
                _verify(probe, target, item.block)
                files.append(Recording(target, item.block, size, digest, debit))
                hand(files[-1])
        except OSError:
            error = LiveBarnError("storage")
        except LiveBarnError as failure:
            error = failure
        else:
            return tuple(files)
        error.charged_minutes = self.charged_minutes
        error.uncertain = self.uncertain
        raise error from None
