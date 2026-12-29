"""The game's record beside a job's replay: which rink, the files, and their names.

Nothing here may end a paid review, and nothing is logged but a fixed word.
"""

from __future__ import annotations

import hashlib
import re
import shutil
import sys
from collections.abc import Callable, Collection, Iterable, Sequence
from dataclasses import replace
from itertools import pairwise
from math import ceil
from pathlib import Path
from time import monotonic

import numpy as np

from reviewer.contract import Record
from vision import times
from vision.board import Boards
from vision.media import _FFMPEG, Image, Source, _run, probe
from vision.record.build import Reads, build
from vision.record.form import check_head, record_file
from vision.record.sheet import TeamSheet
from vision.record.sightings import Sightings
from vision.rinkfind import alike, discover
from vision.rinkmap import Rink, clear_picture, moments, read
from vision.rinks import find, maps
from vision.shape import CANVAS
from vision.sweater import Worn

from .contract import RINK_BYTES
from .director import Hints

# Rink search and record together, for a film of up to half an hour. 75 minutes of
# a full rink take 80 s on a fast machine, a film's processors are slower. The puck takes
# more: a caller that hands sightings over adds vision.record.build.PUCK_SECONDS to this.
SECONDS = 120
_SHORT = 30 * 60
_SLOWER = 8 / 60  # Seconds more for each second of a longer film: 75 minutes get 480.
_SHARE = 1 / 20  # Of a job's window, at most: the clips and the review need the rest.
# A longer film gets no record: the making takes 1 GB at 75 minutes of a full
# rink and grows with the length, beside everything else the job holds.
MAX_FILM = 90 * 60
_PICTURES = 12  # A clear picture needs nine.
_PICTURE_SECONDS = 15
_FOUND = "found-"  # The names of sheets the program mapped itself.
_KEPT = re.compile(r"found-[A-Za-z0-9._-]{1,99}")
_SAME_TURN = 0.004  # Radians, about 5 pixels.


def seconds(job: Record) -> float:
    """The time this job keeps for rink search and record, the same wherever it is kept."""
    longer = max(0, job["endsAt"] - job["startsAt"] - _SHORT) * _SLOWER
    if "windowSeconds" in job:
        longer = min(longer, max(0, job["windowSeconds"] * _SHARE - SECONDS))
    return SECONDS + longer


def rink_of(
    source: Source, until: float, plane: bool = False, made: Collection[Rink] = (),
    stop: float | None = None, kept: Collection[Rink] = (),
) -> Rink | None:  # fmt: skip
    """The map of the sheet this film shows, from a few frames, or None.

    plane: the film passes the fixed ice plane. made: the maps found in this job so far.
    stop: when a new sheet or a turned camera is given up, so that the record keeps time
    for itself. kept: the map an earlier film of the sheet left.
    """
    if source.panorama is None:
        return None
    # The map is measured in the film's own proportions and carried onto the canvas.
    high = _high(source)
    plane = plane and high == CANVAS[1]
    end = until if stop is None else stop
    # Each sheet once: two of its cameras fit as well, and then neither is told.
    sheets = {m.sheet_id: m for m in (*kept, *made) if m.sheet_id.startswith(_FOUND)}

    def told(picture: Image, end: float) -> Rink | None:
        """The sheet a clear picture shows, by its map here or by a kept one."""
        check = _in_time(end)
        rink = find(picture, _shaped(maps(), high), check)
        if rink is None and not plane:
            try:
                own = _shaped(sheets.values(), high)
                rink = find(picture, own, check) if own else None
            except TimeoutError:
                raise
            except Exception:  # noqa: BLE001, S110 - a kept map from outside may be anything
                pass
        return rink

    frames = _frames(source, moments(source.duration_ms, _PICTURES), high, until)
    rink, why = None, "paint" if frames else "pictures"
    try:
        picture = clear_picture(frames)
        rink = told(picture, end)
        if rink is None and not plane:
            frames.clear()
            # Half the time there is: a new sheet and the job's other films need the rest.
            late = (monotonic() + end) / 2
            named = _looked_again(source, high, late, lambda p: told(p, late))
            if not named:
                # Never held against the kept map: it did not fit, and would stay for good.
                rink = _new_rink(picture, _in_time(end), made)
            elif all(m.sheet_id == named[0].sheet_id or alike(m, named[0]) for m in named):
                rink = named[0]
        if rink is not None:
            rink = rink.onto(CANVAS[1])
    except Exception:  # noqa: BLE001, S110 - a film without a rink still gets its review
        pass
    # The fixed ice plane passes only for the camera r1 was surveyed
    # from (their paint columns agree within 3 pixels at 3840).
    if rink is None and plane:
        rink = own_rink()
    if rink is None:
        print(f"record_no_rink {why}", file=sys.stderr)
    return rink


def _in_time(end: float) -> Callable[[], None]:
    def check() -> None:
        if monotonic() > end:
            raise TimeoutError

    return check


def _frames(source: Source, at: Iterable[int], high: int, until: float) -> list[Image]:
    """The film's pictures at these milliseconds, without those that cannot be read in time."""
    wide, frames = CANVAS[0], []
    for ms in at:
        left = until - monotonic()
        if left <= 0:
            break
        try:
            raw = _run(
                [
                    *_FFMPEG, "-v", "error", *source.local, "-ss", f"{ms / 1000:.3f}",
                    "-i", str(source.path), "-map", "0:v:0", "-frames:v", "1",
                    "-vf", f"scale={wide}:{high}", "-f", "rawvideo", "-pix_fmt", "bgr24",
                    "pipe:1",
                ],
                source.index,
                "invalid_video",
                min(_PICTURE_SECONDS, ceil(left)),
            )  # fmt: skip
        except Exception:  # noqa: BLE001, S112 - one broken picture leaves the others
            continue
        if len(raw) == wide * high * 3:
            frames.append(np.frombuffer(raw, np.uint8).reshape(high, wide, 3))
    return frames


def _looked_again(
    source: Source, high: int, until: float, told: Callable[[Image], Rink | None]
) -> list[Rink]:
    """The sheets that two more looks name, a third of a gap before the first look's moments
    and a third after. Each stands alone: no mark of one counts for another.

    Both are always taken, so that one cannot hide that the other names another sheet. Without
    the time for both, neither counts.
    """
    finer = moments(source.duration_ms, 3 * _PICTURES)
    named = []
    for at in (finer[::3], finer[2::3]):
        try:
            rink = told(clear_picture(_frames(source, at, high, until)))
        except TimeoutError:
            return []
        except Exception:  # noqa: BLE001 - too few pictures name nothing
            rink = None
        if monotonic() >= until:
            return []
        if rink is not None:
            named.append(rink)
    return named


def _high(source: Source) -> int:
    """The height of a whole rink's picture at the canvas width, in its own proportions."""
    assert source.panorama is not None
    wide, high = source.panorama.native
    return 2 * round(high * CANVAS[0] / wide / 2)


def _shaped(known: Iterable[Rink], high: int) -> list[Rink]:
    """The maps of a picture of this height at the canvas width, carried back to it."""
    return [m.onto(high) for m in known if round(m.picture[1] / m.camera.tall) == high]


def usual(job: Record, inputs: list[Record], i: int) -> bool:
    """Whether this film is 2:1, the only shape our own rink's map can stand in for."""
    try:
        source = probe(
            i, inputs[i], panorama=True, ordered=i >= len(job["feeds"]), timeout=20
        )
    except Exception:  # noqa: BLE001 - a film that cannot be read gets no stand-in
        return False
    return source.panorama is not None and _high(source) == CANVAS[1]


def own_rink() -> Rink | None:
    """The sheet surveyed by hand, its camera as it was that day."""
    return next((m for m in maps() if m.sheet_id == "r1"), None)


def _new_rink(picture: Image, check: Callable[[], None], made: Collection[Rink]) -> Rink | None:
    """A sheet met for the first time, mapped from its paint."""
    rink, _ = discover(picture, "new", check)
    if rink is None:
        return None
    rink = rink.onto(CANVAS[1])
    # The same camera in another part of the film keeps its first map.
    for other in made:
        if alike(rink, other):
            return other
    name = hashlib.sha256(rink.write().encode()).hexdigest()[:12]
    return replace(rink, sheet_id=_FOUND + name)


def _kept(job: Record) -> list[Rink]:
    """The map an earlier film of this sheet left. One that is too long, cannot be read or
    has a name no record can hold is none."""
    text = job.get("rink", "")
    try:
        rink = read(text) if len(text) <= RINK_BYTES else None
    except ValueError:
        return []
    return [rink] if rink and _KEPT.fullmatch(rink.sheet_id) else []


def _new_map(job: Record, head: Record, rinks: Collection[Rink]) -> Record:
    """The map to keep for the sheet's next film: one that this job drew.

    Never from film that somebody sent: only the recording is sure to show the sheet it names.
    """
    name = head["rink"]["id"]
    if job["feeds"] or not name.startswith(_FOUND) or name in {m.sheet_id for m in _kept(job)}:
        return {}
    return {"rink": next(m for m in rinks if m.sheet_id == name).write()}


def find_rinks(
    job: Record,
    inputs: list[Record],
    wanted: set[int],
    planes: frozenset[int],
    until: float,
    known: dict[int, Rink] | None = None,
) -> dict[int, Rink]:
    """The rink of each camera that has one, by its source. A known one is not looked for again.

    A map made before the ice plane was measured gives way where the plane names our own rink.
    """
    found = {
        i: rink
        for i, rink in (known or {}).items()
        if i in wanted and not (i in planes and rink.sheet_id.startswith(_FOUND))
    }
    kept = _kept(job)
    # All searches for new sheets together: half the time there is. The rest is the record's.
    stop = (monotonic() + until) / 2
    for i in sorted(wanted - found.keys()):
        left = until - monotonic()
        if left <= 0:
            break
        try:
            made = tuple(found.values())
            # Drawn again from this film, the sheet has two maps: the kept one gives way.
            kept = [k for k in kept if not any(alike(m, k) for m in made)]
            source = probe(
                i,
                inputs[i],
                panorama=True,
                ordered=i >= len(job["feeds"]),
                timeout=min(20, ceil(left)),
            )
            rink = rink_of(source, until, i in planes, made, stop, kept)
        except Exception:  # noqa: BLE001, S112 - the search never ends a review
            continue
        if rink is not None:
            found[i] = rink
    # A camera the search met first and a known map told later is one camera, by its known map.
    told = [r for r in found.values() if not r.sheet_id.startswith(_FOUND)]
    return {
        i: next((k for k in told if alike(rink, k)), rink)
        if rink.sheet_id.startswith(_FOUND)
        else rink
        for i, rink in found.items()
    }


def _same(a: Rink, b: Rink) -> bool:
    """One map, its camera turned alike: places from one hold for the other."""
    return (a.sheet_id, a.version) == (b.sheet_id, b.version) and all(
        abs(getattr(a.camera, k) - getattr(b.camera, k)) <= _SAME_TURN
        for k in ("yaw", "pitch", "roll")
    )


def _one_camera(
    index: Record, sources: list[int], rinks: dict[int, Rink]
) -> tuple[Rink, list[tuple[float, float]]]:
    """The camera with the most film, and the spans of film it did not make."""
    parts = list(zip(index["parts"], sources, strict=True))

    def film(rink: Rink) -> float:
        return sum(p["seconds"] for p, i in parts if i in rinks and _same(rink, rinks[i]))

    rink = max((rinks[i] for i in sorted(rinks)), key=film)
    return rink, [
        (p["start"], p["start"] + p["seconds"])
        for p, i in parts
        if i not in rinks or not _same(rink, rinks[i])
    ]


def _at_seams(
    job: Record, index: Record, blind: list[tuple[float, float]]
) -> list[tuple[float, float]]:
    """The pieces too near a turn's seam to say which side of it they are.

    A recording begins some seconds before the clock's half hour, so the pieces within
    30 s of the half hour where the camera changes are left out as well.
    """
    parts = [(p["start"], p["start"] + p["seconds"]) for p in index["parts"]]
    seams = [
        (job["startsAt"] + (a + b) / 2) // 1800 * 1800 - job["startsAt"]
        for before, (a, b) in pairwise(parts)
        if (before in blind) != ((a, b) in blind)
    ]
    return [
        (a, b)
        for a, b in parts
        if (a, b) not in blind and any(a <= at + 30 and b >= at - 30 for at in seams)
    ]


def write(
    index: Record,
    sources: list[int],
    dest: Path,
    rinks: dict[int, Rink],
    of: dict[str, str],
    hints: Hints,
    reads: Reads,
    until: float,
    worn: Worn | None = None,
    sightings: Sightings | None = None,
    make: str | None = None,
    seams: list[tuple[float, float]] | None = None,
    sheets: Sequence[TeamSheet] = (),
    league: bool = False,
    boards: Boards | None = None,
) -> Record:
    """Status fields for the record of the replay in dest; {} after a fault.

    Without a rink's map there is no record, and the replay keeps its own digits.
    """
    if not rinks:
        return {"numbers": []}

    def check(left: float) -> None:
        if monotonic() + left > until:
            raise TimeoutError

    try:
        rink, blind = _one_camera(index, sources, rinks)
        blind = sorted([*blind, *(seams or [])])
        of = {**of, "map": f"{rink.sheet_id}.{rink.version}"}
        head, numbers = build(
            index,
            dest,
            rink,
            of,
            hints,
            reads,
            blind=blind,
            check=check,
            worn=worn,
            sightings=sightings,
            until=until,
            make=make,
            sheets=sheets,
            league=league,
            boards=boards,
        )
        check_head(head)
        return {"record": head, "numbers": [list(row) for row in numbers]}
    except Exception as exc:  # noqa: BLE001 - the review is paid for, the replay stands
        shutil.rmtree(dest / "record", ignore_errors=True)
        word = "record_no_time" if isinstance(exc, TimeoutError) else "record_failed"
        print(word, file=sys.stderr)
        return {}


def record(
    job: Record,
    inputs: list[Record],
    pano: set[int],
    planes: frozenset[int],
    index: Record,
    sources: list[int],
    dest: Path,
    of: dict[str, str],
    hints: Hints,
    reads: Reads,
    until: float,
    worn: Worn | None = None,
    sightings: Sightings | None = None,
    known: dict[int, Rink] | None = None,
    make: str | None = None,
    stretches: tuple[list[Record], list[int]] | None = None,
    boards: Boards | None = None,
) -> Record:
    """Rink search and record together, stopped at until.

    stretches: films of the parts of one input, and each part's number among them, from 1.
    """
    if index["seconds"] > MAX_FILM:
        return {"numbers": []}
    with times.span("record"):
        rinks = find_rinks(job, inputs, pano & set(sources), planes, until, known)
        seams: list[tuple[float, float]] = []
        if stretches:
            # A camera turned in one of them is left out, as between a job's own inputs.
            films, theirs = stretches
            # No ice plane for them: its stand-in is the camera as it should be.
            each = find_rinks(
                job, [*inputs, *films], set(range(len(films) + 1)), frozenset(), until, rinks
            )
            found = {i: rink for i, rink in each.items() if i}
            # Where the whole film's looks all fit the plane, a half hour that shows
            # nothing (snow on the paint) is no turn: only one found elsewhere is.
            if 0 in planes and 0 in rinks:
                found = {i: found.get(i, rinks[0]) for i in set(theirs)}
            blind = _one_camera(index, theirs, found)[1] if found else []
            if 0 not in rinks or not found or blind:
                sources, rinks = theirs, found
                seams = _at_seams(job, index, blind)
        made = write(
            index,
            sources,
            dest,
            rinks,
            of,
            hints,
            reads,
            until,
            worn,
            sightings,
            make=make,
            seams=seams,
            sheets=job.get("sheets", []),
            league=job.get("kind") in ("game", "playoff"),
            boards=boards,
        )
        if "record" in made:
            made |= _new_map(job, made["record"], rinks.values())
        return made


def record_path(status: Record, part: str, n: int) -> str | None:
    """A file the finished job's head names, in the record's folder, or None."""
    head = status.get("record")
    if status.get("state") not in ("complete", "failed") or not head:
        return None
    if part == "map":  # A replay read again: its new maps, under the make of the places.
        if n not in status.get("maps", ()):
            return None
        return f"map-{head['parts']['places']['make']}/{n}.gz"
    made = head["parts"].get(part)
    if made is None:
        return None
    try:
        return record_file(part, made["make"], n, made["files"])
    except ValueError:
        return None
