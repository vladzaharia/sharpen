"""Choose source-backed before, focal and after views from continuous fragments."""

from __future__ import annotations

import hashlib
from dataclasses import dataclass, field
from statistics import median

from . import strip
from .continuity import Hint, conflicts, independent, sustained
from .media import Record, Source
from .tracking import Sample

WINDOW_MS = 8000


@dataclass(slots=True)
class Proposal:
    source: Source
    end_pts: int
    anchor: Sample
    frames: list[Sample]
    keys: list[int]
    quality: float
    signature: bytes
    token: str
    refused: set[int] = field(default_factory=set)
    hints: dict[int, Hint] = field(default_factory=dict)
    strip: strip.Strip | None = None

    def lane(self, key: int) -> int:
        if not self.source.review_sweaters:
            return {"home": -1, "away": -2}.get(self.labels(key, "side")[0] or "", 0)
        colors = {
            p.sweater
            for s in self.frames
            if (p := s.players.get(key)) is not None and p.number is not None and p.sweater
        }
        return next(iter(colors)) if len(colors) == 1 else 0

    @property
    def start_ms(self) -> int:
        return self.frames[0].ms

    @property
    def end_ms(self) -> int:
        return self.source.at(self.end_pts)

    def labels(self, key: int, field: str) -> tuple[str | None, list[float]]:
        reads = [(s, getattr(s.players[key], field)) for s in self.frames if key in s.players]
        visible = [(s, value) for s, value in reads if value is not None]
        if not visible or len({value for _, value in visible}) != 1:
            return None, []
        if field == "number":
            if key in self.refused or (
                self.source.disputed and (visible[0][1], self.lane(key)) in self.source.disputed
            ):
                return None, []
            visible = [
                (s, s.players[key].number) for s in independent([s for s, _ in visible], key)
            ]
            if not visible:
                return None, []
        first, last = visible[0][0], visible[-1][0]
        if not sustained(self.source, first, last):
            return None, []
        return visible[0][1], [self.source.review_at(s.pts) for s, _ in visible]

    def _sweater(self, key: int, number: str | None) -> Record:
        if not self.source.review_sweaters or number is None:
            return {}
        # Only exposures with both readings on the identical measured box
        # can be cited. Reject a switch even when the digits never change.
        times = set(self.labels(key, "number")[1])
        seen = [
            s
            for s in self.frames
            if (p := s.players.get(key)) is not None
            and p.number == number
            and p.sweater
            and self.source.review_at(s.pts) in times
        ]
        if (
            len(seen) < 2
            or not sustained(self.source, seen[0], seen[-1])
            or len({s.players[key].sweater for s in seen}) != 1
        ):
            return {}
        return {
            "sweater": seen[0].players[key].sweater,
            "sweaterEvidence": [self.source.review_at(s.pts) for s in seen],
        }

    def focus_print(self, key: int) -> str | None:
        number = self.labels(key, "number")[0]
        if not self.source.review_sweaters:
            return number
        color = self._sweater(key, number).get("sweater")
        return f"{number}@{color}" if color else None

    def evidence(self, expected: str | None, skaters_only: bool) -> list[Record]:
        w, h = self.source.width, self.source.height
        tracks = []
        for key in self.keys:
            observations = []
            for sample in self.frames:
                if key not in sample.players:
                    continue
                x, y, bw, bh = sample.players[key].box
                observations.append(
                    {
                        "at": self.source.review_at(sample.pts),
                        "box": [round(p, 5) for p in (x / w, y / h, bw / w, bh / h)],
                    }
                )
            if len(observations) < 2:
                continue
            number, number_at = self.labels(key, "number")
            side, side_at = self.labels(key, "side")
            if skaters_only or (expected and expected != side):
                side, side_at = None, []
            tracks.append(
                {
                    "id": f"t{self.source.index + 1}-{key}",
                    "observations": observations,
                    "side": side,
                    "sideEvidence": side_at,
                    "number": number,
                    "numberEvidence": number_at,
                    **self._sweater(key, number),
                    **({"visual": self.hints[key].as_record()} if key in self.hints else {}),
                }
            )
        return tracks


def _representative(samples: list[Sample], anchor: Sample, key: int) -> list[Sample]:
    before, after = anchor.ms - samples[0].ms, samples[-1].ms - anchor.ms
    # Keep both ends, separated number readings when present, and enough
    # surrounding ice for a reviewer to check a change of direction.
    choices = [anchor, samples[0], samples[-1]]
    visible = [s for s in samples if key in s.players]
    reads = [s for s in visible if s.players[key].number]
    if reads:
        # Prefer a pair carrying both kit and print over an isolated
        # glimpse of the digits at the edge of the same sequence.
        both = [
            s
            for s in reads
            if s.players[key].sweater
            or (s.players[key].stamp is not None and s.players[key].side)
        ]
        if len(both) >= 2 and both[-1].ms - both[0].ms >= 400:
            reads = both
        choices.extend([reads[0], reads[-1]])
    choices.extend([visible[0], visible[-1]])
    distances = (
        -before * 0.5,
        after * 0.5,
        -before * 0.17,
        after * 0.17,
        -before * 0.75,
        after * 0.75,
    )
    choices.extend(min(samples, key=lambda s: abs(s.ms - anchor.ms - d)) for d in distances)
    distinct: dict[bytes, Sample] = {}
    for sample in choices:
        distinct.setdefault(sample.signature, sample)
        if len(distinct) == 8:
            break
    return sorted(distinct.values(), key=lambda s: s.ms)


def _active_tracks(
    src: Source, samples: list[Sample]
) -> tuple[dict[int, list[Sample]], dict[int, float]]:
    by_key: dict[int, list[Sample]] = {}
    for sample in samples:
        for key in sample.players:
            by_key.setdefault(key, []).append(sample)
    active = {}
    for key, seen in by_key.items():
        if len(seen) < 3 or seen[-1].ms - seen[0].ms < 400:
            continue
        move = sum(s.movement.get(key, 0) for s in seen[1:])
        if move < 0.12 or move / (len(seen) - 1) < 0.016:
            continue
        height = median(s.players[key].box[3] for s in seen) / src.height
        detail = median(s.players[key].sharpness for s in seen)
        readings = sum(s.players[key].number is not None for s in seen)
        active[key] = (
            min(1, height * 8)
            + min(1, len(seen) / 9)
            + min(1, detail / 180)
            + 0.5 * (readings >= 2)
        )
    return by_key, active


def propose(src: Source, samples: list[Sample], end_pts: int) -> Proposal | None:
    refused = conflicts(src, samples)
    if len(samples) < 5 or samples[-1].ms - samples[0].ms < 1000:
        return None
    by_key, active = _active_tracks(src, samples)
    if not active:
        return None
    mid = (samples[0].ms + samples[-1].ms) / 2
    options = []
    for sample in samples:
        if min(sample.ms - samples[0].ms, samples[-1].ms - sample.ms) < 400:
            continue
        for key in sample.players.keys() & active.keys():
            if not by_key[key][0].ms < sample.ms < by_key[key][-1].ms:
                continue
            priority = (
                active[key]
                + min(0.35, sample.movement.get(key, 0))
                + 0.20 * bool(sample.pucks)
                - abs(sample.ms - mid) / 1600
            )
            options.append((priority, sample.ms, key, sample))
    if not options:
        return None
    _, _, key, anchor = max(options)
    frames = _representative(samples, anchor, key)
    if (
        len(frames) < 4
        or frames[0].ms >= anchor.ms
        or frames[-1].ms <= anchor.ms
        or not any(key in s.players and s.ms < anchor.ms for s in frames)
        or not any(key in s.players and s.ms > anchor.ms for s in frames)
    ):
        return None
    seen = by_key[key]
    lead, tail = anchor.ms - samples[0].ms, samples[-1].ms - anchor.ms
    player = anchor.players[key]
    span = seen[-1].ms - seen[0].ms
    # Technical legibility and continuity only. No score for an inferred
    # hockey action, its success, a person's identity or a presumed role.
    readable = player.box[3] >= src.height * 0.078 and player.sharpness >= 65
    quality = (25 if readable else 12.5) + (20 if lead >= 1000 else 10)
    quality += (20 if span >= 1200 else 10) + (15 if tail >= 1000 else 7.5)
    quality += 20 if len(active) <= 4 and span >= 1200 else 10
    if quality < 65:
        return None
    signature = frames[0].signature + anchor.signature + frames[-1].signature
    digest = hashlib.sha256(signature).hexdigest()[:16]
    token = f"{src.angle}-{src.index + 1}-{anchor.ms}-{digest}"
    keys = sorted(active, key=lambda k: (k != key, -active[k], k))[:16]
    return Proposal(
        src,
        end_pts,
        anchor,
        frames,
        keys,
        quality,
        signature,
        token,
        refused,
        strip=_strip(src, samples, anchor, frames[0].pts, end_pts),
    )


def _strip(
    src: Source, samples: list[Sample], anchor: Sample, start_pts: int, end_pts: int
) -> strip.Strip | None:
    if not (src.panorama and src.window):
        return None
    try:
        return strip.plan(
            [(s.pts, s.ms, s.goalies) for s in samples],
            src.window.pts,
            float(src.time_base) * 1_000_000,
            src.panorama.size,
            anchor.pts,
            start_pts,
            end_pts,
        )
    except Exception:  # noqa: BLE001 - an extra picture never ends the film job
        return None
