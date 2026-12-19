"""Explicit allowlists for the status response and exported vision media."""

from __future__ import annotations

from pathlib import Path

from reviewer.contract import SIDES, Record, Scope, integer, topics
from reviewer.control import MAX_SAMPLES, MAX_VISIBLE, NEUTRAL, interval, skaters
from reviewer.evidence import repeated, tracks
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
    return {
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
            and all(t in times for t in track.get("sideEvidence", []))
            and all(t in times for t in track.get("numberEvidence", []))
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
    if scope.level == "own" and side == scope.side:
        number = row.get("number")
        if number is not None:
            require(
                integer(number, 99)
                and number in scope.numbers
                and numeric(row["numberConfidence"], 0, 1),
                "invalid_result",
            )
            result.update(number=number, numberConfidence=row["numberConfidence"])
        unit = row.get("unit")
        if unit is not None:
            require(
                isinstance(unit, list)
                and 2 <= len(unit) <= 5
                and all(integer(n, 99) and scope.numbers.get(n) is False for n in unit)
                and len(set(unit)) == len(unit),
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
    known = {n for read in reads for n in skaters(read, scope)}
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
        visible = row.get("visible", [])
        require(
            isinstance(visible, list)
            and len(visible) <= MAX_VISIBLE
            and all(integer(n, 99) and n in known for n in visible)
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
                and number in known
                and number in linked,
                "invalid_result",
            )
            item["number"] = number
        if scope.session:
            require("number" in item and len(linked) == 1, "invalid_result")
        elif state in SIDES:
            require(any(pair <= kit for kit in kits), "invalid_result")
        for number in linked:
            matches = [a for a in actors if a.number == number]
            require(
                len(matches) == 1
                and repeated(matches[0].digits)
                and pair <= matches[0].digits
                and (scope.session or (repeated(matches[0].kit) and pair <= matches[0].kit)),
                "invalid_result",
            )
        if visible:
            item["visible"] = sorted(visible)
        result.append(item)
    return result


def publish(
    result: Record, offered: list[Record], root: Path, out: Path, scope: Scope
) -> list[Record]:
    sources = {clip["id"]: clip for clip in offered}
    rows = result["clips"]
    require(
        integer(result["reviewed"], len(offered))
        and isinstance(rows, list)
        and len(rows) <= result["reviewed"],
        "invalid_result",
    )
    registry = topics()
    clips = []
    for row in rows:
        key = row["id"]
        require(isinstance(key, str) and NAME.fullmatch(key) and key in sources, "invalid_result")
        original = sources.pop(key)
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
        source = source_path(root, original["path"])
        check_clip(source, clip["end"] - clip["start"])
        source.replace(out / key)
        clips.append(clip)
    return clips
