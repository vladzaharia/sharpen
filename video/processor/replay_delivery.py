"""Keep the director on the exact retained exposures of the chosen master."""

from __future__ import annotations

import sys
from bisect import bisect_right
from collections.abc import Collection
from pathlib import Path

from reviewer.contract import Record
from vision import times
from vision.board import Boards
from vision.media import probe
from vision.pucks import Pucks
from vision.record.build import Reads
from vision.rinkmap import Rink
from vision.selection import SCOUT_CONTEXT_SECONDS
from vision.shape import FULL

from .director import Cloth, Heard, Hints, Observation, direct_replay
from .media import Halves, RecordingGate
from .replay import build_replay, grow_replay


def cameras(
    job: Record, inputs: list[Record], spans: dict[int, tuple[int, int]] | None = None
) -> tuple[set[int], set[int]]:
    """Inputs that show the whole rink, and those of them the replay lens fits."""
    # A 2:1 frame alone does not prove a particular projection. A goalie
    # camera or a cropped upload must never inherit another feed's lens.
    # Any other shape needs values for its own camera: its replay stays flat.
    first = len(job["feeds"])
    provider = (job.get("recording") or {}).get("view") == "pano"
    whole, lens = set(), set()
    named = None  # The span the index names.
    for i, raw in enumerate(inputs):
        ordered = i >= first and provider
        if raw["angle"] != "rink" or not (
            ordered or (i < first and job["feeds"][i].get("panorama") is True)
        ):
            continue
        shape = probe(i, raw, panorama=True, ordered=ordered).panorama
        if not shape:
            print("record_no_rink flat", file=sys.stderr)
            continue
        whole.add(i)
        # One index names one span: a film of another stays plain.
        if shape.span and named in (None, shape.span):
            named = shape.span
            lens.add(i)
            if spans is not None:
                spans[i] = shape.span
    return whole, lens


def _retained(
    index: Record, sources: list[int], exposures: list[Observation], scout: list[Record]
) -> list[Observation]:
    parts = index["parts"]
    starts = [round(p["start"] * 1_000_000) for p in parts]
    ends = [a + round(p["seconds"] * 1_000_000) for a, p in zip(starts, parts, strict=True)]
    boundaries = sorted(
        {
            round(t * 1_000_000)
            for c in scout
            if c["angle"] == "rink"
            for t in (c["start"] - SCOUT_CONTEXT_SECONDS, c["end"] + SCOUT_CONTEXT_SECONDS)
        }
    )
    result: list[Observation] = []
    last = -1
    for src, at, tracks, cut in sorted(exposures, key=lambda x: x[1]):
        stamp = round(at * 1_000_000)
        part = bisect_right(starts, stamp) - 1
        if part < 0 or stamp >= ends[part] or sources[part] != src or parts[part].get("plain"):
            continue
        # Do not let smoothing or tracking IDs cross a viewer permission change,
        # even when both clips share one continuous sequence of source frames.
        section = bisect_right(boundaries, stamp)
        result.append((src, at, tracks, cut or section != last))
        last = section
    return result


def _direct(
    index: Record,
    sources: list[int],
    pano: set[int],
    observations: list[Observation],
    dest: Path,
    scout: list[Record],
    hints: Hints,
    heard: Heard,
    reads: Reads,
    cloth: Cloth,
    whole: Collection[int] = (),
    view: tuple[int, int] = FULL,
) -> Record:
    """whole: the whole-rink films. One that is not 2:1 gets maps too, for the record
    alone: its parts stay plain and it names no lens, so no viewer reads them."""
    shown = pano.union(whole)
    if shown.isdisjoint(sources):
        return index
    # The running master may already be in use. Stage all part metadata
    # separately so even an interrupted map write leaves that index intact.
    parts = [
        dict(part) if source in shown else {**part, "plain": True}
        for part, source in zip(index["parts"], sources, strict=True)
    ]
    mapped = {**index, "parts": parts}
    samples = _retained(mapped, sources, observations, scout)
    hints.update(
        direct_replay(
            mapped, samples, dest, pano=True, heard=heard, reads=reads, cloth=cloth, view=view
        )
    )
    if pano.isdisjoint(sources):
        return index
    mapped["parts"] = [
        part if source in pano else {**part, "plain": True}
        for part, source in zip(mapped["parts"], sources, strict=True)
    ]
    return mapped


class OwnArchive:
    """A validated, silent rink recording can survive a lost coaching pass."""

    def __init__(self, dest: Path) -> None:
        self.dest = dest
        # What the game's record is made from, and the record once made.
        self.hints: Hints = {}
        self.heard: Heard = {}  # Number readings of the scan, in memory alone.
        self.reads: Reads = {}  # The same under the ids of the replay's maps.
        self.cloth = Cloth()
        self.record: Record = {}
        self.index: Record | None = None
        self.sources: list[int] = []
        self.planes: frozenset[int] = frozenset()
        self.whole: set[int] = set()  # Every whole-rink film, with a lens or not.
        self.view = FULL  # What the films with a lens span.
        self.transits: object = None
        self.pucks: Pucks | None = None
        self.boards: Boards | None = None
        self.rinks: dict[int, Rink] = {}  # Found for the puck, so the record need not look again.

    def prepare(
        self,
        inputs: list[Record],
        job: Record,
        gate: RecordingGate | None,
        downloads: int,
        deadline: float | None = None,
        halves: Halves | None = None,
    ) -> None:
        if not job.get("archiveFirst"):
            return
        with times.span("rec"):
            if halves is None or halves.order is None:
                index = build_replay(
                    inputs, job, [], self.dest, sources=self.sources, deadline=deadline
                )
            else:
                index = self._grow(inputs, job, gate, deadline, halves)
        if index is None:
            return
        self.index = index
        ready = getattr(gate, "master_ready", None)
        if ready:
            # The base index is immutable. Lens and map publication happens
            # only after every corrected view has been rendered and checked.
            if halves is None or halves.order is None:
                ready(dict(index), downloads)
            else:
                ready(dict(index), halves.held, **halves.said())

    def _grow(
        self,
        inputs: list[Record],
        job: Record,
        gate: RecordingGate | None,
        deadline: float | None,
        halves: Halves,
    ) -> Record | None:
        ready = getattr(gate, "master_ready", None)

        def published(index: Record) -> None:
            halves.listed(len(index["parts"]))
            # The finished one is published by the caller, once.
            if ready and index.get("more") and halves.told():
                ready(index, halves.held, **halves.said())

        return grow_replay(
            halves.records(inputs, deadline),
            len(inputs),
            job,
            self.dest,
            sources=self.sources,
            deadline=deadline,
            published=published,
            handed=halves.handed,
        )

    def direct(self, pano: set[int], observations: list[Observation]) -> None:
        if self.index:
            self.index = _direct(
                self.index,
                self.sources,
                pano,
                observations,
                self.dest,
                [],
                self.hints,
                self.heard,
                self.reads,
                self.cloth,
                self.whole,
                self.view,
            )


def deliver(
    inputs: list[Record],
    job: Record,
    clips: list[Record],
    dest: Path,
    pano: set[int],
    observations: list[Observation],
    hints: Hints | None = None,
    heard: Heard | None = None,
    reads: Reads | None = None,
    cloth: Cloth | None = None,
    whole: Collection[int] = (),
    view: tuple[int, int] = FULL,
) -> tuple[Record | None, list[int]]:
    sources: list[int] = []
    with times.span("rec"):
        index = build_replay(inputs, job, clips, dest, sources=sources)
    if index:
        scout = [] if job["level"] == "own" else clips
        index = _direct(
            index,
            sources,
            pano,
            observations,
            dest,
            scout,
            {} if hints is None else hints,
            heard or {},
            {} if reads is None else reads,
            cloth or Cloth(),
            whole,
            view,
        )
    return index, sources
