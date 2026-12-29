"""Validate the private job envelope before any recording or model charge."""

from __future__ import annotations

import json
import math
import re
from itertools import pairwise
from typing import Any, NamedTuple

from reviewer.contract import Record, Scope, integer, settings, topics
from reviewer.frames import numeric
from reviewer.providers import OPENAI_LIMIT, VERIFICATION_LIMIT
from reviewer.screen_providers import limits
from vision import MAX_INPUTS
from vision.record.asked import MOST
from vision.record.form import MAX_ID, MAX_PATHS, Head, check_head

NAME = re.compile(r"[a-zA-Z0-9_-]{1,80}")
EXTRA = 40
VISION_FIELDS = {
    "kind",
    "level",
    "expectedSide",
    "numbers",
    "jerseyColors",
    "maxClips",
    "openIce",
    "advice",
}
REVIEW_FIELDS = VISION_FIELDS | {"openaiMicros"}
JOB_FIELDS = REVIEW_FIELDS | {
    "screenWindows",
    "profile",
    "archiveFirst",
    "windowSeconds",
    "passOver",
    "startsAt",
    "endsAt",
    "feeds",
    "recording",
    "saved",
    "footageMinutes",
    "downloads",
    "upgrade",
    "recordOnly",
    "again",
    "sheets",
    "whole",
    "keep",
    "weights",
    "rink",
    "livebarnEmail",
    "livebarnPassword",
}


class JobError(Exception):
    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


def require(condition: object, code: str = "invalid_job") -> None:
    if not condition:
        raise JobError(code)


def decode(body: bytes) -> Record:
    def unique(items: list[tuple[str, Any]]) -> Record:
        row = dict(items)
        require(len(row) == len(items), "invalid_json")
        return row

    try:
        result = json.loads(body.decode("utf-8"), object_pairs_hook=unique)
    except (ValueError, RecursionError):
        raise JobError("invalid_json") from None
    if not isinstance(result, dict):
        raise JobError("invalid_json")
    return result


# The bodies' job, as `src/team/coaching/record/body-work.ts` asks for it. The replay's limits are
# those of `replay-format.ts`, and `test/fixtures/bodies/calls.json` holds both sides to them.
SHEET_MOST = {"skaters": 30, "goalies": 4}  # Numbers of one team on a game sheet.
ORDER_BYTES = 512 * 1024
FILM_BYTES = 64 * 1024**2
RINK_BYTES = 16 * 1024  # A kept map has about three. A longer one is none.
MAP_BYTES = 512 * 1024
MAX_PIECES = 1024
MAX_SECONDS = 14400
PIECE_SECONDS = 20.1


class Order(NamedTuple):
    head: Head
    pieces: list[tuple[int, float]]  # Which piece, and where in the film it begins.
    closed: frozenset[int]
    rink: str = ""  # The kept map, where the record's rink was drawn from a film.


def _number(value: object, most: float) -> bool:
    return type(value) in (int, float) and math.isfinite(value) and 0 <= value <= most


def bodies_order(data: Record) -> Order:
    require(data.keys() - {"lens", "view", "rink"} == {"head", "pieces", "closed"})
    pieces, closed, rink = data["pieces"], data["closed"], data.get("rink", "")
    require(isinstance(rink, str) and len(rink) <= RINK_BYTES)
    # The degrees a lensed picture spans where not 180 by 90. Its people are cut by the
    # map's boxes, which are on the canvas: nothing here turns a pixel into an angle.
    if "view" in data:
        view = data["view"]
        require("lens" in data and isinstance(view, list) and len(view) == 2)
        require(all(_number(v, m) and v > 0 for v, m in zip(view, (180, 90), strict=True)))
    try:
        head = check_head(data["head"])
    except ValueError:
        raise JobError("invalid_job") from None
    require({"paths", "places"} <= head["parts"].keys())
    require(isinstance(pieces, list) and 0 < len(pieces) <= MAX_PIECES)
    before = -1
    for piece in pieces:
        require(isinstance(piece, dict) and piece.keys() == {"n", "start", "seconds"})
        n = piece["n"]
        require(integer(n, MAX_PIECES - 1) and n > before)
        require(_number(piece["start"], MAX_SECONDS) and _number(piece["seconds"], PIECE_SECONDS))
        before = n
    require(isinstance(closed, list) and len(closed) <= MAX_PATHS)
    require(all(integer(ident, MAX_ID) for ident in closed))
    return Order(head, [(p["n"], p["start"]) for p in pieces], frozenset(closed), rink)


def own_replay(job: Record) -> bool:
    kind = job.get("kind")
    return job.get("level") == "own" and (
        kind in ("game", "playoff", "scrimmage")
        or (kind == "practice" and job.get("openIce") is True)
    )


def _again(job: Record, seconds: int) -> None:
    """A stored replay read again: `saved` is its pieces, in their order."""
    again = job["again"]
    require(
        job.get("recordOnly") is True
        and "saved" in job
        and isinstance(again, dict)
        and again.keys() == {"make", "scouting"}
        and isinstance(again["make"], str)
        and re.fullmatch(r"[0-9a-f]{12}", again["make"])
        and type(again["scouting"]) is bool
    )
    end = 0
    for piece in job["saved"]:
        require(
            piece["offset"] >= end - 1e-6
            and piece["seconds"] <= PIECE_SECONDS
            and piece["offset"] + piece["seconds"] <= seconds + 1e-6,
            "invalid_input",
        )
        end = piece["offset"] + piece["seconds"]


WHOLE_BYTES = 8_000_000_000  # A league film is up to this, its pieces together.
WHOLE_PIECES = 8
_SHA = re.compile(r"[0-9a-f]{64}")


def given(value: object) -> bool:
    """Whether this says which file is handed over at `/give`, and how to know it is that one."""
    return (
        isinstance(value, dict)
        # "nominal": nobody measured `seconds`, which is then the game's own length.
        and value.keys() - {"nominal"} == {"file", "name", "bytes", "sha256", "offset", "seconds"}
        and value.get("nominal", True) is True
        and integer(value["file"], 999)
        and isinstance(value["name"], str)  # Never part of a path here.
        and len(value["name"]) <= 80
        and integer(value["bytes"], WHOLE_BYTES)
        and value["bytes"] > 0
        and isinstance(value["sha256"], str)
        and bool(_SHA.fullmatch(value["sha256"]))
        and numeric(value["offset"], -1800, 14400)
        and numeric(value["seconds"], 0, 14400)
    )


def _pano(recording: object) -> bool:
    """A film's recording: the whole rink, and at most which rink it is."""
    return (
        isinstance(recording, dict)
        and {"view"} <= recording.keys() <= {"venue", "surface", "view"}
        and recording["view"] == "pano"
        and all(isinstance(v, str) and len(v) <= 256 for v in recording.values())
    )


def _pieces(value: object) -> bool:
    """A film's pieces in order, each handed over as a file of its own."""
    return (
        isinstance(value, list)
        and 0 < len(value) <= WHOLE_PIECES
        and all(given(piece) for piece in value)
        and len({piece["file"] for piece in value}) == len(value)
        and all(a["offset"] < b["offset"] for a, b in pairwise(value))
        and sum(piece["bytes"] for piece in value) <= WHOLE_BYTES
    )


def _lessons(job: Record) -> None:
    """A saved league film, read whole for what teaches. Nobody's numbers come with it."""
    if "whole" not in job:
        require("keep" not in job and "weights" not in job)
        return
    keep, nets = job.get("keep"), job.get("weights", {})
    require(
        _pieces(job["whole"])
        and job.get("recordOnly") is True
        and "again" not in job
        and "sheets" not in job  # What both teams dressed is the exam's yardstick.
        and job.get("saved") == []
        and _pano(job.get("recording"))
        and isinstance(keep, list)
        and keep in (["record"], ["numbers"], ["puck"], ["numbers", "puck"], ["puck", "numbers"])
        and isinstance(nets, dict)
        and nets.keys() <= {"numbers", "puck-judge", "puck"}  # "puck": the judge, before.
        and all(
            isinstance(net, dict)
            and net.keys() <= {"sha256", "bytes", "form", "chip"}  # "chip": the form, before.
            and isinstance(net.get("sha256"), str)
            and bool(_SHA.fullmatch(net["sha256"]))
            for net in nets.values()
        )
    )


def whole_film(job: Record) -> bool:
    """The whole film is mapped: the team's own replay, or a game read for its record alone."""
    return own_replay(job) or job.get("recordOnly") is True


def validate(job: Record) -> Scope:
    require(job.keys() <= JOB_FIELDS)
    scope = settings(job)
    _lessons(job)
    recording = job.get("recording")
    if scope.open_ice:
        require(
            (
                "again" in job
                or (
                    job.get("archiveFirst") is True
                    and ("screenWindows" in job or "advice" in job)
                )
            )
            and job.get("feeds") == []
            and isinstance(recording, dict)
            and recording.get("view") == "pano"
        )
    if "windowSeconds" in job:
        require(integer(job["windowSeconds"], 86400) and job["windowSeconds"] > 0)
    if "passOver" in job:
        require(job["passOver"] is True)
    if "archiveFirst" in job:
        require(job["archiveFirst"] is True and own_replay(job) and job.get("upgrade") is False)
    topics()
    limit = job["maxClips"]
    if "advice" in job:
        # Questions about the record's own moments, in place of clips that are read.
        require(
            job["advice"] is True
            and own_replay(job)
            and job.get("upgrade") is False
            and "screenWindows" not in job
            and limit <= MOST
        )
    require(
        integer(job.get("startsAt"), 2**53 - 1)
        and integer(job.get("endsAt"), 2**53 - 1)
        and 0 < job["endsAt"] - job["startsAt"] <= 14400
        and integer(job.get("footageMinutes"), 240)
        and integer(job.get("downloads"), MAX_INPUTS)
        and type(job.get("upgrade")) is bool
    )
    numbers = job.get("numbers")
    per_batch = sum(limits(job.get("profile", "focused")))
    screening = 0
    if "screenWindows" in job:
        count = job["screenWindows"]
        require(
            not job["upgrade"]
            and integer(count, 1800)
            and count > 0
        )
        screening = ((count + 3) // 4) * per_batch
    record_only = "recordOnly" in job
    if record_only:
        # Another team's game, or the team's own film read again, for its record: no clip, no
        # reader, and nothing for OpenAI.
        require(
            job["recordOnly"] is True
            and (
                scope.level == "medium"
                or ("again" in job and own_replay(job))
                or "whole" in job
            )
            and not job["upgrade"]
            and "screenWindows" not in job
            and limit == 0
            and job["openaiMicros"] == 0
            and job.get("feeds") == []
            and isinstance(recording, dict)
            and recording.get("view") == "pano"
        )
    require(
        record_only
        or (
            limit > 0
            and job["openaiMicros"] >= (OPENAI_LIMIT + VERIFICATION_LIMIT) * limit + screening
        ),
        "insufficient_budget",
    )
    require(
        isinstance(numbers, list)
        and len(numbers) == len(scope.links) <= 50
        and (not numbers or scope.level == "own")
        and all(
            set(link) == {"number", "goalie"}
            or (scope.session and set(link) == {"number", "goalie", "color"})
            for link in numbers
        )
        and (scope.kind != "scrimmage" or not any(scope.links.values())),
        "invalid_numbers",
    )
    # The numbers both teams of a game dressed, in no order. Only whole sheets are sent.
    if "sheets" in job:
        sheets = job["sheets"]
        require(
            isinstance(sheets, list)
            and len(sheets) == 2
            and all(
                isinstance(team, dict)
                and team.keys() == SHEET_MOST.keys()
                and all(
                    isinstance(team[kind], list)
                    and len(team[kind]) <= most
                    and all(integer(n, 99) for n in team[kind])
                    for kind, most in SHEET_MOST.items()
                )
                for team in sheets
            ),
            "invalid_sheets",
        )
    # The kept map of the recording's sheet. One that cannot be used is no map, and no
    # reason to refuse a job: `game_record` decides.
    if "rink" in job:
        require(isinstance(job["rink"], str), "invalid_rink")
    if scope.colors:
        colors = job["jerseyColors"]
        require(
            set(colors) == {"home", "away"}
            and all(set(pair) == {"primary", "secondary"} for pair in colors.values()),
            "invalid_colors",
        )
    feeds = job.get("feeds")
    # Pieces of the recording that the store has. They follow the feeds, and nothing is bought.
    saved = job.get("saved", [])
    if (
        not isinstance(feeds, list)
        or not isinstance(saved, list)
        or len(feeds) + len(saved) + job["downloads"]
        > (MAX_PIECES if "again" in job else MAX_INPUTS)
    ):
        raise JobError("invalid_input")
    seconds = job["endsAt"] - job["startsAt"]
    for feed in feeds:
        require(
            isinstance(feed, dict)
            and set(feed) - {"panorama"} == {"offset", "angle", "seconds"}
            and (
                "panorama" not in feed or (feed["angle"] == "rink" and feed["panorama"] is True)
            )
            and (feed["angle"] == "rink" or (feed["angle"] == "goalie" and scope.goalies))
            and numeric(feed["offset"], -1800, seconds)
            and integer(feed["seconds"], 14400)
            and feed["seconds"] > 0
            and feed["offset"] + feed["seconds"] <= seconds + 1800,
            "invalid_input",
        )
    if "saved" in job and "whole" not in job:
        require(
            saved
            and not job["downloads"]
            and isinstance(recording, dict)
            and recording.get("view") == "pano",
            "invalid_input",
        )
    for piece in saved:
        require(
            isinstance(piece, dict)
            and set(piece) == {"offset", "seconds"}
            and numeric(piece["offset"], -14400, seconds)
            and numeric(piece["seconds"], 0, 14400)
            and piece["seconds"] > 0
            and piece["offset"] + piece["seconds"] > 0,
            "invalid_input",
        )
    if "again" in job:
        _again(job, seconds)
    if job["upgrade"]:
        require(
            scope.level == "deep"
            and limit <= EXTRA
            and not job["downloads"]
            and not job["footageMinutes"]
        )
        return scope

    if "whole" in job:
        pass  # Its recording is checked above, and bought by nobody.
    elif recording is not None:
        require(
            isinstance(recording, dict)
            and set(recording) == {"venue", "surface", "view"}
            and recording["view"] in ("auto", "pano")
            and all(
                isinstance(recording[k], str)
                and recording[k].isprintable()
                and 0 < len(recording[k].strip()) <= 256
                for k in ("venue", "surface")
            )
            and (job["downloads"] > 0 or saved),
            "invalid_location",
        )
    else:
        require(job["downloads"] == 0 and feeds, "invalid_input")
    if "screenWindows" in job:
        # A dedicated net camera can fund just its intersection with the
        # eight-second game clock. Mixed sources must fund the whole clock.
        full = (seconds + 7) // 8
        if job["screenWindows"] != full:
            require(
                not recording
                and len(feeds) == 1
                and feeds[0]["angle"] == "goalie"
                and not job.get("archiveFirst")
                and len(scope.links) == 1
                and all(scope.links.values())
                and type(feeds[0]["offset"]) is int
            )
            offset = feeds[0]["offset"]
            end = min(seconds, offset + feeds[0]["seconds"])
            require(job["screenWindows"] == (end + 7) // 8 - max(0, offset) // 8)
    total = sum(f["seconds"] for f in feeds) + (seconds if recording else 0)
    require(total <= job["footageMinutes"] * 60, "input_limit")
    return scope


# The job that buys half hours of rink film for the store, as `POST /save` takes it.
SAVE_FIELDS = {"kind", "livebarnEmail", "livebarnPassword", "halves"}
MAX_HALVES = 48
_HALF = 1800


class Film(NamedTuple):
    sheet: int
    # The film's own start, which names it. What is kept of it lies between `since` and `until`.
    start: int
    since: int
    until: int


class Half(NamedTuple):
    sheet: int
    venue: int
    surface: int
    at: int
    films: tuple[Film, ...]


def save_order(job: Record) -> list[Half]:
    """Everything is checked before the first sign-in."""
    require(job.keys() == SAVE_FIELDS and job["kind"] == "save")
    for key in ("livebarnEmail", "livebarnPassword"):
        require(isinstance(job[key], str) and job[key])
    halves = job["halves"]
    require(isinstance(halves, list) and 0 < len(halves) <= MAX_HALVES)
    order: list[Half] = []
    bought: set[tuple[int, int]] = set()
    for half in halves:
        require(
            isinstance(half, dict) and half.keys() == {"sheet", "venue", "surface", "at", "films"}
        )
        require(all(integer(half[k], 10**9) and half[k] > 0 for k in ("sheet", "venue", "surface")))
        at, rows = half["at"], half["films"]
        require(integer(at, 2**32) and at % _HALF == 0)
        # A half hour is bought once, under whatever number its sheet comes.
        require((half["surface"], at) not in bought)
        bought.add((half["surface"], at))
        require(isinstance(rows, list) and 0 < len(rows) <= 8)
        films = []
        for row in rows:
            require(isinstance(row, dict) and row.keys() == {"start", "from", "to"})
            require(all(integer(value, 2**32) for value in row.values()))
            start, since, until = row["start"], row["from"], row["to"]
            # Nothing from before the film's own start is ever kept.
            require(0 < start <= since < until <= start + 4 * 3600)
            require(min(until, at + _HALF) - max(since, at) >= 60)
            films.append(Film(half["sheet"], start, since, until))
        require(len({film.start for film in films}) == len(films))
        order.append(Half(half["sheet"], half["venue"], half["surface"], at, tuple(films)))
    return order
