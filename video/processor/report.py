"""Explicit allowlists for the status response and exported vision media."""

from __future__ import annotations

from collections.abc import Callable
from pathlib import Path

from reviewer.contract import SIDES, Record, Scope, integer, shirt_color, topics
from reviewer.control import MAX_SAMPLES, MAX_VISIBLE, NEUTRAL, interval, skaters
from reviewer.evidence import batch_scope, paired, repeated, tracks
from reviewer.frames import numeric

from .contract import NAME, JobError, require
from .media import check_clip, source_path

CLIP_FIELDS = ("id", "angle", "start", "end", "at")


def coverage(data: Record, job: Record) -> Record:
    seconds = job["endsAt"] - job["startsAt"]
    ranges = data["intervals"]
    require(
        data["complete"] is False
        and data["mode"] in ("full", "clips")
        and integer(data["sampledFrames"], 500_000)
        and numeric(data["seconds"], 0, seconds)
        and isinstance(ranges, list)
        and len(ranges) <= 32,
        "invalid_coverage",
    )
    spans = []
    last = 0
    total = 0.0
    for span in ranges:
        start, end = span["start"], span["end"]
        require(
            numeric(start, last, seconds) and numeric(end, start, seconds) and end > start,
            "invalid_coverage",
        )
        spans.append({"start": start, "end": end})
        last = end
        total += end - start
    require(abs(total - data["seconds"]) < 0.001, "invalid_coverage")
    cut = {"cut": data["cut"]} if numeric(data.get("cut"), 0, seconds) else {}
    return cut | {
        "complete": False,
        "mode": data["mode"],
        "sampledFrames": data["sampledFrames"],
        "seconds": data["seconds"],
        "intervals": spans,
    }


def within(clip: Record, report: Record) -> bool:
    return any(
        span["start"] <= clip["start"] <= clip["at"] < clip["end"] <= span["end"]
        for span in report["intervals"]
    )


def timed_evidence(clip: Record) -> bool:
    """Check every proposed view before the first model request, including upgrades."""
    frames = clip.get("frames")
    if not isinstance(frames, list) or not 3 <= len(frames) <= 8:
        return False
    times: list[float] = []
    for frame in frames:
        if not isinstance(frame, dict) or "at" not in frame:
            return False
        at = frame["at"]
        if not numeric(at, clip["start"], clip["end"]) or at == clip["end"]:
            return False
        if times and at <= times[-1]:
            return False
        times.append(at)
    return (
        clip["at"] in times[1:-1]
        and (
            "detailAt" not in clip
            or (numeric(clip["detailAt"], times[1], times[-2]) and clip["detailAt"] in times)
        )
        and all(p["at"] in times for p in clip.get("puckCandidates", []))
        and all(
            all(p["at"] in times for p in track.get("observations", []))
            and all(
                isinstance(values, list)
                and all(numeric(t, times[0], times[-1]) and t in times for t in values)
                for values in (
                    track.get("sideEvidence", []),
                    track.get("numberEvidence", []),
                    track.get("sweaterEvidence", []),
                )
            )
            for track in clip.get("tracks", [])
        )
    )


def _read(row: Record, clip: Record, scope: Scope, registry: dict[str, Record]) -> Record:
    side, metric = row["side"], row["metric"]
    require(
        side in ("home", "away")
        and metric in registry
        and scope.allows(metric, registry[metric]["kind"], side, clip["angle"])
        and numeric(row["at"], clip["start"], clip["end"])
        and row["at"] < clip["end"]
        and (row["observed"] is None or type(row["observed"]) is bool)
        and numeric(row["confidence"], 0, 1)
        and numeric(row["sideConfidence"], 0, 1),
        "invalid_result",
    )
    result = {
        k: row[k] for k in ("metric", "side", "at", "observed", "confidence", "sideConfidence")
    }
    if "sequence" in row:
        sequence = row["sequence"]
        require(isinstance(sequence, dict), "invalid_result")
        before, after = sequence.get("before"), sequence.get("after")
        require(
            row["observed"] is not None
            and row["confidence"] >= 0.8
            and row["sideConfidence"] >= 0.9
            and clip["start"] >= 0
            and numeric(before, clip["start"], row["at"])
            and numeric(after, row["at"], clip["end"])
            and before < row["at"] < after < clip["end"]
            and timed_evidence(clip)
            and {before, row["at"], after} <= {frame["at"] for frame in clip["frames"]},
            "invalid_result",
        )
        result["sequence"] = {"before": before, "after": after}
    number, unit = row.get("number"), row.get("unit")
    sweater = row.get("sweater") if scope.session else None
    if scope.open_ice:
        require(
            "unit" not in row
            and (row["observed"] is None or (number is not None and "seenAt" in row)),
            "invalid_result",
        )
    if scope.session:
        if number is None and unit is None:
            require("sweater" not in row, "invalid_result")
        else:
            require(shirt_color(sweater), "invalid_result")
            result["sweater"] = sweater
    if "seenAt" in row:
        require(number is not None, "invalid_result")
    if number is not None or unit is not None:
        require(
            scope.level == "own"
            and side == scope.side
            and row["observed"] is not None
            and row["confidence"] >= 0.8
            and row["sideConfidence"] >= 0.9
            and timed_evidence(clip),
            "invalid_result",
        )
        actors = tracks(clip, scope)
        goalie = registry[metric]["kind"] == "goalie"
        if number is not None:
            require(
                integer(number, 99)
                and numeric(row.get("numberConfidence"), 0.92, 1)
                and repeated(paired(scope, actors, number, goalie, sweater, row["at"])),
                "invalid_result",
            )
            result.update(number=number, numberConfidence=row["numberConfidence"])
            if "seenAt" in row:
                seen = row["seenAt"]
                require(
                    isinstance(seen, list)
                    and len(seen) == 2
                    and all(
                        numeric(t, clip["start"], clip["end"]) and t < clip["end"] for t in seen
                    )
                    and seen[0] < seen[1]
                    and repeated(set(seen))
                    and set(seen) <= {frame["at"] for frame in clip["frames"]}
                    and set(seen) <= paired(scope, actors, number, goalie, sweater, row["at"]),
                    "invalid_result",
                )
                result["seenAt"] = list(seen)
        if unit is not None:
            require(
                not goalie
                and isinstance(unit, list)
                and 2 <= len(unit) <= 5
                and all(integer(n, 99) for n in unit)
                and len(set(unit)) == len(unit)
                and scope.permits_unit(number, set(unit), sweater)
                and repeated(
                    set.intersection(
                        *(paired(scope, actors, n, False, sweater, row["at"]) for n in unit)
                    )
                ),
                "invalid_result",
            )
            result["unit"] = unit
    return result


def _samples(
    rows: object, clip: Record, original: Record, scope: Scope, registry: dict[str, Record]
) -> list[Record]:
    if not isinstance(rows, list) or len(rows) > MAX_SAMPLES:
        raise JobError("invalid_result")
    if not rows:
        return []
    reads = [r for r in clip["reads"] if registry[r["metric"]]["kind"] != "goalie"]
    require(clip["angle"] == "rink" and reads, "invalid_result")
    known = {jersey for read in reads for jersey in skaters(read, scope)}
    frames = {frame["at"] for frame in original["frames"]}
    actors = tracks(original, scope)
    kits = [a.kit for a in actors if repeated(a.kit)]
    require(
        scope.session
        or (scope.colors and set(scope.colors["home"]) != set(scope.colors["away"]) and kits),
        "invalid_result",
    )
    result = []
    last = clip["start"]
    for row in rows:
        require(isinstance(row, dict), "invalid_result")
        start, end, state = row.get("start"), row.get("end"), row.get("control")
        require(
            interval(start, end, clip)
            and start >= last
            and start in frames
            and end in frames
            and state in (*SIDES, *NEUTRAL),
            "invalid_result",
        )
        last = end
        pair = {start, end}
        sweater = row.get("sweater") if scope.session else None
        if scope.session:
            require(shirt_color(sweater), "invalid_result")
        visible = row.get("visible", [])
        require(
            isinstance(visible, list)
            and len(visible) <= MAX_VISIBLE
            and all(integer(n, 99) and (n, sweater) in known for n in visible)
            and len(set(visible)) == len(visible),
            "invalid_result",
        )
        item = {"start": start, "end": end, "control": state}
        linked = set(visible)
        if "number" in row:
            number = row["number"]
            require(
                state == scope.side
                and integer(number, 99)
                and (number, sweater) in known
                and number in linked,
                "invalid_result",
            )
            item["number"] = number
        if scope.session:
            require("number" in item and len(linked) == 1, "invalid_result")
            item["sweater"] = sweater
        elif state in SIDES:
            require(any(pair <= kit for kit in kits), "invalid_result")
        for number in linked:
            refs = paired(scope, actors, number, False, sweater)
            require(repeated(refs) and pair <= refs, "invalid_result")
        if visible:
            item["visible"] = sorted(visible)
        result.append(item)
    return result


def publish_clip(
    row: Record,
    original: Record,
    root: Path,
    out: Path,
    scope: Scope,
    registry: dict[str, Record],
    movie: Callable[[Record], bool] = lambda _: True,
) -> Record | None:
    """One kept clip, checked and moved. `scope` is that of its whole batch.
    `movie` makes the clip's film if it has none yet. None: there is no film to show."""
    require(
        all(original[k] == row[k] for k in CLIP_FIELDS)
        and integer(row["score"], 100)
        and isinstance(row["reads"], list)
        and 1 <= len(row["reads"]) <= 32,
        "invalid_result",
    )
    clip = {k: original[k] for k in CLIP_FIELDS}
    clip["score"] = row["score"]
    clip["reads"] = [_read(r, original, scope, registry) for r in row["reads"]]
    if "samples" in row:
        spans = _samples(row["samples"], clip, original, scope, registry)
        if spans:
            clip["samples"] = spans
    if not movie(original):
        return None
    source = source_path(root, original["path"])
    check_clip(source, clip["end"] - clip["start"])
    source.replace(out / original["id"])
    return clip


def publish(
    result: Record,
    offered: list[Record],
    root: Path,
    out: Path,
    scope: Scope,
    made: dict[str, Record] | None = None,
    movie: Callable[[Record], bool] = lambda _: True,
) -> list[Record]:
    """The kept clips in their order. `made` are those published with their own answer."""
    scope = batch_scope(scope, offered)
    sources = {clip["id"]: clip for clip in offered}
    rows = result["clips"]
    checks = result.get("crossChecks", result["reviewed"])
    require(
        integer(result["reviewed"], len(offered))
        and integer(checks, result["reviewed"])
        and isinstance(rows, list)
        and len(rows) <= checks,
        "invalid_result",
    )
    registry = topics()
    clips = []
    for row in rows:
        key = row["id"]
        require(
            isinstance(key, str) and NAME.fullmatch(key) and key in sources, "invalid_result"
        )
        original = sources.pop(key)
        clip = (made or {}).get(key) or publish_clip(
            row, original, root, out, scope, registry, movie
        )
        if clip:
            clips.append(clip)
    return clips
