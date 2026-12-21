"""Anonymous replay stops from two independent votes on the same paid pictures."""

from __future__ import annotations

from .contract import Record, Scope, integer
from .frames import Frame

KINDS = (
    "pass",
    "goal",
    "save",
    "shot",
    "block",
    "takeaway",
    "deke",
    "rush",
    "contact",
    "recovery",
)


def highlights_enabled(scope: Scope, angle: str) -> bool:
    return (
        scope.level == "own"
        and scope.kind in ("game", "playoff", "scrimmage")
        and angle == "rink"
    )


def _vote(answer: Record | None, count: int) -> tuple[str, int, int, int] | None:
    if (
        answer is None
        or answer.keys() - {"phase", "quality", "relevance", "reads", "control", "event"}
        or answer.get("phase") != "live"
        or not integer(answer.get("quality"), 100)
        or answer["quality"] < 65
        or not integer(answer.get("relevance"), 100)
        or answer["relevance"] < 75
    ):
        return None
    event = answer.get("event")
    if (
        not isinstance(event, dict)
        or event.keys() != {"kind", "frames", "confidence"}
        or event["kind"] not in KINDS
        or not integer(event["confidence"], 100)
        or event["confidence"] < 95
    ):
        return None
    refs = event["frames"]
    if (
        not isinstance(refs, list)
        or len(refs) != 3
        or not all(integer(i, count) for i in refs)
        or not 0 < refs[0] < refs[1] < refs[2]
    ):
        return None
    return event["kind"], refs[0], refs[1], refs[2]


def candidate_event(scope: Scope, angle: str, count: int, answer: Record) -> bool:
    return highlights_enabled(scope, angle) and _vote(answer, count) is not None


def highlight(
    scope: Scope,
    clip: Record,
    frames: list[Frame],
    first: Record | None,
    second: Record | None,
) -> Record | None:
    if not highlights_enabled(scope, clip["angle"]):
        return None
    vote = _vote(first, len(frames))
    if vote is None or vote != _vote(second, len(frames)):
        return None
    # The packet can omit source frames. Only its exact, unrounded clock counts.
    kind, left, middle, right = vote
    before, at, after = (frames[i - 1].at for i in (left, middle, right))
    if not 0 <= clip["start"] <= before < at < after < clip["end"]:
        return None
    return {"id": clip["id"], "kind": kind, "before": before, "at": at, "after": after}
