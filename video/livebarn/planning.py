"""The caller supplies instants, or unambiguous Pacific wall times."""

from __future__ import annotations

import re
from dataclasses import dataclass, replace
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Literal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

Instant = datetime | str | int
View = Literal["auto", "pano"]
FEEDS = {"auto": 5, "pano": 4}
PACIFIC = "America/Los_Angeles"
EPOCH = datetime(1970, 1, 1, tzinfo=UTC)
MINUTE = 60_000
HALF_HOUR = 30 * MINUTE
# The cameras' clocks run by themselves. Of 26 evenings at six sheets (November 29 to December 20, 2026) every
# half hour began 4 to 15 seconds before the full one, and the longest was 5.4 seconds over.
OVERRUN = 30_000
MAX_BLOCKS = 12
# A camera that restarts leaves a hole in its half hour, which is then two or three recordings.
MAX_HOLE = MINUTE
MAX_PARTS = 3
# LiveBarn may round each part's minutes up.
MOST_MINUTES = 31

ErrorCode = Literal[
    "invalid_interval",
    "invalid_location",
    "ambiguous_location",
    "location_not_found",
    "unsupported",
    "unauthorized",
    # LiveBarn itself said wrong login or blocked: nobody signs in again today.
    "sign_in_refused",
    # The password went out and nothing said yes or no. Only a few of these a day.
    "sign_in_unanswered",
    "restricted",
    "allowance_unknown",
    "insufficient_allowance",
    "incomplete",
    "not_ready",
    "ambiguous_media",
    "stale_quote",
    "unsafe_url",
    "too_large",
    "invalid_response",
    "unavailable",
    "storage",
    "charge_unconfirmed",
]


# Where LiveBarn stopped letting us in. For the container log, beside the code.
Step = Literal["sign_in_page", "password", "unanswered", "token", "account"]


class LiveBarnError(Exception):
    """Only fixed codes, steps and counts may cross the container boundary."""

    def __init__(self, code: ErrorCode):
        super().__init__(code)
        self.code = code
        self.step: Step | None = None
        self.charged_minutes = 0
        self.uncertain = False
        # Of the charge, the half hours bought in parts, and what those cost.
        self.parted = (0, 0)


@dataclass(frozen=True, slots=True)
class Block:
    """Half-open UTC source interval and relative in/out points, in milliseconds."""

    start_ms: int
    end_ms: int
    trim_start_ms: int
    trim_end_ms: int


@dataclass(frozen=True, slots=True)
class Quote:
    venue_id: int
    surface_id: int
    view: View
    blocks: tuple[Block, ...]
    remaining_minutes: int
    game_start_ms: int
    game_end_ms: int
    # What LiveBarn lists for this sheet, in bits a second.
    bit_rate: int | None = None
    # For each block, where a restarted camera left nothing, as `Recording.holes` has it.
    holes: tuple[tuple[tuple[int, int], ...], ...] = ()

    @property
    def listed_bytes(self) -> tuple[int, ...] | None:
        """About how large each half hour is."""
        if self.bit_rate is None:
            return None
        return tuple((b.end_ms - b.start_ms) * self.bit_rate // 8000 for b in self.blocks)

    @property
    def required_minutes(self) -> int:
        # Keep a full half hour reserved even for a shortened source file.
        return len(self.blocks) * 30

    @property
    def affordable(self) -> bool:
        return self.remaining_minutes >= self.required_minutes


@dataclass(frozen=True, slots=True)
class Recording:
    path: Path
    block: Block
    byte_count: int
    sha256: str
    charged_minutes: int
    # Where a restarted camera left nothing, from and to, in milliseconds after the block's start.
    holes: tuple[tuple[int, int], ...] = ()

    def filmed(self, block: Block) -> Block:
        return filmed(block, self.holes)


def filmed(block: Block, holes: tuple[tuple[int, int], ...]) -> Block:
    """A cut of a recording with no edge in a hole: it ends where the film stops and begins
    where it goes on."""
    first, last = block.trim_start_ms, block.trim_end_ms
    for stop, again in holes:
        if stop <= first < again:
            first = again
        if stop < last <= again:
            last = stop
    return replace(block, trim_start_ms=first, trim_end_ms=last)


def zone(name: str) -> ZoneInfo:
    try:
        return ZoneInfo(name)
    except (ZoneInfoNotFoundError, ValueError, TypeError, OSError):
        raise LiveBarnError("unsupported") from None


def _local(value: datetime, tz: ZoneInfo) -> datetime:
    # Neither fold round-trips across a gap. Both do at a repeated wall time.
    matches = set()
    for fold in (0, 1):
        instant = value.replace(tzinfo=tz, fold=fold).astimezone(UTC)
        if instant.astimezone(tz).replace(tzinfo=None) == value:
            matches.add(instant)
    if len(matches) != 1:
        raise LiveBarnError("invalid_interval")
    return matches.pop()


def milliseconds(value: Instant, zone_name: str = PACIFIC) -> int:
    try:
        if type(value) is int:
            # A bounded conversion also rules out invalid epoch units and overflows.
            instant = EPOCH + timedelta(milliseconds=value)
        else:
            if isinstance(value, str):
                if not re.fullmatch(
                    r"\d{4}-\d\d-\d\d[T ]\d\d:\d\d(?::\d\d(?:\.\d{1,6})?)?"
                    r"(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)?",
                    value,
                ):
                    raise ValueError
                value = datetime.fromisoformat(value)
            if not isinstance(value, datetime) or value.microsecond % 1000:
                raise ValueError
            if value.tzinfo is None:
                instant = _local(value, zone(zone_name))
            else:
                instant = value.astimezone(UTC)
                if instant.astimezone(value.tzinfo).replace(tzinfo=None) != value.replace(
                    tzinfo=None
                ):
                    raise ValueError
        if not 2000 <= instant.year <= 2099:
            raise ValueError
        return (instant - EPOCH) // timedelta(milliseconds=1)
    except (TypeError, ValueError, OverflowError):
        raise LiveBarnError("invalid_interval") from None


def middle_of(start_ms: int) -> tuple[int, int]:
    """The part of a half hour that lies in one recording, however far off its camera's clock may be."""
    return start_ms + OVERRUN, start_ms + HALF_HOUR - OVERRUN


def is_half_hour(block: Block, start_ms: int) -> bool:
    """Whether a recording is the one of this half hour."""
    return abs(block.start_ms - start_ms) <= OVERRUN


def plan_blocks(
    start: Instant, end: Instant, *, lead_seconds: int = 0, tail_seconds: int = 0
) -> tuple[Block, ...]:
    """Plan the requested coverage, including any explicitly funded padding."""
    begin, finish = milliseconds(start), milliseconds(end)
    if finish <= begin or any(
        type(s) is not int or not 0 <= s <= 1800 for s in (lead_seconds, tail_seconds)
    ):
        raise LiveBarnError("invalid_interval")
    begin -= lead_seconds * 1000
    finish += tail_seconds * 1000
    starts = range(begin - begin % HALF_HOUR, finish, HALF_HOUR)
    if len(starts) > MAX_BLOCKS:
        raise LiveBarnError("invalid_interval")
    return tuple(
        Block(t, t + HALF_HOUR, max(0, begin - t), min(HALF_HOUR, finish - t)) for t in starts
    )
