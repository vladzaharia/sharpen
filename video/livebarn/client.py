"""A quote is a one-use capability, bound to the client that read the account."""

from __future__ import annotations

import hashlib
import json
import shutil
import subprocess
import tempfile
from collections.abc import Callable
from dataclasses import dataclass, replace
from fractions import Fraction
from functools import partial
from itertools import pairwise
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


def _verify(
    probe: str, path: Path, block: Block, shortfall: int = MAX_SHORTFALL_MS
) -> tuple[int, int]:
    """Reject truncated files before fetching another recording.

    Returns the film's length in milliseconds and the ticks a second its clock counts, or 0."""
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
            or duration + shortfall < block.trim_end_ms
            or abs(duration - (block.end_ms - block.start_ms)) > 1000
            or packets <= 0
            or int(stream.get("nb_frames", packets)) != packets
        ):
            raise LiveBarnError("incomplete")
        clock = Fraction(stream["time_base"]).denominator if "time_base" in stream else 0
        return int(duration), clock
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


def _copy(tool: str, inputs: list[str], target: Path, options: tuple[str, ...] = ()) -> None:
    """Copy the pictures of one local input into a new file. No picture is encoded."""
    try:
        subprocess.run(
            confined(
                [tool, "-v", "error", "-protocol_whitelist", "file", "-codec_whitelist", CODECS,
                 "-max_alloc", str(128 * 1024**2), *inputs, "-map", "0:v:0", "-c", "copy",
                 "-map_metadata", "-1", *options, str(target.absolute())]
            ),
            env={},
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=900,
            check=True,
        )
    except (OSError, subprocess.SubprocessError):
        raise LiveBarnError("storage") from None


def _join(
    tool: str, parts: list[tuple[Path, Block]], target: Path, clocks: tuple[int, ...] = ()
) -> None:
    """One file for a half hour whose camera restarted. Each part begins at its own time in it,
    so the hole stays a hole and nothing after it moves. No picture is encoded."""
    # A join takes every file's ticks for the first one's: all must count alike, as the finest does.
    finest = max(clocks, default=0)
    for i, clock in enumerate(clocks):
        if clock != finest:
            path, block = parts[i]
            alike = path.with_suffix(".alike.mp4")
            _copy(
                tool,
                ["-f", "mov", "-i", str(path.absolute())],
                alike,
                ("-video_track_timescale", str(finest)),
            )
            alike.replace(path)
    lines = ["ffconcat version 1.0"]
    for i, (path, block) in enumerate(parts):
        lines.append(f"file {path.name}")
        if i + 1 < len(parts):
            lines.append(f"duration {(parts[i + 1][1].start_ms - block.start_ms) / 1000:.3f}")
    names = target.with_suffix(".ffconcat")
    names.write_text("\n".join(lines) + "\n")
    _copy(
        tool,
        ["-format_whitelist", "concat,mov,mp4,m4a,3gp,3g2,mj2", "-f", "concat", "-safe", "1",
         "-i", str(names.absolute())],
        target,
    )  # fmt: skip
    target.chmod(0o600)
    names.unlink()
    for path, _ in parts:
        path.unlink()


class LiveBarn:
    """Use one client per authorized job. The caller owns the cross-job reservation."""

    def __init__(self, session: Session, *, limits: Limits = Limits()):
        self._http = Transport(session)
        self._limits = limits
        # The last download's debit, also after a stop that is no LiveBarnError.
        self.charged_minutes = 0
        self.uncertain = False
        self.parted = (0, 0)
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
                holes=tuple(
                    tuple(
                        (stop.end_ms - m.block.start_ms, again.start_ms - m.block.start_ms)
                        for (stop, _), (again, _) in pairwise(m.parts)
                    )
                    for m in media
                ),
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
        `charged` is told what a half hour cost as soon as all of it is confirmed, before the last
        of it is loaded. A half hour in parts is paid part by part and comes as one file.
        """
        with self._lock:
            self.charged_minutes = 0
            self.uncertain = False
            self.parted = (0, 0)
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
            # Only parts are joined.
            if any(len(m.parts) > 1 for m in offer.media) and not shutil.which("ffmpeg"):
                raise LiveBarnError("unsupported")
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

    def _load(self, path: str, link: str, file, remaining_bytes: int) -> tuple[int, str]:
        """A paid file, tried again as long as this caller allows."""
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

        return self._patiently(fetch, until)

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
            paths = [
                f"/media/download/mediaid/{key}/feedmodeid/{feed}"
                for m in offer.media
                for _, key in m.parts
            ]
            links = [(monotonic(), self._http.link(path)) for path in paths]
            if len({link for _, link in links}) != len(links):
                raise LiveBarnError("ambiguous_media")
            number = 0
            digests: set[str] = set()
            for index, item in enumerate(offer.media):
                if remaining_bytes <= 0:
                    raise LiveBarnError("too_large")
                if wanted is not None and not wanted():
                    raise LiveBarnError("unavailable")
                whole = folder / f"{index + 1}.mp4"
                loaded: list[tuple[Path, Block]] = []
                size = cost = 0
                clocks: list[int] = []
                holes: list[tuple[int, int]] = []
                filmed = stopped = 0  # Of the parts loaded: their time, and where the last ends.
                for part, (block, _) in enumerate(item.parts):
                    # Between two paid parts a lost connection would waste the first: ask again.
                    read = self._patiently if part else (lambda ask: ask())
                    # Nothing more is paid for which there is no room, at the size of what came.
                    if part and remaining_bytes < max(
                        1, size * (block.end_ms - block.start_ms) // filmed
                    ):
                        raise LiveBarnError("too_large")
                    remaining = read(self._remaining)
                    if remaining < (len(offer.media) - index) * 30 - cost:
                        raise LiveBarnError("insufficient_allowance")
                    path = paths[number]
                    issued, link = links[number]
                    if monotonic() - issued >= 45:
                        link = read(partial(self._http.link, path))
                        if any(other == link and i != number for i, (_, other) in enumerate(links)):
                            raise LiveBarnError("ambiguous_media")
                        links[number] = (issued, link)
                    number += 1
                    target = whole if len(item.parts) == 1 else folder / f"{index + 1}-{part}.mp4"
                    with target.open("xb") as file:
                        target.chmod(0o600)
                        # Watch GETs the download link and PUTs the same resource
                        # on selection. Confirm the debit before consuming any bytes.
                        self.uncertain = True
                        self._http.api(path, charge=True)
                        debit = remaining - self._patiently(self._remaining)
                        duration = block.end_ms - block.start_ms
                        # A listed half hour is 29.99 or 30.01 minutes long, and LiveBarn may
                        # round either way.
                        if not duration // MINUTE <= debit <= (duration + MINUTE - 1) // MINUTE:
                            raise LiveBarnError("charge_unconfirmed")
                        self.charged_minutes += debit
                        if len(item.parts) > 1:
                            halves, theirs = self.parted
                            # Counted once, at its first paid minute.
                            self.parted = (halves + (not cost and debit > 0), theirs + debit)
                        cost += debit
                        self.uncertain = False
                        if charged and part + 1 == len(item.parts):
                            charged(cost)
                        got, digest = self._load(path, link, file, remaining_bytes)
                    remaining_bytes -= got
                    size += got
                    if digest in digests:
                        raise LiveBarnError("ambiguous_media")
                    digests.add(digest)
                    # One file is checked for the time asked of it, a part for all but a second.
                    if len(item.parts) == 1:
                        _verify(probe, target, item.block)
                    else:
                        length, clock = _verify(probe, target, block, 1000)
                        clocks.append(clock)
                        since = block.start_ms - item.block.start_ms
                        if part:
                            holes.append((stopped, since))
                        stopped = since + min(length, block.end_ms - block.start_ms)
                        filmed += block.end_ms - block.start_ms
                    loaded.append((target, block))
                if len(loaded) > 1:
                    _join(shutil.which("ffmpeg"), loaded, whole, tuple(clocks))
                    _verify(probe, whole, item.block)
                    with whole.open("rb") as file:
                        digest = hashlib.file_digest(file, "sha256").hexdigest()
                    size = whole.stat().st_size
                files.append(Recording(whole, item.block, size, digest, cost, tuple(holes)))
                hand(files[-1])
        except OSError:
            error = LiveBarnError("storage")
        except LiveBarnError as failure:
            error = failure
        else:
            return tuple(files)
        error.charged_minutes = self.charged_minutes
        error.uncertain = self.uncertain
        error.parted = self.parted
        raise error from None
