"""Validate LiveBarn's catalog, account and VOD metadata without opening a stream."""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from itertools import pairwise
from urllib.parse import urlsplit

from .planning import (
    EPOCH,
    HALF_HOUR,
    MAX_BLOCKS,
    OVERRUN,
    Block,
    LiveBarnError,
    milliseconds,
    zone,
)

Row = dict[str, object]


def _rows(data: object) -> list[Row]:
    if not isinstance(data, list) or not all(isinstance(item, dict) for item in data):
        raise LiveBarnError("invalid_response")
    return data


def _name(value: object) -> str:
    return " ".join(value.split()).casefold() if isinstance(value, str) else ""


def _match(rows: list[Row], selector: str | int) -> tuple[int, Row]:
    if type(selector) is int and selector > 0:
        matches = [row for row in rows if row.get("id") == selector]
    elif isinstance(selector, str) and len(selector) <= 256 and _name(selector):
        key = _name(selector)
        matches = [row for row in rows if _name(row.get("name")) == key]
    else:
        raise LiveBarnError("invalid_location")
    if not matches:
        raise LiveBarnError("location_not_found")
    if len(matches) != 1:
        raise LiveBarnError("ambiguous_location")
    match = matches[0]
    key_id = match.get("id")
    if type(key_id) is not int or key_id <= 0:
        raise LiveBarnError("invalid_response")
    if match.get("deleted") or match.get("comingSoon"):
        raise LiveBarnError("restricted")
    return key_id, match


@dataclass(frozen=True, slots=True)
class Location:
    venue_id: int
    surface_id: int
    time_zone: str
    bit_rate: int | None = None


def _bit_rate(sheet: Row) -> int | None:
    """The largest listed picture. It only gives a size, so a strange list is no error."""
    listed = sheet.get("renditions")
    if not isinstance(listed, list):
        return None
    rates = [row.get("bitrate") for row in listed if isinstance(row, dict)]
    return max((r for r in rates if type(r) is int and 100_000 <= r <= 100_000_000), default=None)


def resolve(data: object, venue: str | int, surface: str | int) -> Location:
    venue_id, rink = _match(_rows(data), venue)
    surface_id, sheet = _match(_rows(rink.get("surfaces")), surface)
    if sheet.get("venueId", venue_id) != venue_id:
        raise LiveBarnError("invalid_location")
    tz = rink.get("zoneIds")
    if not isinstance(tz, dict) or not isinstance(tz.get("name"), str):
        raise LiveBarnError("unsupported")
    return Location(venue_id, surface_id, zone(tz["name"]).key, _bit_rate(sheet))


def allowance(data: object) -> int:
    if not isinstance(data, dict):
        raise LiveBarnError("allowance_unknown")
    plan, usage = data.get("downloadProfileType"), data.get("downloadProfile")
    if not isinstance(plan, dict) or not isinstance(usage, dict):
        raise LiveBarnError("allowance_unknown")
    name = plan.get("name")
    if (
        not isinstance(name, str)
        or not re.search(r"\bPremium\b", name, re.IGNORECASE)
        or plan.get("deleted")
        or usage.get("active", True) is not True
    ):
        raise LiveBarnError("unsupported")
    total, used = plan.get("minutes"), usage.get("used")
    if type(total) is not int or type(used) is not int or not 0 <= used <= total:
        raise LiveBarnError("allowance_unknown")
    return total - used


def catalog_path(location: Location, feed: int, windows: tuple[Block, ...]) -> str:
    # This endpoint takes venue-local minutes. Include neighboring records for
    # clock skew and both occurrences of a repeated hour. Filter by instant below.
    tz = zone(location.time_zone)

    def local(ms: int, direction: int) -> str:
        for margin in range(2, 7):
            boundary = EPOCH + timedelta(milliseconds=ms + direction * margin * HALF_HOUR)
            wall = boundary.astimezone(tz)
            if wall.replace(fold=0).utcoffset() == wall.replace(fold=1).utcoffset():
                return wall.strftime("%Y-%m-%dT%H:%M")
        raise LiveBarnError("invalid_interval")

    start = local(windows[0].start_ms, -1)
    end = local(windows[-1].end_ms, 1)
    return (
        f"/media/surfaceid/{location.surface_id}/feedmodeid/{feed}/begindate/{start}/enddate/{end}"
    )


def _start(value: object, tz: str) -> int:
    if not isinstance(value, str):
        raise LiveBarnError("invalid_response")
    timestamp, bracket, region = value.partition("[")
    if bracket and region != f"{tz}]":
        raise LiveBarnError("invalid_response")
    start = milliseconds(timestamp, tz)
    if bracket:
        local = (EPOCH + timedelta(milliseconds=start)).astimezone(zone(tz))
        if local.replace(tzinfo=None) != datetime.fromisoformat(timestamp).replace(tzinfo=None):
            raise LiveBarnError("invalid_response")
    return start


def _media_id(row: Row) -> str:
    # Watch extracts the opaque media ID after "amlst:" for its Download action.
    # Never follow, retain or pass the playback URL or its query to the download.
    url = row.get("url")
    if not isinstance(url, str):
        raise LiveBarnError("unsupported")
    try:
        leaf = urlsplit(url).path.rsplit("/", 1)[-1]
    except ValueError:
        raise LiveBarnError("invalid_response") from None
    match = re.fullmatch(r"amlst:([A-Za-z0-9_-]{1,512})", leaf)
    if not match:
        raise LiveBarnError("unsupported")
    return match[1]


@dataclass(frozen=True, slots=True)
class Media:
    block: Block
    media_id: str = field(repr=False)


def select(
    data: object, location: Location, feed: int, windows: tuple[Block, ...]
) -> tuple[Media, ...]:
    begin = windows[0].start_ms + windows[0].trim_start_ms
    finish = windows[-1].start_ms + windows[-1].trim_end_ms
    candidates = []
    for row in _rows(data):
        if row.get("feedModeId") != feed:
            continue
        if (
            row.get("surfaceId", location.surface_id) != location.surface_id
            or row.get("venueId", location.venue_id) != location.venue_id
        ):
            raise LiveBarnError("invalid_location")
        start = _start(row.get("beginDate"), location.time_zone)
        duration = row.get("duration")
        if type(duration) is not int or duration <= 0:
            raise LiveBarnError("unsupported")
        end = start + duration
        # The list also has the evening's others. What is odd about them is no matter here.
        if start >= finish or end <= begin:
            continue
        if duration > HALF_HOUR + OVERRUN:
            raise LiveBarnError("unsupported")
        if (
            any(
                row.get(key) is not None and row[key] is not False
                for key in ("privateSession", "blackOut", "deleted")
            )
            or row.get("downloadable", True) is not True
        ):
            raise LiveBarnError("restricted")
        candidates.append((start, end, _media_id(row)))

    candidates.sort()
    if len({key for _, _, key in candidates}) != len(candidates):
        raise LiveBarnError("ambiguous_media")
    for (start, end, _), (following, stop, _) in pairwise(candidates):
        # Allow adjacent clock skew. Two competing versions of a clip are
        # ambiguous even if the requested cut is only a few seconds long.
        if start == following or stop <= end or end - following > 30_000:
            raise LiveBarnError("ambiguous_media")

    cursor = begin
    result: list[Media] = []
    for index, (start, end, media_id) in enumerate(candidates):
        if start > cursor:
            raise LiveBarnError("incomplete")
        if index + 1 < len(candidates) and candidates[index + 1][0] <= begin:
            # An earlier file overruns the boundary but adds no unique time.
            continue
        stop = min(end, finish)
        result.append(Media(Block(start, end, cursor - start, stop - start), media_id))
        cursor = stop
        if cursor == finish:
            break
    if cursor != finish:
        # The list ends early: the rest of the game is not there yet. A hole before a later
        # recording is raised above, and stays one.
        raise LiveBarnError("not_ready")
    if len(result) > MAX_BLOCKS:
        raise LiveBarnError("unsupported")
    return tuple(result)
