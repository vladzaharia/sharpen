"""One attempt per container. Keep raw video local until the final cuts are known."""

from __future__ import annotations

import os
import re
import shutil
import sys
from collections.abc import Callable
from concurrent.futures import Future, ThreadPoolExecutor, wait
from contextlib import closing, nullcontext, suppress
from functools import partial
from itertools import islice
from math import degrees
from pathlib import Path
from time import monotonic
from typing import Any, Self

import reviewer
import vision
from livebarn import LiveBarnError
from reviewer.advice import Spent
from reviewer.contract import Record, Scope, topics
from reviewer.evidence import batch_scope
from reviewer.frames import eligible
from reviewer.passes import Passes
from reviewer.providers import Ask, unasked
from vision import board, chip, numbers, pace, times
from vision.joins import End
from vision.media import VisionError, join, probe
from vision.pucks import Pucks
from vision.record import build
from vision.record.sightings import Sightings
from vision.rinkmap import Rink
from vision.shape import CANVAS, FULL

from . import again, cache, closeups, evidence, game_record, pieces, stills, weights
from .citations import annotate
from .contract import (
    EXTRA,
    REVIEW_FIELDS,
    VISION_FIELDS,
    JobError,
    own_replay,
    require,
    validate,
    whole_film,
)
from .cut import MAX_WAIT_SECONDS, SHORT_SECONDS
from .director import Observation
from .keep import Keep
from .media import Halves, RecordingGate, Usage, acquire
from .moments import replay_moments
from .puck_paths import PuckPath, puck_paths
from .replay_delivery import OwnArchive, _direct, cameras, deliver
from .replay_plan import check_times, context_seconds
from .report import coverage, publish, publish_clip, timed_evidence, within
from .screening import (
    MINIMUM_SECONDS,
    STRONG_SECONDS,
    Screening,
    measured,
    review_order,
)

_DELIVERY = 150
# Kept from the record for the questions about its moments.
_ADVICE = 480


# How far a film's own map may be off the span of its shape, in degrees.
_SPAN_OFF = 2
# The finders and the judge of the search.
_PUCK = "puck-b", "puck-c", "puck-judge"
# The search of a game read for its record alone picks and cuts plays as any other, or it
# looks at no film at all. One is the fewest; nothing shows it.
_RECORD_CLIPS = 1
# What the runner gives a job that names no window of its own.
_RUNNER_SECONDS = 6 * 3600
# Kept after a record made beside the review: room for the stage it may still be in
# when its time is up.
_AFTER_RECORD = 10
# Movies drawn beside the record: each keeps two processors busy, and so may the record.
_BESIDE_RECORD = min(chip.TOGETHER, (chip.cpus() - 2) // 2)


def _review_until(
    job: Record, deadline: float | None, archive: OwnArchive, clips: int
) -> float | None:
    if deadline is None:
        return None
    reserve = _DELIVERY
    if "screenWindows" in job and job["level"] != "own":
        # No footage has been selected yet. Allow for the first successful
        # review. Reserve each additional interval only when it can be kept.
        reserve += 2 * min(job["endsAt"] - job["startsAt"], 180)
    elif (
        # An archive-first replay is made beside the search: none is left to make.
        not job.get("archiveFirst")
        and not archive.index
        and not job["upgrade"]
        and (job["kind"] != "practice" or own_replay(job))
    ):
        reserve += min(2 * job["footageMinutes"] * 60, 2 * clips * 180)
    return deadline - reserve


def _scout_until(
    job: Record, deadline: float, retained: list[Record], current: Record
) -> float:
    return deadline - _DELIVERY - 2 * context_seconds(job, [*retained, current])


def _record_room(job: Record, puck: int) -> float:
    """What the record needs after the clips beyond the time kept for one review pair:
    an archive-first job makes it beside the review, any other after it. Beside it there
    is still a clip to render between the last wave of the ranking and the pair."""
    made = game_record.seconds(job) + puck
    return max(pace.CLIP_SECONDS, made - STRONG_SECONDS) if job.get("archiveFirst") else made


def _advice_room(job: Record, puck: int) -> float:
    """What the questions take after the record. Without the puck it has no moments."""
    return _ADVICE if job.get("advice") and puck else 0


def _record(
    job: Record,
    archive: OwnArchive,
    replay: Record,
    sources: list[int],
    inputs: list[Record],
    pano: set[int],
    deadline: float | None,
    keep: int = 0,
) -> None:
    """Make the record beside the replay's maps, for mapped film read whole."""
    try:
        unlensed = (archive.whole - pano).intersection(sources)
        if not whole_film(job) or ("lens" not in replay and not unlensed):
            return
        # Never time that delivery, or keep seconds of later work, will need.
        puck = build.PUCK_SECONDS if archive.pucks is not None else 0
        made = game_record.seconds(job) + puck
        if job.get("archiveFirst"):
            made = max(made, STRONG_SECONDS)  # The review beside it takes as long.
        until = monotonic() + made
        if deadline is not None:
            until = min(until, deadline - _DELIVERY - keep)
        if until <= monotonic():
            return
        sightings = _sightings(archive, replay, sources)
        try:
            of = {**evidence.versions(True), **weights.ran()}
        except Exception:  # noqa: BLE001 - the replay and review stand without them
            of = {}
        reader = numbers.reader()
        upto = reader.read_upto() if reader else None
        if upto is not None:
            of["read"] = str(int(upto))
        archive.record = game_record.record(
            job,
            inputs,
            pano | archive.whole,
            archive.planes,
            replay,
            sources,
            archive.dest,
            of,
            archive.hints,
            archive.reads,
            until,
            worn=archive.cloth.worn,
            sightings=sightings,
            known=archive.rinks,
            make=job["again"]["make"] if "again" in job else None,
            stretches=again.stretches(job, inputs) if "again" in job else None,
            boards=archive.boards,
        )
    finally:
        if archive.boards is not None:
            archive.boards.close()  # Hundreds of megabytes of pictures.


class _Beside:
    """What is made while the plays are read: the record, and each kept clip with its
    stills. Leaving waits for all that is under way, and after a failure begins no more.
    """

    def __init__(self, record: Callable[[], None], keep: Callable[[Record], None]) -> None:
        self._keep = keep
        self._pools = ThreadPoolExecutor(1), ThreadPoolExecutor(max(1, _BESIDE_RECORD))
        self._record = self._pools[0].submit(record)
        self._clips: list[Future[None]] = []

    def __enter__(self) -> Self:
        return self

    def __exit__(self, failure: type[BaseException] | None, *_: object) -> None:
        for pool in reversed(self._pools):
            pool.shutdown(cancel_futures=failure is not None)

    def kept(self, row: Record) -> None:
        self._clips.append(self._pools[1].submit(self._make, row))

    def _make(self, row: Record) -> None:
        if _BESIDE_RECORD < 1:
            wait([self._record])  # Too few processors for both.
        self._keep(row)

    def result(self) -> None:
        for made in (self._record, *self._clips):
            made.result()


def _record_alone(
    job: Record,
    archive: OwnArchive,
    inputs: list[Record],
    pano: set[int],
    observations: list[Observation],
    dest: Path,
    deadline: float | None,
    stopped: Callable[[], bool],
) -> None:
    """The record of a game, and nothing else of its film.

    The record is made from the replay's maps and pieces, so they are made and then removed.
    """
    found = (archive.hints, archive.heard, archive.reads, archive.cloth, archive.whole, archive.view)
    if "again" in job:  # The stored pieces are the replay.
        index, sources = again.layout(job)
        replay = _direct(index, sources, pano, observations, dest, [], *found)
    else:
        replay, sources = deliver(inputs, job, [], dest, pano, observations, *found)
    if replay is not None:
        _record(job, archive, replay, sources, inputs, pano, deadline)
    if "again" in job and "record" in archive.record:
        head = archive.record["record"]
        maps = again.finish(job, dest.parent.parent, dest, head, stopped)
        archive.record["maps"] = maps
    for path in dest.iterdir() if dest.exists() else ():
        if path.name != "record":
            if path.is_dir():
                shutil.rmtree(path)
            else:
                path.unlink()
    # A game without a record leaves nothing: the caller is told, not handed an empty review.
    require("record" in archive.record, "no_record")


def _given(job: Record, raw: Path, gate: RecordingGate | None, usage: Usage) -> list[Record]:
    """A whole film, its pieces handed over at `/give` before the order: the one input there is.

    Several are joined without encoding any picture, so the disk holds the film twice for a moment.
    """
    require(gate is not None, "invalid_input")
    pieces = job["whole"]
    parts = [(gate.whole(p["file"]), p["offset"]) for p in pieces]
    path = parts[0][0]

    def checked(part: Path, piece: Record) -> Video:
        source = {"path": str(part), "angle": "rink", "offset": 0}
        film = probe(0, source, panorama=True, ordered=True)
        # A length nobody measured is the game's own: a cut may start and end that much inside it.
        short = MAX_WAIT_SECONDS + SHORT_SECONDS if piece.get("nominal") else 1
        length = film.duration_ms / 1000
        require(piece["seconds"] - short <= length <= piece["seconds"] + 1, "whole_broken")
        return film

    if len(parts) == 1:
        try:
            checked(path, pieces[0])
        except VisionError:
            raise JobError("whole_broken") from None
    else:
        path = raw / "rink.mp4"
        need = sum(part.stat().st_size for part, _ in parts) + 1024**2
        require(shutil.disk_usage(path.parent).free >= need, "whole_disk")
        sizes = set()
        try:
            for (part, _), piece in zip(parts, pieces, strict=True):
                film = checked(part, piece)
                require(
                    # The cameras' film has reordered pictures, so a cut piece begins about
                    # 0.1 s after zero: the delay its second picture is shown with.
                    abs(film.container_start) <= 0.25
                    and film.codec == "h264"
                    and film.panorama is not None,
                    "whole_broken",
                )
                sizes.add(film.panorama.native)
            require(len(sizes) == 1, "whole_broken")
            join(parts, path, 0)
        except VisionError:
            path.unlink(missing_ok=True)  # What it wrote is not the disk's to lack.
            full = shutil.disk_usage(path.parent).free < need
            raise JobError("whole_disk" if full else "whole_broken") from None
        for part, _ in parts:
            part.unlink()
    usage.committed = True
    return [{"path": str(path), "angle": "rink", "offset": pieces[0]["offset"]}]


def _candidate(job: Record, root: Path) -> None:
    """A second reading names its networks: the handed-over files must be those."""
    for part, net in job.get("weights", {}).items():
        # "puck": the order's old word for the judge.
        model = weights.ready(root, "puck-judge" if part == "puck" else part)
        require(model is not None and model.sha == net["sha256"], "invalid_weights")


def _puck_models(root: Path) -> list[weights.Model] | None:
    """The finders' files and the judge's: all of them, or the record has no puck."""
    models = [model for part in _PUCK if (model := weights.ready(root, part)) is not None]
    return models if len(models) == len(_PUCK) else None


def _confirm_lens(
    job: Record,
    inputs: list[Record],
    archive: OwnArchive,
    pano: set[int],
    deadline: float | None,
) -> None:
    """A span other than half round is a shape's, not a camera's: only the film's own map
    can confirm it. A film without one that does gets no lens.
    """
    if archive.view == FULL:
        return
    wanted = {
        i for i in pano if "path" in inputs[i] and not game_record.usual(job, inputs, i)
    }
    until = monotonic() + game_record.SECONDS
    if deadline is not None:
        until = min(until, deadline - _DELIVERY)
    rinks = game_record.find_rinks(job, inputs, wanted, frozenset(), until, archive.rinks)
    if monotonic() < until:  # A search cut short may have seen fewer pictures.
        archive.rinks.update(rinks)
    # A camera of two lenses has no one span: its `pixel` holds in the middle only. A shape
    # that such films have must not get into SPANS without a test of its own here.
    sure = {
        i
        for i, rink in rinks.items()
        if abs(degrees(rink.camera.pixel * CANVAS[0]) - archive.view[0]) <= _SPAN_OFF
    }
    if off := wanted - sure:
        print("replay_no_lens span", file=sys.stderr)
        pano -= off


def _finders(
    job: Record,
    inputs: list[Record],
    whole: set[int],
    seconds: int,
    until: float,
    known: dict[int, Rink],
) -> Pucks | None:
    """The puck finders beside the search, where they cost it nothing.

    That is Apple's chip. On processors they take longer than all the rest of the job, so
    there the record has no puck. A window shorter than the film has no room for them.
    """
    left = until - monotonic()
    if not chip.HERE or not whole_film(job) or not whole or left < seconds:
        return None
    models = _puck_models(Path(os.environ["HONE_MODELS"]).parent)
    if models is None:
        return None
    try:
        found = monotonic() + game_record.SECONDS
        here = {i for i in whole if "path" in inputs[i]}
        rinks = game_record.find_rinks(job, inputs, here, frozenset(), found)
        if monotonic() < found:  # A search cut short may have seen fewer pictures.
            known.update(rinks)
        # Snow over the dots hides our own rink from that search, and its ice plane names it
        # only when the film was seen. So the finders look at an unknown sheet as at ours. If
        # it is another, the record has no map, or one of its own, and so no wrong place.
        if (ours := game_record.own_rink()) is not None:
            usual = {i for i in here if game_record.usual(job, inputs, i)}
            rinks |= {i: ours for i in usual - rinks.keys()}
        # The camera that made the first half hour makes the later ones. The record looks for
        # each one's own map, and leaves out what was seen where the camera had turned.
        if 0 in rinks:
            rinks |= dict.fromkeys(whole - here, rinks[0])
        finders = Pucks(models[0].data, models[1].data, rinks, seconds)
    except Exception:  # noqa: BLE001 - the review and the record stand without them
        print("puck_finders_failed", file=sys.stderr)
        chip.left(_PUCK[:2])
        return None
    return finders if finders.up else None


def _boards(job: Record, work: Path) -> board.Boards | None:
    """The scoreboards of all rinks we know. With one file missing there are none: its rink
    would pass for one that we do not know."""
    if not whole_film(job):
        return None
    root = Path(os.environ["HONE_MODELS"]).parent
    files = [weights.ready(root, part) for part in weights.PARTS if weights.is_board(part)]
    known = [board.opened(file.data) for file in files if file is not None]
    return board.Boards(known, work) if len(known) == len(files) else None


def _sightings(archive: OwnArchive, replay: Record, sources: list[int]) -> Sightings | None:
    if archive.pucks is None:
        return None
    try:
        models = _puck_models(Path(os.environ["HONE_MODELS"]).parent)
        seen = archive.pucks.seen(replay["parts"], sources, replay["seconds"])
    except Exception:  # noqa: BLE001 - the rest of the record stands without the puck
        seen = models = None
    if seen is None or models is None:
        print("record_no_puck", file=sys.stderr)
        return None
    for part, model in zip(_PUCK, models, strict=True):
        weights.opened(part, model.sha)
    return Sightings(*seen, models[2].data)


def _candidates(
    job: Record,
    scope: Scope,
    raw: Path,
    work: Path,
    usage: Usage,
    gate: RecordingGate | None,
    inputs: list[Record],
    pano: set[int],
    observations: list[Observation],
    archive: OwnArchive,
    deadline: float | None,
    puck: int,
    export_by: float,
    overtime: float,
    ask: Ask,
    halves: Halves,
    cutting: vision.Cutting,
) -> tuple[Record, list[Record], Record | None]:
    if job["upgrade"]:
        require(list(raw.iterdir()) == [raw / "cache"], "invalid_cache")
        report, clips = cache.unpack(raw / "cache", work, job, scope)
        return report, clips, None
    if "whole" in job:
        inputs.extend(_given(job, raw, gate, usage))
    else:
        inputs.extend(acquire(job, raw, usage, gate, halves))
    # A record's replay is planned after the search: a film it would refuse is refused before.
    if job.get("recordOnly") and "again" not in job and all("path" in raw for raw in inputs):
        check_times(inputs, job)
    films = inputs
    present = next((i for i, raw in enumerate(inputs) if "path" not in raw), len(inputs))
    spans: dict[int, tuple[int, int]] = {}
    whole, lens = cameras(job, inputs[:present], spans)
    archive.view = next(iter(spans.values()), archive.view)
    # One provider camera made every half hour, so those still on their way are as the first.
    later = set(range(present, len(inputs)))
    whole |= later if 0 in whole else set()
    lens |= later if 0 in lens else set()
    pano.update(lens)
    archive.whole.update(whole)
    options = {k: job[k] for k in VISION_FIELDS if k in job}
    # The signed offset locates the first video exposure. Only the job's
    # schedule can authorize the interval scanned and sent for review.
    options["gameSeconds"] = job["endsAt"] - job["startsAt"]
    if job.get("recordOnly"):
        # Only the search of a team's own film follows its people and reads their numbers.
        options |= {"level": "own", "maxClips": _RECORD_CLIPS}
        if own_replay(job):
            # Read again, as it was the first time: only a search for five clips or more tells
            # the goal posts of a session from people. None is chosen or cut.
            options |= {"maxClips": 5, "advice": True}
    if scope.level == "medium" and job["maxClips"]:
        # The optional upgrade packet must never change which clips are
        # offered to the current review or how many audit slots it gets.
        options["reviewClips"] = job["maxClips"]
        options["maxClips"] += EXTRA
    if job.get("recording"):
        options["coverage"] = "full"
        if job["recording"]["view"] == "pano":
            options["providerStart"] = len(job["feeds"])
    if whole:
        # A mixed job can have unmarked 2:1 uploads. Only cameras known to
        # show the whole rink may use native panorama detection.
        if len(whole) == len(inputs):
            options["panorama"] = True
        else:
            inputs = [{**raw, "panorama": i in whole} for i, raw in enumerate(inputs)]

    kept: list[Future[None]] = []

    def record(made: Callable[[], None] | None = None) -> Future[None]:
        """Start the recording beside the search, once. `made` is told when it is done."""
        if not kept:
            args = films, job, gate, usage.downloads, deadline, halves
            kept.append(beside.submit(archive.prepare, *args))
        if made is not None:
            kept[0].add_done_callback(lambda _: made())
        return kept[0]

    def observe(index: int, at: float, tracks: list[list[int]], cut: bool) -> None:
        if kept and kept[0].done():
            kept[0].result()  # A recording that cannot be kept ends the search at once.
        if index in whole and 0 <= at < options["gameSeconds"]:
            observations.append((index, at, tracks, cut))

    def ended(index: int, ends: list[End]) -> None:
        for end in ends if index in whole else ():
            for at, number, sure in end.numbers:
                archive.heard.setdefault((index, end.path), {})[at] = number, sure
            for at, name, trunk in end.cloth:
                archive.cloth.seen.setdefault((index, end.path), {})[at] = name, trunk

    def until() -> float | None:
        # The recording is kept, and its room in the window known, before any model call.
        # One so late that the wait would cost clips is awaited after them instead.
        spare = None
        if job.get("archiveFirst"):
            clips = job["maxClips"] * pace.CLIP_SECONDS
            spare = export_by - clips - pace.ranking(options["gameSeconds"]) - monotonic()
            spare = max(0, spare)
        late = not wait([record()], spare).done
        if not late:
            record().result()
        end = _review_until(job, deadline, archive, job["maxClips"])
        # The record begins after the screening and the clips, beside the review.
        if end is not None and (late or archive.index) and whole:
            found = puck if pucks is not None else 0
            end -= _record_room(job, found) + _advice_room(job, found)
        return end

    def is_kept() -> bool:
        # From then on `until` waits for nothing.
        return bool(kept) and kept[0].done() and kept[0].exception() is None

    hooks: Record = {"observe": observe, "ended": ended} if whole else {}
    hooks["cutting"] = cutting
    if deadline is not None:
        hooks["overtime"] = overtime
        if job.get("archiveFirst"):
            # The search starts it, once it has timed its blank looks.
            hooks["recording"] = record
    if present < len(inputs):
        assert halves.order is not None
        latest = pace.last(export_by, 0 if job.get("advice") else options["maxClips"])

        def search_until(i: int) -> float:
            # As the search's own end, for the film before this half hour.
            before = inputs[i]["offset"] if "screenWindows" in job else 0
            asked = screening.frames.asked if screening is not None else 0
            return latest - pace.ranking(min(options["gameSeconds"], before) - asked)

        # Once the search's time is up it waits for no later half hour.
        coming = pieces.inputs(halves.order, None if deadline is None else search_until)
        hooks["arriving"] = islice(coming, present, None)
    receipt = None
    screening: Screening | None = None
    wanted_s = options["gameSeconds"]
    pucks = _finders(job, inputs, archive.whole, wanted_s, export_by, archive.rinks) if puck else None
    if pucks is not None:
        hooks["pucks"] = archive.pucks = pucks
    if boards := _boards(job, work):
        hooks["boards"] = archive.boards = boards
    # Leaving waits for the recording, so it also survives a failed search.
    with ThreadPoolExecutor(max_workers=1) as beside:
        if "recording" not in hooks:
            record()
        if halves.fetch:
            _stand_by(gate, record(), deadline)
        if deadline is not None:
            # It counts from the start of the search, which the stand-by can put off.
            hooks["export_in"] = export_by - monotonic()
        try:
            if "screenWindows" in job:
                screening = Screening(
                    work, job, usage, options.get("providerStart"), until, ask, is_kept
                )
                with closing(screening):
                    proposal = vision.process(
                        inputs, work, options, screening=screening, **hooks
                    )
                require(screening.receipt is not None, "invalid_coverage")
                receipt = screening.receipt
            else:
                proposal = vision.process(inputs, work, options, **hooks)
        finally:
            if pucks is not None:
                pucks.end()
                times.put("puck_held", pucks.held.value)
                if pucks.lost:
                    chip.left(_PUCK[:2])
            record()  # A search that failed before it started the recording leaves one too.
        record().result()
    if halves.order is not None:
        # What the search did not come to is filled in too: the replay reads this list.
        needed = None if deadline is None else deadline - _DELIVERY
        for i, film in enumerate(halves.records(films, needed)):
            films[i].update(film)
        halves.check()
    if pano and whole_film(job):
        planes = proposal.get("icePlanes")
        if isinstance(planes, list):
            archive.planes = frozenset(i for i in planes if type(i) is int and i in pano)
            archive.transits = proposal.get("transits")
    return coverage(proposal["coverage"], job), proposal["clips"], receipt


def _stand_by(
    gate: RecordingGate | None, recording: Future[None], deadline: float | None
) -> None:
    """Hold the search until the caller says to go on, or the recording fails."""
    wake = getattr(gate, "wake", None)
    require(wake is not None, "invalid_input")
    recording.add_done_callback(lambda _: wake())
    seconds = _RUNNER_SECONDS if deadline is None else deadline - _DELIVERY - monotonic()
    read = gate.stand_by(
        lambda: recording.done() and recording.exception() is not None, max(0, seconds)
    )
    if recording.done():
        recording.result()
    require(read, "time_limit")


def _run(
    root: Path,
    job: Record,
    usage: Usage,
    gate: RecordingGate | None,
    archive: OwnArchive,
    ask: Ask,
    halves: Halves,
    cutting: vision.Cutting,
) -> Record:
    scope = validate(job)
    deadline = monotonic() + job["windowSeconds"] if "windowSeconds" in job else None
    if "screenWindows" in job and deadline is not None:
        # Decline a window that cannot hold a single round before acquiring
        # recordings. A full own-game master is staged before model calls.
        needed = MINIMUM_SECONDS + _DELIVERY
        if scope.level == "own":
            needed += _record_room(job, 0)
        else:
            needed += 2 * min(180, job["endsAt"] - job["startsAt"])
        require(job["windowSeconds"] >= needed, "timeout")
    raw, work, out = root / "raw", root / "work", root / "out"
    work.mkdir()
    out.mkdir()
    inputs: list[Record] = []
    pano: set[int] = set()
    observations: list[Observation] = []
    # The clips are rendered by then.
    export_by = (deadline or monotonic() + _RUNNER_SECONDS) - _DELIVERY
    overtime = 0.0
    # An order for advice reads no clips: it asks about moments of the record.
    limit = 0 if job.get("advice") else job["maxClips"]
    # What the record needs beside its own seconds, where the finders of the puck may run.
    puck = build.PUCK_SECONDS if chip.HERE and whole_film(job) and _puck_models(root) else 0
    if deadline is not None:
        # The record and one model reading follow too. A window with no room for
        # them is left as it is: the review says so itself if it cannot run.
        until = _review_until(job, deadline, archive, job["maxClips"])
        screened = "screenWindows" in job
        last = until - STRONG_SECONDS - screened * MINIMUM_SECONDS
        # The puck is the first to give way: it is looked for only beside a whole search.
        if last - _record_room(job, puck) < monotonic() + job["endsAt"] - job["startsAt"]:
            puck = 0
        room = _record_room(job, puck)
        # The questions take what is left over, never the search's time.
        advice = _advice_room(job, puck)
        if last - room - advice >= monotonic() + job["endsAt"] - job["startsAt"]:
            room += advice
        # A window with little room: the record gives way, then the search, never
        # the review's pair, nor the ranking's room before it.
        latest = until - (MINIMUM_SECONDS + room if screened else STRONG_SECONDS)
        end = max(last - room, min(latest, monotonic() + game_record.seconds(job)))
        if end > monotonic():
            export_by = end
        # The last wave needs its room ahead of it. Once it is ranked, clips can use it.
        overtime = max(0, until - room - STRONG_SECONDS - _AFTER_RECORD - export_by)
    # The search of the film comes first, then its ranking: reading numbers gives way.
    ranked = pace.ranking(job["endsAt"] - job["startsAt"]) if "screenWindows" in job else 0
    numbers.finish_by(pace.last(export_by, limit) - ranked)
    _candidate(job, root)
    kept = Keep(job["keep"], work, out / "made") if "whole" in job else None
    # A league film's lessons are taken while it is searched and its record is made.
    with kept or nullcontext():
        report, candidates, receipt = _candidates(
            job,
            scope,
            raw,
            work,
            usage,
            gate,
            inputs,
            pano,
            observations,
            archive,
            deadline,
            puck,
            export_by,
            overtime,
            ask,
            halves,
            cutting,
        )
        _confirm_lens(job, inputs, archive, pano, deadline)
        if job.get("recordOnly"):
            cutting.stop()  # Its clip is shown to nobody.
            stopped = lambda: getattr(gate, "closing", False)
            dest = out / "replay"
            _record_alone(job, archive, inputs, pano, observations, dest, deadline, stopped)
            if kept:
                files = kept.write(archive.record, dest / "record")
                return {"state": "complete", "files": files, **usage.counters()}
            return {
                "state": "complete",
                "coverage": report,
                "clips": [],
                "reviewed": 0,
                "verificationMicros": 0,
                "cache": False,
                **archive.record,
                **usage.counters(),
            }
    archive.direct(pano, observations)
    seen = set()
    for clip in candidates:
        eligible(clip)  # validates id and clock, quality remains the reviewer's decision
        require(
            clip["id"] not in seen
            and within(clip, report)
            and timed_evidence(clip)
            and (clip["angle"] == "rink" or scope.goalies),
            "invalid_clip",
        )
        seen.add(clip["id"])

    advice = bool(job.get("advice"))
    offered = candidates[:limit]
    options = {k: job[k] for k in REVIEW_FIELDS if k in job}
    options["keepAnswers"] = True
    if usage.passes.on:
        options["passes"] = usage.passes
    if receipt is not None:
        offered = review_order(offered)
        options["measureReview"] = True
        options["openaiMicros"] -= usage.openai
    if deadline is not None:
        # Reserve time to deliver retained media, including the entire scout
        # context. Never borrow from that time to start another model pair.
        if receipt is not None and scope.level != "own":
            fixture = {k: job[k] for k in ("startsAt", "endsAt", "kind", "level")}
            options["scoutUntil"] = partial(_scout_until, fixture, deadline)
        else:
            options["reviewUntil"] = _review_until(job, deadline, archive, len(offered))

    def cut(clip: Record) -> bool:
        there = cutting.wait(clip)
        if not there and cutting.failure:
            raise reviewer.ReviewError("cancelled")
        return there

    options["cut"] = cut

    def read() -> Record:
        # An unexpected adapter crash between dispatch and the final meter must
        # leave the reservation held, even if the process can still answer /status.
        usage.asking = True
        try:
            with times.span("reading"):
                result = reviewer.review(offered, work, options, ask=ask)
        except reviewer.ReviewError as exc:
            usage.add_models(job, exc.openaiMicros, exc.uncertain)
            cutting.stop()
            if not cutting.done() and cutting.failure:
                raise cutting.failure from None  # What ended the reading.
            raise
        usage.add_models(job, result["openaiMicros"])
        if not cutting.done() and cutting.failure:
            raise cutting.failure
        return result

    made: dict[str, Record] = {}
    drawn: dict[str, list[list[Any]]] = {}
    drawing = stills.Allowance(deadline)
    originals = {clip["id"]: clip for clip in offered}
    if index := archive.index:
        batch, registry = batch_scope(scope, offered), topics()

        def record() -> None:
            # It has the processors after the clips, and is not made for a job they fail.
            if not cutting.done():
                return
            try:
                _record(
                    job,
                    archive,
                    index,
                    archive.sources,
                    inputs,
                    pano,
                    deadline,
                    _AFTER_RECORD,
                )
            except Exception:  # noqa: BLE001 - the review is paid for, the replay stands
                archive.record = {}
                shutil.rmtree(archive.dest / "record", ignore_errors=True)
                print("record_failed", file=sys.stderr)

        def keep(row: Record) -> None:
            if not cutting.done():
                return  # The job ends with the cut's failure.
            original = originals[row["id"]]
            clip = publish_clip(row, original, work, out, batch, registry, cutting.movie)
            if clip is None:
                return
            with times.span("stills"):
                drawn[clip["id"]] = stills.draw(
                    out, clip, original, index, archive.sources, pano, drawing
                )
            made[clip["id"]] = clip

    else:

        def record() -> None:
            pass  # It follows the replay, which is not made yet.

        def keep(row: Record) -> None:
            if cutting.done():  # The clip will be shown: its movie, while it is read.
                cutting.movie(originals[row["id"]])

    # A review that fails or runs to its limit keeps the record too.
    with _Beside(record, keep) as beside:
        options["kept"] = beside.kept
        result = {"clips": [], "reviewed": 0, "verificationMicros": 0} if advice else read()
    beside.result()
    # Those that the size limit left out were never offered.
    offered, candidates = ([c for c in rows if cutting.wait(c)] for rows in (offered, candidates))
    if receipt is not None:
        receipt.update(measured(result, offered))
    # A movie made only now has the job's time, less what the replay still needs.
    by = None
    if deadline is not None and receipt is not None and scope.level != "own":
        kept = [originals[r["id"]] for r in result["clips"] if r["id"] in originals]
        by = deadline - _DELIVERY // 2 - 2 * context_seconds(fixture, kept)
    elif deadline is not None:
        by = _review_until(job, deadline, archive, len(offered)) + _DELIVERY // 2
    movie = partial(cutting.movie, by=by)
    clips = publish(result, offered, work, out, scope, made, movie)
    # A clip or two may have no movie. A review that has none to show at all has failed.
    require(bool(clips) or not result["clips"], "render_failed")
    replay: Record | None
    if archive.index:
        replay, sources = archive.index, archive.sources
    else:
        replay, sources = deliver(
            inputs,
            job,
            clips,
            out / "replay",
            pano,
            observations,
            archive.hints,
            archive.heard,
            archive.reads,
            archive.cloth,
            archive.whole,
            archive.view,
        )
        if replay is not None:
            _record(job, archive, replay, sources, inputs, pano, deadline)
    moments: list[Record] = []
    paths: list[PuckPath] = []
    if replay is not None:
        moments = replay_moments(result, offered, scope, replay, sources)
        if archive.planes:
            paths = puck_paths(archive.transits, replay, sources, archive.planes, observations)
        annotate(clips, offered, scope, replay, sources, pano, out / "replay")
        # The maps of a film without a lens were for the record alone.
        for part, source in enumerate(sources):
            if source not in pano:
                (out / "replay" / f"{part}.json").unlink(missing_ok=True)
    shutil.rmtree(raw)
    pending = (
        cache.retained_candidates(candidates[limit:], clips, offered, replay, sources=sources)
        if scope.level == "medium"
        else []
    )
    if job["upgrade"] and not result["reviewed"]:
        pending = candidates
    cached = cache.pack(root / "packet", work, job, scope, report, pending) if pending else 0
    with times.span("stills"):
        pictured = stills.cut(
            out, clips, offered, moments, replay, sources, pano, job["upgrade"], drawing, drawn
        )
    kept = evidence.record(out, job, result, offered, candidates, clips, observations)
    # A handed-over file that ran takes the place of the image's hash for its part.
    if "versions" in kept and not job["upgrade"]:
        kept["versions"].update(weights.ran())
    told: list[Record] = []
    if advice and replay is not None:
        # Asked last: nothing that can fail the job follows an answer that was paid for.
        spent = Spent()
        usage.asking = True
        told = closeups.advise(
            job,
            archive.record,
            archive.dest,
            replay,
            sources,
            pano,
            list(archive.rinks.values()),
            ask,
            usage.passes,
            None if deadline is None else deadline - _DELIVERY,
            spent,
        )
        usage.add_models(job, spent.micros)
        result["verificationMicros"], result["crossChecks"] = spent.check, spent.checks
    return {
        "state": "complete",
        "coverage": report,
        "clips": clips,
        **({"highlights": moments} if moments else {}),
        **({"puckPaths": paths} if paths else {}),
        "reviewed": result["reviewed"],
        **({"advice": told} if advice else {}),
        **({"offered": result["offered"]} if "offered" in result else {}),
        "verificationMicros": result["verificationMicros"],
        **({"crossChecks": result["crossChecks"]} if "crossChecks" in result else {}),
        **({"screening": receipt} if receipt is not None else {}),
        "cache": cached > 0,
        **({"cachedClips": cached} if cached else {}),
        **({"replay": replay} if replay else {}),
        **archive.record,
        **({"stills": pictured} if pictured else {}),
        **kept,
        **usage.passes.receipt(),
        **usage.counters(),
    }


def execute(
    root: Path,
    job: Record,
    gate: RecordingGate | None = None,
    ask: Ask = unasked,
    halves: Halves | None = None,
) -> Record:
    halves = halves or Halves()
    usage = Usage(passes=Passes(on="passOver" in job))
    archive = OwnArchive(root / "out" / "replay")
    weights.forget()
    numbers.forget()
    times.forget()
    os.environ["HONE_MODELS"] = str(root / "weights")
    try:
        # Left before the half hours are: no clip is still being cut from their films.
        with vision.Cutting() as cutting:
            return _run(root, job, usage, gate, archive, ask, halves, cutting)
    except (JobError, LiveBarnError, reviewer.ReviewError, vision.VisionError) as failure:
        code = failure.code
    except Exception:  # noqa: BLE001 - seal third-party errors at the HTTP boundary
        # Untrusted payloads, parser diagnostics or provider URLs must never
        # reach logs, tracebacks or the HTTP caller.
        code = "processing_failed"
    finally:
        # A film still being brought is over: its parts are refused from here on.
        if halves.film:
            halves.film.fail(JobError("incomplete"))
        # Nor is anything more bought for a job that failed.
        halves.stop(JobError("incomplete"))
        # Nothing is counted or deleted while a half hour is still being bought or cut.
        if not halves.close():
            usage.buying = True
        if archive.boards is not None:
            archive.boards.close()  # A job without a record has them still.
        times.end()
        job.clear()
        for folder in ("raw", "work", "film"):
            shutil.rmtree(root / folder, ignore_errors=True)
    if archive.index is None:
        shutil.rmtree(root / "out", ignore_errors=True)
    else:
        # Only the fully encoded team rink recording survives. No clips,
        # private reviews, samples or unpublished maps may escape on failure.
        for path in (root / "out").iterdir():
            if path != archive.dest:
                if path.is_dir():
                    shutil.rmtree(path, ignore_errors=True)
                else:
                    path.unlink(missing_ok=True)
        if "lens" not in archive.index:
            for path in archive.dest.glob("*.json"):
                path.unlink(missing_ok=True)
    with suppress(OSError):
        (root / "packet").unlink(missing_ok=True)
    return {
        "state": "failed",
        "error": code if re.fullmatch("[a-z_]{1,64}", code) else "processing_failed",
        "committed": usage.committed,
        **({"replay": archive.index} if archive.index else {}),
        **(archive.record if archive.index else {}),
        # A question that nobody confirmed keeps its hold, whatever ended the job.
        "uncertain": usage.uncertain or usage.passes.held > 0,
        **usage.counters(),
    }
