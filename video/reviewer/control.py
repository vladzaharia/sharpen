"""Puck states only between adjacent reviewed views. Never extrapolate a shift."""

from __future__ import annotations

from dataclasses import dataclass, field
from decimal import Decimal

from .contract import SIDES, Jersey, Record, Scope, integer, shirt_color
from .frames import Frame, numeric

MAX_SAMPLES = 20
MAX_VISIBLE = 5
NEUTRAL = ("loose", "contested", "unknown")


def interval(start: float, end: float, clip: Record) -> bool:
    # Decimal source seconds avoid rounding a valid 1.2 s gap over the limit.
    return (
        numeric(start, clip["start"], clip["end"])
        and numeric(end, clip["start"], clip["end"])
        and start < end
        and Decimal(str(end)) - Decimal(str(start)) <= Decimal("1.2")
    )


def skaters(read: Record, scope: Scope) -> set[Jersey]:
    """Only called with validated, non-goalie reads."""
    if (
        scope.level != "own"
        or read["side"] != scope.side
        or read["observed"] is None
        or read["confidence"] < 0.8
        or read["sideConfidence"] < 0.9
        or ("number" in read and read["numberConfidence"] < 0.92)
    ):
        return set()
    numbers = set(read.get("unit", []))
    if "number" in read:
        numbers.add(read["number"])
    sweater = read.get("sweater") if scope.session else None
    return {(n, sweater) for n in numbers if scope.permits_print(n, False, sweater)}


@dataclass(slots=True)
class Anchors:
    # Keep citations separate. A pair must be supported by the same track and
    # the same accepted read, never by pooling unrelated sightings.
    kits: list[set[float]] = field(default_factory=list)
    players: list[tuple[Jersey, set[float]]] = field(default_factory=list)


@dataclass(frozen=True, slots=True)
class Call:
    state: str
    same: bool
    carrier: int
    number: int
    sweater: int | None
    visible: set[int]


def _calls(answer: Record, scope: Scope, count: int) -> list[Call]:
    # Fixed positions are citations. Reject the entire optional series on
    # truncation or malformed data so no later frame can shift into its place.
    raw = answer.get("control")
    keys = ("state", "same", "carrier", "number", "visible")
    if (
        not isinstance(raw, dict)
        or set(raw) != set(keys) | ({"sweater"} if scope.session else set())
        or not all(isinstance(col, list) and len(col) == count for col in raw.values())
    ):
        return []
    sides = ("session",) if scope.session else SIDES
    own = "session" if scope.session else scope.side
    calls: list[Call] = []
    colors = raw["sweater"] if scope.session else [None] * count
    for state, same, carrier, number, visible, sweater in zip(
        *(raw[k] for k in keys), colors, strict=True
    ):
        if (
            state not in (*sides, *NEUTRAL)
            or type(same) is not bool
            or (not calls and same)
            or not integer(carrier, 16)
            or (carrier > 0) != (state in sides)
            or not isinstance(visible, list)
            or len(visible) > MAX_VISIBLE
            or (visible and scope.level != "own")
            or not all(integer(n, 99) for n in visible)
            or type(number) is not int
            or (number != -1 and (state != own or number not in visible))
            or (
                scope.session
                and not (integer(sweater, 0) if number == -1 else shirt_color(sweater))
            )
        ):
            return []
        numbers = set(visible)
        if len(numbers) != len(visible):
            if not scope.session:
                return []
            # A session can have multiple colors wearing the same digits.
            # Keep the citation in place, but neither adjacent interval can
            # earn individual credit from an ambiguous visibility list.
            numbers.clear()
        calls.append(Call(state, same, carrier, number, sweater, numbers))
    return calls


def samples(
    scope: Scope,
    clip: Record,
    frames: list[Frame],
    anchors: Anchors,
    first: Record,
    second: Record,
) -> list[Record]:
    if clip["angle"] != "rink" or not (anchors.kits or anchors.players):
        return []
    left = _calls(first, scope, len(frames))
    right = _calls(second, scope, len(frames))
    if not left or not right:
        return []
    result = []
    for i in range(1, len(frames)):
        start, end = frames[i - 1].at, frames[i].at
        if not interval(start, end, clip):
            continue
        times = {start, end}
        votes = (left[i - 1], right[i - 1], left[i], right[i])
        sweater = left[i].sweater
        visible = set.intersection(*(v.visible for v in votes))
        visible &= {
            n for (n, color), refs in anchors.players if color == sweater and times <= refs
        }
        state = left[i].state
        # The anonymous rank identifies a controller within one image only.
        # Both reviewers must separately attest continuity across images.
        if (
            not left[i].same
            or not right[i].same
            or any(v.state != state for v in votes)
            or left[i - 1].carrier != right[i - 1].carrier
            or left[i].carrier != right[i].carrier
            or len({(v.number, v.sweater) for v in votes if v.number != -1}) > 1
            or (state in SIDES and not any(times <= kit for kit in anchors.kits))
        ):
            state = "unknown"
        if state == "session":
            state = scope.side
        sample: Record = {"start": start, "end": end, "control": state}
        number = left[i].number
        if state == scope.side and number in visible and all(v.number == number for v in votes):
            sample["number"] = number
        if scope.session:
            if "number" not in sample:
                continue
            sample["sweater"] = sweater
            visible = {number}
        if visible:
            sample["visible"] = sorted(visible)
        result.append(sample)
    return result[:MAX_SAMPLES]
