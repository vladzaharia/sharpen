"""Local game film to reviewable evidence. All paths returned are output-relative."""

from __future__ import annotations

import hashlib
import os
import shutil
import tempfile
from collections import Counter
from dataclasses import replace
from pathlib import Path

import cv2 as cv

from .end_motion import EndScan
from .index import collect, coverage
from .jersey import palette
from .media import MAX_FEED_MS, US, Record, VisionError, probe, render
from .selection import Pick, select
from .tracking import Observer

__all__ = ["VisionError", "process"]

MAX_CLIPS = 192
MAX_INPUTS = 12
MAX_OUTPUT_BYTES = 2 * 1024**3
cv.setNumThreads(2)


def _evidence(pick: Pick, root: Path, expected: str | None, skaters_only: bool) -> Record:
    p = pick.item
    src = p.source
    key = "c-" + hashlib.sha256(p.token.encode()).hexdigest()[:16]
    folder = root / key
    folder.mkdir()
    relative = f"{root.name}/{key}"
    detail = pick.detail if skaters_only else None
    if detail and detail.omit is not None:
        p = replace(p, frames=[s for s in p.frames if s.pts != detail.omit])
    stills = [s.pts for s in p.frames]
    if detail and detail.pts not in stills:
        stills = sorted([*stills, detail.pts])
    render(src, folder, p.frames[0].pts, p.end_pts, stills)
    return {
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


def _export(
    picks: list[Pick], output: Path, expected: str | None, skaters_only: bool
) -> list[Record]:
    if not picks:
        return []
    output.mkdir(mode=0o700, parents=True, exist_ok=True)
    # An isolated directory per invocation prevents stale files from a previous
    # job becoming evidence. Remove only this invocation's files on failure.
    root = Path(tempfile.mkdtemp(dir=output, prefix="vision-"))
    clips = []
    size = 0
    try:
        for pick in picks:
            clip = _evidence(pick, root, expected, skaters_only)
            clips.append(clip)
            size += sum(f.stat().st_size for f in (root / clip["id"]).iterdir())
            if size > MAX_OUTPUT_BYTES:
                raise VisionError("output_limit")
        return clips
    except BaseException:
        shutil.rmtree(root, ignore_errors=True)
        raise


def _focus_numbers(links: object) -> set[str] | None:
    if links is None:
        return None
    if not isinstance(links, list):
        raise VisionError("invalid_numbers")
    seen: Counter[int] = Counter()
    for link in links:
        if (
            not isinstance(link, dict)
            or type(link.get("number")) is not int
            or not 0 <= link["number"] <= 99
        ):
            raise VisionError("invalid_numbers")
        seen[link["number"]] += 1
    return {str(n) for n, count in seen.items() if count == 1}


def _validate(
    inputs: list[Record], output_dir: str | os.PathLike[str], options: Record
) -> tuple[int, str, str | None]:
    if not isinstance(inputs, list) or not inputs or not all(isinstance(i, dict) for i in inputs):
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
    return maximum, kind, expected


def _abstentions(report: Record, clips: list[Record], limits: list[str], has_colors: bool) -> None:
    if len(report["intervals"]) > 1:
        limits.append("Recording gaps were excluded.")
    if not clips:
        limits.append("No sufficiently clear continuous window.")
    elif not any(t["number"] for c in clips for t in c["tracks"]):
        limits.append("No jersey number had two separated, agreeing readings.")
    if clips and has_colors and not any(t["side"] for c in clips for t in c["tracks"]):
        limits.append("No uniform match had two separated, agreeing views.")


def process(
    inputs: list[Record],
    output_dir: str | os.PathLike[str],
    options: Record,
    *,
    observe: Observer | None = None,
) -> Record:
    """Return private clip and image references plus unconfirmed visual hypotheses.

    Inputs have local path, signed game-relative offset (seconds) and angle
    ("rink" or "goalie"). options.maxClips is a ceiling, not a quota. Only the
    caller may declare coverage="full"; even then no live-play census is implied.
    Seconds in the manifest include the offset. Boxes are normalized x,y,w,h.

    gameSeconds restricts every source to [0, gameSeconds) before sampling.
    For Medium, reviewClips restricts selection for the current review.
    Only nearby candidates for a later review can fill the remaining slots.
    Per-input panorama flags override the global default for exact 2:1 rink
    inputs. providerStart is the first appended provider master, if any.
    observe(index, at, tracks, cut) receives every sampled rink frame before
    selection. Rows are [source-local id, x, y, w, h] on a 3840x1920 canvas.
    A gap or scene cut breaks links. No observations are added to the report.
    On supported skater-only panoramas a second in-memory view of the ends
    can prioritize existing windows. It does not change the coverage clock.
    """
    maximum, kind, expected = _validate(inputs, output_dir, options)
    if observe is not None and not callable(observe):
        raise VisionError("invalid_options")
    if maximum == 0:
        return {
            "coverage": coverage([], False, 0),
            "clips": [],
            "limitations": ["No review budget."],
        }
    skaters_only = kind == "scrimmage"
    goalie_review = not skaters_only and options.get("level", "own") == "own"
    limits = [
        "Sampled footage only. Live time, possession and event totals are unknown.",
        "Tracks, jersey readings and puck candidates require review. No identities are assigned.",
        "Officials and bench traffic can appear in tracks. Dark objects can resemble the puck.",
    ]
    try:
        numbers = _focus_numbers(options.get("numbers"))
        colors = palette(options.get("jerseyColors"))
        if skaters_only or kind == "practice":
            expected, colors = None, None
            limits.append(
                "Skater-only scrimmage. No home or away labels or goalie review."
                if skaters_only
                else "No home or away labels in practice."
            )
        panorama = options.get("panorama") is True
        sources = [
            probe(i, raw, panorama=raw.get("panorama", panorama)) for i, raw in enumerate(inputs)
        ]
        if "gameSeconds" in options:
            for source in sources:
                source.restrict(inputs[source.index]["offset"], options["gameSeconds"])
                # This cue was tested on 30 Hz panoramas without goaltenders.
                # Never use it on a flat, reduced, scouted or unscheduled feed.
                if (
                    skaters_only
                    and options.get("level", "own") == "own"
                    and maximum >= 5
                    and source.panorama == (3840, 1920)
                    and source.angle == "rink"
                    and 29.9 <= source.fps <= 30.1
                ):
                    source.end_scan = EndScan()
        if not goalie_review:
            sources = [s for s in sources if s.angle == "rink"]
        if colors is not None:
            limits.append(
                "Uniform colors are suggestions. A scheduled side cannot identify a team on film."
            )
        if any(s.angle == "goalie" for s in sources):
            limits.append(
                "Behind-net timing uses the supplied offset. Synchronization and ends are unverified."
            )
        report, proposals = collect(
            sources,
            colors,
            options.get("coverage") == "full",
            limits,
            observe,
            provider_start=options.get("providerStart"),
        )
        clips = _export(
            select(proposals, maximum, expected, numbers, review_limit=options.get("reviewClips")),
            Path(output_dir).absolute(),
            expected,
            skaters_only,
        )
    except cv.error:
        raise VisionError("vision_failed") from None
    except OSError:
        raise VisionError("media_io") from None
    _abstentions(report, clips, limits, colors is not None)
    return {"coverage": report, "clips": clips, "limitations": list(dict.fromkeys(limits))}
