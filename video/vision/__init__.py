"""Local game film to reviewable evidence. All paths returned are output-relative."""

from __future__ import annotations

import hashlib
import os
import shutil
import sys
import tempfile
import threading
import time
from collections import Counter
from collections.abc import Callable, Iterator
from contextlib import closing
from dataclasses import replace
from functools import partial
from pathlib import Path
from typing import Protocol, Self

import cv2 as cv

from . import chip, times
from .board import Boards
from .closeups import layouts
from .end_motion import EndScan
from .index import Coming, Recording, collect, coverage
from .jersey import palette
from .media import (
    MAX_FEED_MS,
    US,
    Record,
    Source,
    VisionError,
    probe,
    render,
    render_movie,
)
from .motion_cue import movement
from .pace import Pace
from .pucks import Pucks
from .screen import Frames
from .selection import Pick, ScreenHint, select
from .sweater import Color
from .tracking import Ended, Observer

__all__ = ["VisionError", "process"]

MAX_CLIPS = 384
MAX_INPUTS = 12
MAX_OUTPUT_BYTES = 2 * 1024**3
cv.setNumThreads(2)


class Screening(Protocol):
    """Optional preselection pass. The caller owns the pictures and settlement."""

    frames: Frames

    def rank(self, report: Record) -> dict[int, ScreenHint]: ...


def _screen_at(pick: Pick, stills: list[int]) -> float | None:
    """Map a ranked moment to an existing still on the final cut's camera clock."""
    focus = pick.focus_us
    p = pick.item
    if type(focus) is not int or pick.route != "ranked" or not 65 <= p.quality <= 100:
        return None
    src = p.source
    start, end = src.measured_us(stills[0]), src.end_us(p.end_pts)
    if not max(0, start) <= focus < end:
        return None
    # Stills are chronological. An exact tie favors the earlier exposure.
    pts = min(stills, key=lambda t: abs(src.measured_us(t) - focus))
    return src.review_at(pts) if abs(src.measured_us(pts) - focus) <= US else None


class Cutting:
    """Cuts the clips in their order in a thread of its own, while the first are read."""

    def __init__(self) -> None:
        self._changed = threading.Condition()
        self._thread: threading.Thread | None = None
        self._ready: set[str] = set()
        self._ended = self._stopped = False
        self.failure: VisionError | None = None
        # The clips that have pictures and no movie yet, and what came of those asked for.
        self._later: dict[str, tuple[Path, Callable[[], None]]] = {}
        self._movies: dict[str, bool] = {}
        self._bytes = 0  # Of all that was cut, against the limit of the output.

    def __enter__(self) -> Self:
        return self

    def __exit__(self, *_: object) -> None:
        self.stop()
        self.done()

    def later(self, key: str, folder: Path, make: Callable[[], None]) -> None:
        self._later[key] = folder, make

    def movie(self, clip: Record, by: float | None = None) -> bool:
        """Make the movie of a clip that will be shown, by `by` at the latest.
        False: there is none to show."""
        key = clip["id"]
        if key not in self._later:
            return True
        with self._changed:
            if key in self._movies:
                return self._movies[key]
        folder, make = self._later[key]
        made = False
        try:
            left = None if by is None else by - time.monotonic()
            if left is not None and left <= 0:
                raise VisionError("time_limit")
            make() if left is None else make(timeout=min(90, left))
            size = (folder / "clip.mp4").stat().st_size
            with self._changed:
                made = self._bytes + size <= MAX_OUTPUT_BYTES
                self._bytes += size if made else 0
        except (VisionError, OSError):
            pass
        if not made:
            (folder / "clip.mp4").unlink(missing_ok=True)
            print("clip_no_movie", file=sys.stderr)
        with self._changed:
            self._movies[key] = made
        return made

    def kept_bytes(self, size: int) -> None:
        with self._changed:
            self._bytes += size

    def begin(self, cut: Callable[[], list[Record]]) -> None:
        def run() -> None:
            try:
                _timed(cut)
            except VisionError as failure:
                self.failure = failure
            except cv.error:
                self.failure = VisionError("vision_failed")
            except OSError:
                self.failure = VisionError("media_io")
            except Exception:  # noqa: BLE001 - told by `result`, never lost with the thread
                self.failure = VisionError("processing_failed")
            finally:
                with self._changed:
                    self._ended = True
                    self._changed.notify_all()

        self._thread = threading.Thread(target=run)
        self._thread.start()

    def ready(self, clip: Record) -> bool:
        """This clip is cut. Whether another one is wanted."""
        with self._changed:
            self._ready.add(clip["id"])
            self._changed.notify_all()
            return not self._stopped

    def stop(self) -> None:
        with self._changed:
            self._stopped = True

    def wait(self, clip: Record) -> bool:
        """Wait until this clip is cut. False: it is not one of the clips after all."""
        if self._thread is None:
            return True
        with self._changed:
            self._changed.wait_for(lambda: self._ended or clip["id"] in self._ready)
            return clip["id"] in self._ready

    def done(self) -> bool:
        """Wait for the last cut. Whether none has failed."""
        if self._thread is not None:
            self._thread.join()
        return self.failure is None


def _timed(cut: Callable[[], list[Record]]) -> list[Record]:
    with times.span("clip_s"):
        clips = cut()
    times.put("clips", len(clips))
    return clips


def _evidence(pick: Pick, root: Path, expected: str | None, skaters_only: bool) -> Record:
    clip, cut, _ = _plan(pick, root, expected, skaters_only)
    cut()
    return clip


def _plan(
    pick: Pick, root: Path, expected: str | None, skaters_only: bool, movie: bool = True
) -> tuple[Record, Callable[[], None], Callable[[], None]]:
    """The clip before it is cut, what cuts it and says what pictures it got, and what
    makes its movie where the cut does not."""
    p = pick.item
    src = p.source
    key = "c-" + hashlib.sha256(p.token.encode()).hexdigest()[:16]
    folder = root / key
    relative = f"{root.name}/{key}"
    detail = pick.detail if skaters_only else None
    if detail and detail.omit is not None:
        p = replace(p, frames=[s for s in p.frames if s.pts != detail.omit])
    stills = [s.pts for s in p.frames]
    if detail and detail.pts not in stills:
        stills = sorted([*stills, detail.pts])
    screen_at = _screen_at(pick, stills)
    cue = movement(p) if pick.route == "ranked" else None

    def cut() -> None:
        folder.mkdir()
        enlarged = render(
            src,
            folder,
            p.frames[0].pts,
            p.end_pts,
            stills,
            layout=layouts(p),
            strip=None if skaters_only else p.strip,
            movie=movie,
        )
        if enlarged:
            clip["closeups"] = True
        if (folder / "strip.jpg").is_file():
            clip["strip"] = f"{relative}/strip.jpg"

    clip: Record = {
        "id": key,
        "inputIndex": src.index,
        "angle": src.angle,
        "start": src.review_at(p.frames[0].pts),
        "end": src.end_us(p.end_pts) / US,
        "at": src.review_at(p.anchor.pts),
        "path": f"{relative}/clip.mp4",
        "timeBase": str(src.time_base),
        "score": round(pick.score),
        "quality": p.quality,
        "route": pick.route,
        "frames": [
            {"at": src.review_at(pts), "pts": pts, "path": f"{relative}/frame-{i}.jpg"}
            for i, pts in enumerate(stills, 1)
        ],
        **({"detailAt": src.review_at(detail.pts)} if detail else {}),
        **({"screenAt": screen_at} if screen_at is not None else {}),
        **({"motionCue": cue.hint()} if cue else {}),
        **(
            {"visualChecks": True}
            if src.check_prints and (src.review_prints or src.replay_tracking)
            else {}
        ),
        "tracks": p.evidence(expected, skaters_only),
        "puckCandidates": [
            {
                "at": src.review_at(s.pts),
                "x": round(x / src.width, 5),
                "y": round(y / src.height, 5),
            }
            for s in p.frames
            for x, y in s.pucks
        ],
    }
    return clip, cut, partial(render_movie, src, folder, p.frames[0].pts, p.end_pts, stills)


def _export(
    picks: list[Pick],
    output: Path,
    expected: str | None,
    skaters_only: bool,
    cutting: Cutting | None = None,
    movies: bool = True,
) -> list[Record]:
    """With `cutting` all planned clips, at once: it tells which are cut, or left out.
    Without `movies` those cut have their pictures only, and `cutting` makes the movie of
    each one that is asked for."""
    if not picks:
        return []
    output.mkdir(mode=0o700, parents=True, exist_ok=True)
    # An isolated directory per invocation prevents stale files from a previous
    # job becoming evidence. Remove only this invocation's files on failure.
    root = Path(tempfile.mkdtemp(dir=output, prefix="vision-"))
    if cutting is None:
        make = partial(_evidence, root=root, expected=expected, skaters_only=skaters_only)
        return _cut(root, make, picks)
    try:
        plans = [_plan(pick, root, expected, skaters_only, movies) for pick in picks]
    except BaseException:
        shutil.rmtree(root, ignore_errors=True)
        raise

    def one(plan: tuple[Record, Callable[[], None], Callable[[], None]]) -> Record:
        plan[1]()
        return plan[0]

    if not movies:
        for clip, _, make in plans:
            cutting.later(clip["id"], root / clip["id"], make)

    def ready(clip: Record) -> bool:
        cutting.kept_bytes(sum(f.stat().st_size for f in (root / clip["id"]).iterdir()))
        return cutting.ready(clip)

    cutting.begin(lambda: _cut(root, one, plans, ready))
    return [clip for clip, _, _ in plans]


def _cut[Given](
    root: Path,
    make: Callable[[Given], Record],
    given: list[Given],
    ready: Callable[[Record], bool] = lambda _: True,
) -> list[Record]:
    clips: list[Record] = []
    size = 0
    try:
        with closing(chip.each(make, given)) as made:
            for clip in made:
                size += sum(f.stat().st_size for f in (root / clip["id"]).iterdir())
                if size > MAX_OUTPUT_BYTES:
                    if not clips:
                        raise VisionError("output_limit")
                    # Never replace a funded pick with a later cut or a cache candidate.
                    break
                clips.append(clip)
                if not ready(clip) or size == MAX_OUTPUT_BYTES:
                    break
        if size >= MAX_OUTPUT_BYTES and len(clips) < len(given):
            print(f"clips_over_size_limit {len(given) - len(clips)}", file=sys.stderr)
        # The cut that did not fit, and those made beside it.
        for folder in {f.name for f in root.iterdir()} - {clip["id"] for clip in clips}:
            shutil.rmtree(root / folder)
        return clips
    except BaseException:
        shutil.rmtree(root, ignore_errors=True)
        raise


def _focus_numbers(links: object, session: bool = False) -> set[str] | None:
    if links is None:
        return None
    if not isinstance(links, list):
        raise VisionError("invalid_numbers")
    seen: Counter[str] = Counter()
    for link in links:
        if (
            not isinstance(link, dict)
            or type(link.get("number")) is not int
            or not 0 <= link["number"] <= 99
        ):
            raise VisionError("invalid_numbers")
        key = str(link["number"])
        if session:
            color = link.get("color")
            if type(color) is not int or not 0 < color < len(Color):
                continue
            key = f"{key}@{color}"
        seen[key] += 1
    return {n for n, count in seen.items() if count == 1}


def _validate(
    inputs: list[Record], output_dir: str | os.PathLike[str], options: Record
) -> tuple[int, str, str | None]:
    if (
        not isinstance(inputs, list)
        or not inputs
        or not all(isinstance(i, dict) for i in inputs)
    ):
        raise VisionError("invalid_input")
    if len(inputs) > MAX_INPUTS:
        raise VisionError("input_limit")
    if (
        not isinstance(options, dict)
        or not isinstance(output_dir, (str, os.PathLike))
        or not os.fspath(output_dir)
        or "\0" in os.fspath(output_dir)
    ):
        raise VisionError("invalid_options")
    maximum = options.get("maxClips")
    review = options.get("reviewClips")
    seconds = options.get("gameSeconds")
    provider_start = options.get("providerStart", len(inputs))
    kind = options.get("kind", "game")
    expected = options.get("expectedSide")
    if (
        type(maximum) is not int
        or not 0 <= maximum <= MAX_CLIPS
        or (
            "reviewClips" in options
            and (
                options.get("level") != "medium"
                or type(review) is not int
                or not 0 < review <= maximum
            )
        )
        or not isinstance(kind, str)
        or expected not in (None, "home", "away")
        or options.get("coverage") not in (None, "clips", "full")
        or not isinstance(options.get("panorama", False), bool)
        or any(not isinstance(raw.get("panorama", False), bool) for raw in inputs)
        or type(provider_start) is not int
        or not 0 <= provider_start <= len(inputs)
        or (
            "gameSeconds" in options
            and (type(seconds) is not int or not 0 < seconds <= MAX_FEED_MS // 1000)
        )
    ):
        raise VisionError("invalid_options")
    if "openIce" in options and (
        options["openIce"] is not True
        or kind not in ("practice", "scrimmage")
        or options.get("level") != "own"
        or expected != "home"
        or options.get("numbers") != []
        or "jerseyColors" in options
        or seconds is None
        or provider_start != 0
        or any(raw.get("angle") != "rink" for raw in inputs)
    ):
        raise VisionError("invalid_options")
    return maximum, kind, expected


def process(
    inputs: list[Record],
    output_dir: str | os.PathLike[str],
    options: Record,
    *,
    observe: Observer | None = None,
    ended: Ended | None = None,
    screening: Screening | None = None,
    export_in: float | None = None,
    overtime: float = 0,
    recording: Recording | None = None,
    arriving: Iterator[Record] | None = None,
    pucks: Pucks | None = None,
    boards: Boards | None = None,
    cutting: Cutting | None = None,
) -> Record:
    """Return private clip and image references plus unconfirmed visual hypotheses.

    Inputs have local path, signed game-relative offset (seconds) and angle
    ("rink" or "goalie"). options.maxClips is a ceiling, not a quota. Only the
    caller may declare coverage="full"; even then no live-play census is implied.
    Seconds in the manifest include the offset. Boxes are normalized x,y,w,h.

    gameSeconds restricts every source to [0, gameSeconds) before sampling.
    For Medium, reviewClips restricts selection for the current review.
    Only nearby candidates for a later review can fill the remaining slots.
    The export size limit can shorten this list without changing scan coverage.
    Per-input panorama flags override the global default for wide rink
    inputs (see shape.py). providerStart is the first appended provider
    panorama, if any. Only from there on may a film be larger than an upload.
    observe(index, at, tracks, cut) receives every sampled rink frame before
    selection. Rows are [source-local id, x, y, w, h] on a 3840x1920 canvas.
    Private, scheduled own-game Pano rows can append [back, ahead, jersey,
    quality, sweater]. The same-view hints can prioritize an inspection
    or veto an unsafe join. Only independent readings can establish a wearer.
    On supported skater-only panoramas a second in-memory view of the ends
    can prioritize existing windows. It does not change the coverage clock.
    ended(index, ends) receives, once per followed source, how each of its paths
    stopped, with the number readings of each. They are never written anywhere.
    An optional screening stage sees the deduplicated timeline before selection.
    export_in is how many seconds from now the clips must be rendered. With it the
    search looks less often when it must, renders fewer clips, gives up numbers and,
    last, ends early with coverage["cut"]. observe can come minutes of film later,
    or never. overtime is what the clips may take beyond it once all is ranked.
    The last inputs may still be on their way: each has no path yet, is a rink
    camera and says the `seconds` it should hold. `arriving` yields their path and
    offset in their order, and may wait. The search begins with what is there.
    pucks get every picture of the films they want, from the search's own reading,
    and boards one of the scoreboard in two seconds.
    With cutting the clips are returned before they are cut. It says when each is.
    """
    maximum, kind, expected = _validate(inputs, output_dir, options)
    if observe is not None and not callable(observe):
        raise VisionError("invalid_options")
    if screening is not None and (
        not maximum or screening.frames.seconds != options.get("gameSeconds")
    ):
        raise VisionError("invalid_options")
    if maximum == 0:
        return {
            "coverage": coverage([], False, 0),
            "clips": [],
        }
    # An order for advice reads no clips: none is chosen, cut or given time.
    chosen = 0 if options.get("advice") else maximum
    open_ice = options.get("openIce") is True
    skaters_only = kind == "scrimmage" or open_ice
    goalie_review = not skaters_only and options.get("level", "own") == "own"
    try:
        numbers = _focus_numbers(
            options.get("numbers"), session=kind in ("scrimmage", "practice")
        )
        colors = palette(options.get("jerseyColors"))
        if skaters_only or kind == "practice":
            expected, colors = None, None
        panorama = options.get("panorama") is True
        first = options.get("providerStart", len(inputs))
        marked = [raw.get("panorama", panorama) for raw in inputs]
        present = next((i for i, raw in enumerate(inputs) if "path" not in raw), len(inputs))
        later = inputs[present:]
        if later and (
            arriving is None
            or any(
                "path" in raw
                or raw.get("angle") != "rink"
                or type(raw.get("offset")) not in (int, float)
                or type(raw.get("seconds")) not in (int, float)
                or not 0 < raw["seconds"] <= MAX_FEED_MS // 1000
                for raw in later
            )
        ):
            raise VisionError("invalid_input", present)
        # An explicit empty roster is still authorized own-team footage.
        # A missing or wholly invalid mapping cannot opt a source in.
        unlinked = options.get("numbers") == [] and options.get("level") == "own"
        inspect_prints = options.get("level") == "own" and (bool(numbers) or unlinked)

        def open_source(i: int) -> Source:
            source = probe(
                i, inputs[i], panorama=marked[i], ordered=marked[i] and i >= first
            )
            if options.get("level") == "own":
                source.check_prints = True
            if kind in ("practice", "scrimmage") and inspect_prints:
                source.review_sweaters = True
            if "gameSeconds" in options:
                source.restrict(inputs[i]["offset"], options["gameSeconds"])
                if pucks is not None and pucks.wants(source):
                    source.beside.append(pucks.begin)
                if boards is not None and source.angle == "rink":
                    boards.begin(source)
                # Deliberately require an explicit own-game grant here. An
                # omitted level is enough for legacy review, never for shirts.
                source.replay_tracking = (
                    observe is not None
                    and options.get("level") == "own"
                    and (open_ice or options.get("kind") in ("game", "playoff", "scrimmage"))
                    and source.angle == "rink"
                    and source.panorama is not None
                )
                # Individual review can examine the current image only. The
                # review never accepts a carried label as a direct reading.
                source.review_prints = bool(
                    inspect_prints
                    and source.angle == "rink"
                    and source.panorama
                    and (
                        source.review_sweaters
                        or (options.get("kind") in ("game", "playoff") and colors is not None)
                    )
                )
                # This cue was tested on 30 Hz panoramas without goaltenders.
                # Never use it on a flat, reduced, scouted or unscheduled feed.
                if (
                    kind == "scrimmage"
                    and options.get("level", "own") == "own"
                    and maximum >= 5
                    and source.panorama is not None
                    and source.panorama.measured
                    and source.angle == "rink"
                    and 29.9 <= source.fps <= 30.1
                ):
                    source.end_scan = EndScan()
            return source

        def arrivals() -> Iterator[Source]:
            assert arriving is not None
            for i in range(present, len(inputs)):
                if (record := next(arriving, None)) is None:
                    if pace is not None and pace.seen:
                        return  # The search's time is up: it ends with what it has seen.
                    raise VisionError("incomplete", i)
                # The caller's list is filled in: what follows the search reads it.
                inputs[i].update(record)
                yield open_source(i)

        sources = [open_source(i) for i in range(present)]
        if not goalie_review:
            sources = [s for s in sources if s.angle == "rink"]
        coming = None
        if later:
            # What the game holds of each half hour, until its film says.
            whole = options.get("gameSeconds")
            coming = Coming(
                [
                    raw["seconds"]
                    if whole is None
                    else max(
                        0, min(raw["offset"] + raw["seconds"], whole) - max(raw["offset"], 0)
                    )
                    for raw in later
                ],
                arrivals(),
                [raw["offset"] for raw in later],
            )
        pace = None
        if export_in is not None:
            film = sum(s.duration_ms for s in sources) / 1000
            film += sum(coming.seconds) if coming else 0
            ranked = screening.frames.seconds if screening is not None else 0
            pace = Pace(
                time.monotonic() + export_in, chosen, film, ranked=ranked, overtime=overtime
            )
        with times.span("search"):
            report, proposals = collect(
                sources,
                colors,
                options.get("coverage") == "full",
                observe,
                **({"ended": ended} if ended is not None else {}),
                provider_start=options.get("providerStart"),
                pace=pace,
                **({"recording": recording} if recording else {}),
                **({"screen": screening.frames} if screening is not None else {}),
                **({"coming": coming} if coming else {}),
            )
        hints = screening.rank(report) if screening is not None else None
        review_limit = options.get("reviewClips")
        picks = select(
            proposals,
            chosen,
            expected,
            numbers,
            review_limit=review_limit,
            include_goalies=not skaters_only,
            **({"screen": hints} if hints is not None else {}),
        )
        if pace is not None:
            # Best first: what there is no time to render comes off the end.
            picks = picks[: pace.clips(len(picks))]
        export = partial(
            _export,
            picks,
            Path(output_dir).absolute(),
            # When checking personal links, retain repeated contrasting kit
            # observations to distinguish an opponent reusing the same digits.
            None if inspect_prints and colors is not None else expected,
            skaters_only,
        )
        if cutting is None:
            clips = _timed(export)
        else:
            # Movies are made for the clips that will be shown. Medium keeps unread ones.
            clips = export(cutting, movies=options.get("level") == "medium")
    except cv.error:
        raise VisionError("vision_failed") from None
    except OSError:
        raise VisionError("media_io") from None
    planes = [s.index for s in sources if s.replay_tracking and s.measured_plane]
    # Internal measurements only. Publication checks the chosen camera on
    # every retained frame and strips ranking, inputs and native metadata.
    motion = [
        {"source": s.index, "points": [list(p) for p in run.points], "score": run.score}
        for s in sources
        if s.index in planes
        for run in s.transits
    ]
    return {
        "coverage": report,
        "clips": clips,
        **({"icePlanes": planes} if planes else {}),
        **({"transits": motion} if motion else {}),
    }
