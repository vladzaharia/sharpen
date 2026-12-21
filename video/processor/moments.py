"""Carry corroborated play landmarks only into the exact camera they came from."""

from __future__ import annotations

from reviewer.contract import Record, Scope, integer
from vision import MAX_INPUTS

from .cache import _cut, _exposures, _micros, _retained
from .contract import JobError

KINDS = frozenset(
    {"pass", "goal", "save", "shot", "block", "takeaway", "deke", "rush", "contact", "recovery"}
)


def replay_moments(
    result: Record, offered: list[Record], scope: Scope, replay: Record, sources: list[int]
) -> list[Record]:
    """Only an own-team replay gets team-level markers, even when there was no coaching read."""
    raw = result.get("highlights")
    checks = result.get("crossChecks", result.get("reviewed"))
    if (
        scope.level != "own"
        or scope.kind == "practice"
        or not isinstance(raw, list)
        or not raw
        or not integer(result.get("reviewed"), len(offered))
        or not integer(checks, result["reviewed"])
        or len(raw) > checks
    ):
        return []
    try:
        _, spans = _retained(replay, sources)
        sources_by_id = {row["id"]: row for row in offered}
        if len(sources_by_id) != len(offered):
            return []
        reported = {row["id"] for row in result.get("clips", [])}
        clips: set[str] = set()
        hits: list[Record] = []
        for h in raw:
            if not isinstance(h, dict) or set(h) != {"id", "kind", "before", "at", "after"}:
                return []
            key = h["id"]
            if not isinstance(key, str) or key in clips or h["kind"] not in KINDS:
                return []
            clips.add(key)
            if len(clips | reported) > checks:
                return []
            original = sources_by_id[key]
            src = original["inputIndex"]
            if not integer(src, MAX_INPUTS - 1):
                return []
            first, decision, last = _cut(original)
            if not any(i == src and start <= first and last <= end for i, start, end in spans):
                continue
            # Three distinct source frames, not a time inferred from the focus clip.
            if "timeBase" not in original:
                continue
            _exposures(original, first, decision, last)
            proof = {_micros(f["at"]) for f in original["frames"]}
            before, at, after = (_micros(h[k]) for k in ("before", "at", "after"))
            if not before < at < after or not {before, at, after} <= proof:
                continue
            hits.append({k: h[k] for k in ("kind", "before", "at", "after")})
        # Several overlapping candidate windows can describe the same action.
        output: list[Record] = []
        for item in sorted(hits, key=lambda r: (r["at"], r["kind"])):
            if not any(
                m["kind"] == item["kind"]
                and _micros(item["at"]) - _micros(m["at"]) <= 2_000_000
                for m in output
            ):
                output.append(item)
        return output
    except (TypeError, ValueError, JobError, KeyError, ArithmeticError, IndexError):
        # Optional metadata can never block publication of authorized footage.
        return []
