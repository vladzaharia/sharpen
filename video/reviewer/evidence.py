"""Corroborate the blind reads against the exact source views sent for review."""

from __future__ import annotations

import re
from dataclasses import dataclass
from itertools import combinations

from .contract import PRESSURE, Record, ReviewError, Scope, integer
from .control import Anchors, samples, skaters
from .frames import Frame, numeric


def repeated(times: set[float]) -> bool:
    return len(times) >= 2 and round((max(times) - min(times)) * 1000) >= 400


@dataclass(frozen=True, slots=True)
class Track:
    seen: set[float]
    kit: set[float]
    number: int | None
    digits: set[float]


def tracks(clip: Record, scope: Scope) -> list[Track]:
    rows = clip.get("tracks", [])
    if not isinstance(rows, list) or len(rows) > 16:
        raise ReviewError("invalid_clip")
    result = []
    for row in rows:
        if not isinstance(row, dict):
            raise ReviewError("invalid_clip")
        observations = row.get("observations")
        if not isinstance(observations, list):
            continue
        seen = {
            point["at"]
            for point in observations
            if isinstance(point, dict) and numeric(point.get("at"), clip["start"], clip["end"])
        }
        kit = row.get("sideEvidence", [])
        digits = row.get("numberEvidence", [])
        if not isinstance(kit, list) or not isinstance(digits, list):
            continue
        number = row.get("number")
        result.append(
            Track(
                seen,
                {t for t in kit if numeric(t, clip["start"], clip["end"]) and t in seen}
                if row.get("side") == scope.side
                else set(),
                int(number)
                if isinstance(number, str) and re.fullmatch("0|[1-9][0-9]?", number)
                else None,
                {t for t in digits if numeric(t, clip["start"], clip["end"]) and t in seen},
            )
        )
    return result


def _citations(frames: list[Frame], a: Record, b: Record, field: str) -> set[float]:
    times = {frame.at for frame in frames}
    for row in (a, b):
        refs = row.get(field)
        if (
            not isinstance(refs, list)
            or not all(integer(i, len(frames)) and i > 0 for i in refs)
            or len(set(refs)) != len(refs)
        ):
            return set()
        times.intersection_update(frames[i - 1].at for i in refs)
    return times


def _identity(
    scope: Scope,
    frames: list[Frame],
    actors: list[Track],
    a: Record,
    b: Record,
    goalie: bool,
    at: float,
) -> Record:
    if (
        scope.level != "own"
        or not all(integer(r.get("numberConfidence"), 100) for r in (a, b))
        or min(a["numberConfidence"], b["numberConfidence"]) < 92
    ):
        return {}
    refs = _citations(frames, a, b, "digits")
    kit = _citations(frames, a, b, "kit")

    def visible(n: int) -> set[float]:
        matches = [track for track in actors if track.number == n]
        if len(matches) != 1 or scope.numbers.get(n) is not goalie:
            return set()
        track = matches[0]
        if at not in track.seen or (not scope.session and not repeated(track.kit & kit)):
            return set()
        return refs & track.digits

    identity: Record = {}
    number = a.get("number")
    if (
        integer(number, 99)
        and integer(b.get("number"), 99)
        and number == b["number"]
        and repeated(visible(number))
    ):
        identity["number"] = number
        identity["numberConfidence"] = min(a["numberConfidence"], b["numberConfidence"]) / 100

    if goalie:
        return identity
    for row in (a, b):
        unit = row.get("unit")
        if (
            not isinstance(unit, list)
            or not 2 <= len(unit) <= 5
            or not all(integer(n, 99) for n in unit)
            or len(set(unit)) != len(unit)
        ):
            return identity
    group = set(a["unit"])
    # Every member must actually be seen together, twice.
    if (
        group == set(b["unit"])
        and ("number" not in identity or identity["number"] in group)
        and repeated(set.intersection(*(visible(n) for n in group)))
    ):
        identity["unit"] = sorted(group)
    return identity


def _conflicts(a: Record, b: Record) -> bool:
    # Each packet is one attempt, even if two metrics cite adjacent decisions.
    if a["side"] != b["side"]:
        return False
    metrics = {a["metric"], b["metric"]}
    if metrics == PRESSURE:
        return True
    x, y = a.get("number"), b.get("number")
    identified = integer(x, 99) and integer(y, 99)
    if metrics == {"onTime", "offside"}:
        both_yes = all(row["observed"] in ("yes", True) for row in (a, b))
        return both_yes and not (identified and x != y)
    # Offering or receiving this pass and making it are different roles.
    return "retrieval" in metrics and bool(metrics & {"support", "touch"}) and identified and x == y


def _consistent(rows: dict[tuple[str, str], Record]) -> dict[tuple[str, str], Record]:
    blocked: set[tuple[str, str]] = set()
    for a, b in combinations(rows, 2):
        if _conflicts(rows[a], rows[b]):
            blocked.update((a, b))
    return {key: row for key, row in rows.items() if key not in blocked}


def _index(
    answer: Record, scope: Scope, topics: dict[str, Record], angle: str, count: int
) -> dict[tuple[str, str], Record]:
    result: dict[tuple[str, str], Record] = {}
    rows = answer.get("reads")
    if not isinstance(rows, list) or len(rows) > 3:
        return {}
    for row in rows:
        if not isinstance(row, dict):
            continue
        metric = row.get("metric")
        side = row.get("side")
        if scope.session:
            if side != "session":
                continue
            side = scope.side
        if (
            side not in ("home", "away")
            or not isinstance(metric, str)
            or metric not in topics
            or not scope.allows(metric, topics[metric]["kind"], side, angle)
            or not all(integer(row.get(k), count) for k in ("before", "decision", "after"))
            or not 0 < row["before"] < row["decision"] < row["after"]
            or row.get("observed") not in ("yes", "no", "unknown")
            or not integer(row.get("confidence"), 100)
            or not integer(row.get("sideConfidence"), 100)
            or row["sideConfidence"] < 90
        ):
            continue
        if (side, metric) in result:
            return {}
        result[side, metric] = row
    return _consistent(result)


def consensus(
    scope: Scope,
    clip: Record,
    topics: dict[str, Record],
    frames: list[Frame],
    actors: list[Track],
    first: Record | None,
    second: Record | None,
) -> Record | None:
    if first is None or second is None:
        return None
    for answer in (first, second):
        if (
            answer.get("phase") != ("drill" if scope.kind == "practice" else "live")
            or not integer(answer.get("quality"), 100)
            or answer["quality"] < 65
            or not integer(answer.get("relevance"), 100)
            or answer["relevance"] < 75
        ):
            return None
    left = _index(first, scope, topics, clip["angle"], len(frames))
    right = _index(second, scope, topics, clip["angle"], len(frames))
    agreed: dict[tuple[str, str], Record] = {}
    for (side, metric), a in left.items():
        b = right.get((side, metric))
        if not b or a["decision"] != b["decision"]:
            continue
        if not scope.session:
            kit = _citations(frames, a, b, "kit")
            if not any(repeated(actor.kit & kit) for actor in actors):
                continue
        at = frames[a["decision"] - 1].at
        confidence = min(a["confidence"], b["confidence"])
        observed = None
        if confidence >= 80 and a["observed"] == b["observed"] and a["observed"] != "unknown":
            observed = a["observed"] == "yes"
        read: Record = {
            "side": side,
            "metric": metric,
            "at": at,
            "observed": observed,
            "confidence": confidence / 100,
            "sideConfidence": min(a["sideConfidence"], b["sideConfidence"]) / 100,
        }
        # The decision already agrees. Resolve the other two citations only
        # against the submitted packet, which may omit some source frames.
        if observed is not None and a["before"] == b["before"] and a["after"] == b["after"]:
            before = frames[a["before"] - 1].at
            after = frames[a["after"] - 1].at
            if 0 <= clip["start"] <= before < at < after < clip["end"]:
                read["sequence"] = {"before": before, "after": after}
        if observed is not None and side == scope.side:
            read.update(
                _identity(scope, frames, actors, a, b, topics[metric]["kind"] == "goalie", at)
            )
        agreed[side, metric] = read
    # Recheck after uncertain identities have been removed. Unverified digits
    # cannot distinguish two supporting skaters on an otherwise conflicting entry.
    reads = _consistent(agreed)
    if not reads:
        return None
    result = {key: clip[key] for key in ("id", "start", "end", "angle", "at")}
    result.update(score=min(first["relevance"], second["relevance"]), reads=list(reads.values()))
    if "control" in first and "control" in second:
        anchors = Anchors()
        for key, read in reads.items():
            if topics[read["metric"]]["kind"] == "goalie":
                continue
            kit = _citations(frames, left[key], right[key], "kit")
            digits = _citations(frames, left[key], right[key], "digits")
            confirmed = skaters(read, scope)
            for track in actors:
                matches = track.kit & kit
                if not scope.session:
                    if not repeated(matches):
                        continue
                    anchors.kits.append(matches)
                if track.number is not None and track.number in confirmed:
                    refs = track.digits & digits
                    anchors.players.append(
                        (track.number, refs if scope.session else refs & matches)
                    )
        spans = samples(scope, clip, frames, anchors, first, second)
        if spans:
            result["samples"] = spans
    return result
