"""Corroborate the blind reads against the exact source views sent for review."""

from __future__ import annotations

import re
from dataclasses import dataclass, replace
from itertools import combinations

from .contract import PRESSURE, SIDES, Record, ReviewError, Scope, integer, shirt_color
from .control import Anchors, samples, skaters
from .frames import Frame, eligible, numeric


def repeated(times: set[float]) -> bool:
    return len(times) >= 2 and round((max(times) - min(times)) * 1_000_000) >= 400_000


@dataclass(frozen=True, slots=True)
class Track:
    seen: set[float]
    kit: set[float]
    number: int | None
    digits: set[float]
    other: bool = False
    sweater: int | None = None


def paired(
    scope: Scope,
    actors: list[Track],
    number: int,
    goalie: bool,
    sweater: int | None,
    at: float | None = None,
    cited: set[float] | None = None,
) -> set[float]:
    """A single possible wearer, with simultaneous local digit and kit readings."""
    if not scope.permits_print(number, goalie, sweater):
        return set()
    # A second track with no color proof still competes, even if it was
    # occluded at the decision. Never combine fragments from different people.
    wearers = [t for t in actors if t.number == number and not t.other]
    if scope.session and any(t.sweater is None for t in wearers):
        return set()
    matches = [t for t in wearers if t.sweater == sweater]
    if len(matches) != 1 or (at is not None and at not in matches[0].seen):
        return set()
    track = matches[0]
    joint = track.digits & track.kit
    if cited is not None:
        joint &= cited
    for rival in wearers:
        if rival is track:
            continue
        # On overlapping views both prints must be distinct locally. Do
        # not carry a number through a possible switch at the decision.
        joint -= rival.seen - (rival.digits & rival.kit)
        if at in rival.seen and at not in joint:
            return set()
    return joint


def _measured(values: object, seen: set[float]) -> set[float]:
    if not isinstance(values, list):
        return set()
    # Observation times have already passed the clip bounds check. In
    # particular, bools must not alias real observations at 0 or 1.
    return {t for t in values if type(t) in (int, float) and t in seen}


def tracks(clip: Record, scope: Scope) -> list[Track]:
    rows = clip.get("tracks", [])
    if not isinstance(rows, list) or len(rows) > 16:
        raise ReviewError("invalid_clip")
    result = []
    for row in rows:
        if not isinstance(row, dict):
            raise ReviewError("invalid_clip")
        observations = row.get("observations")
        seen = {
            point["at"]
            for point in (observations if isinstance(observations, list) else [])
            if isinstance(point, dict) and numeric(point.get("at"), clip["start"], clip["end"])
        }
        raw = row.get("number")
        number = (
            int(raw) if isinstance(raw, str) and re.fullmatch("0|[1-9][0-9]?", raw) else None
        )

        digits = _measured(row.get("numberEvidence"), seen)
        if scope.session:
            color = row.get("sweater")
            kit = _measured(row.get("sweaterEvidence"), seen) if shirt_color(color) else set()
            confirmed = color if repeated(kit & digits) else None
            result.append(Track(seen, kit, number, digits, sweater=confirmed))
        else:
            side = row.get("side")
            kit = _measured(row.get("sideEvidence"), seen) if side in SIDES else set()
            matches = side == scope.side
            other = not matches and repeated(kit & digits)
            result.append(Track(seen, kit if matches else set(), number, digits, other))
    return result


def batch_scope(scope: Scope, clips: list[Record]) -> Scope:
    """A proven duplicate in any offered view invalidates this assignment throughout.

    An ambiguous glimpse still blocks its own view in paired(). It cannot
    veto the recording unless both coexisting wearers have independent,
    repeated kit and digit evidence. Different sides and colors stay distinct.
    """
    if scope.level != "own":
        return scope
    disputed = set(scope.disputed)
    for clip in clips:
        if not eligible(clip) or (not scope.goalies and clip["angle"] == "goalie"):
            continue
        proven = [
            t
            for t in tracks(clip, scope)
            if t.number is not None
            and not t.other
            and repeated(t.kit & t.digits)
            and (not scope.session or t.sweater is not None)
        ]
        for a, b in combinations(proven, 2):
            if (
                a.number is not None
                and a.number == b.number
                and a.sweater == b.sweater
                and not a.seen.isdisjoint(b.seen)
            ):
                disputed.add((a.number, a.sweater))
    return replace(scope, disputed=frozenset(disputed)) if disputed else scope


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
    if scope.session and (
        not shirt_color(a.get("sweater"))
        or not shirt_color(b.get("sweater"))
        or a["sweater"] != b["sweater"]
    ):
        return {}
    refs = _citations(frames, a, b, "digits") & _citations(frames, a, b, "kit")
    sweater = a["sweater"] if scope.session else None

    def visible(n: int) -> set[float]:
        return paired(scope, actors, n, goalie, sweater, at, refs)

    identity: Record = {}
    number = a.get("number")
    if (
        integer(number, 99)
        and integer(b.get("number"), 99)
        and number == b["number"]
        and repeated(hits := visible(number))
    ):
        identity["number"] = number
        if min(hits) >= 0:
            identity["seenAt"] = [min(hits), max(hits)]
        identity["numberConfidence"] = min(a["numberConfidence"], b["numberConfidence"]) / 100
        if scope.session:
            identity["sweater"] = sweater

    if goalie or scope.open_ice:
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
        and scope.permits_unit(identity.get("number"), group, sweater)
        and repeated(set.intersection(*(visible(n) for n in group)))
    ):
        identity["unit"] = sorted(group)
    return identity


def _conflicts(a: Record, b: Record, session: bool) -> bool:
    # Each packet is one attempt, even if two metrics cite adjacent decisions.
    if a["side"] != b["side"]:
        return False
    metrics = {a["metric"], b["metric"]}
    if metrics == PRESSURE:
        return True
    x, y = a.get("number"), b.get("number")
    identified = integer(x, 99) and integer(y, 99)
    distinct = x != y or (
        session
        and shirt_color(a.get("sweater"))
        and shirt_color(b.get("sweater"))
        and a["sweater"] != b["sweater"]
    )
    if metrics == {"onTime", "offside"}:
        both_yes = all(row["observed"] in ("yes", True) for row in (a, b))
        return both_yes and not (identified and distinct)
    # Offering or receiving this pass and making it are different roles.
    return (
        "retrieval" in metrics
        and bool(metrics & {"support", "touch"})
        and identified
        and not distinct
    )


def _consistent(
    rows: dict[tuple[str, str], Record], session: bool
) -> dict[tuple[str, str], Record]:
    blocked: set[tuple[str, str]] = set()
    for a, b in combinations(rows, 2):
        if _conflicts(rows[a], rows[b], session):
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
    return _consistent(result, scope.session)


def candidates(
    answer: Record, scope: Scope, topics: dict[str, Record], angle: str, count: int
) -> dict[tuple[str, str], Record]:
    if (
        answer.get("phase") != ("drill" if scope.kind == "practice" else "live")
        or not integer(answer.get("quality"), 100)
        or answer["quality"] < 65
        or not integer(answer.get("relevance"), 100)
        or answer["relevance"] < 75
    ):
        return {}
    return _index(answer, scope, topics, angle, count)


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
    left = candidates(first, scope, topics, clip["angle"], len(frames))
    right = candidates(second, scope, topics, clip["angle"], len(frames))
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
        identity: Record = {}
        if observed is not None and side == scope.side:
            identity = _identity(
                scope, frames, actors, a, b, topics[metric]["kind"] == "goalie", at
            )
        if scope.open_ice and "seenAt" not in identity:
            # An unverified action cannot become a team outcome on open ice.
            observed = None
            identity = {}
        read: Record = {
            "side": side,
            "metric": metric,
            "at": at,
            "observed": observed,
            "confidence": confidence / 100,
            "sideConfidence": min(a["sideConfidence"], b["sideConfidence"]) / 100,
            **identity,
        }
        # The decision already agrees. Resolve the other two citations only
        # against the submitted packet, which may omit some source frames.
        if observed is not None and a["before"] == b["before"] and a["after"] == b["after"]:
            before = frames[a["before"] - 1].at
            after = frames[a["after"] - 1].at
            if 0 <= clip["start"] <= before < at < after < clip["end"]:
                read["sequence"] = {"before": before, "after": after}
        agreed[side, metric] = read
    # Recheck after uncertain identities have been removed. Unverified digits
    # cannot distinguish two supporting skaters on an otherwise conflicting entry.
    reads = _consistent(agreed, scope.session)
    if not reads:
        return None
    result = {key: clip[key] for key in ("id", "start", "end", "angle", "at")}
    result.update(
        score=min(first["relevance"], second["relevance"]), reads=list(reads.values())
    )
    if "control" in first and "control" in second:
        anchors = Anchors()
        for key, read in reads.items():
            if topics[read["metric"]]["kind"] == "goalie":
                continue
            kit = _citations(frames, left[key], right[key], "kit")
            digits = _citations(frames, left[key], right[key], "digits")
            if not scope.session:
                for track in actors:
                    matches = track.kit & kit
                    if repeated(matches):
                        anchors.kits.append(matches)
            for n, sweater in skaters(read, scope):
                refs = paired(scope, actors, n, False, sweater, read["at"], digits & kit)
                if repeated(refs):
                    anchors.players.append(((n, sweater), refs))
        spans = samples(scope, clip, frames, anchors, first, second)
        if spans:
            result["samples"] = spans
    return result
