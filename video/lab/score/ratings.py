"""The cases from the thumbs on Hone+'s answers, put to an old and a new version, and the trust in each kind of claim.

A case is one claim about one second of film. The film program's `cases` command writes them, and a
version's answers are {case id: answer}:
  notMe         the number read there, or null for none
  didntHappen   whether the play is found there
  wrongTeam     the color code of that side there, or null
"""

from __future__ import annotations

import math
from typing import Any

from label.tasks import Record, Refused

# Fewer decided cases than this say nothing about a kind of claim.
_ENOUGH = 30
# The two-sided 95 % interval.
_Z = 1.959964
_REASONS = ("notMe", "didntHappen", "wrongTeam")
_STATES = ("open", "confirmed", "refuted")
# What a case's film may be used for. `counts` is scored nowhere.
_USES = ("teach", "test", "choose", "counts")


def _cases(given: object) -> list[Record]:
    if not isinstance(given, list):
        raise Refused("cases")
    for case in given:
        if not (
            isinstance(case, dict)
            and isinstance(case.get("id"), str)
            and case.get("reason") in _REASONS
            and case.get("state") in _STATES
            and case.get("use") in _USES
            and (case["reason"] != "wrongTeam" or type(case.get("color")) is int)
        ):
            raise Refused("cases")
    return given


def trust(cases: object) -> dict[tuple[str, str | None], float]:
    """By reason and role, the weight in teaching: 0 below 30 decided cases, then the lower end of the 95 % interval
    of the share that was confirmed."""
    tallies: dict[tuple[str, str | None], list[int]] = {}
    for case in _cases(cases):
        if case["state"] != "open":
            tally = tallies.setdefault((case["reason"], case.get("role")), [0, 0])
            tally[0] += case["state"] == "confirmed"
            tally[1] += 1
    return {of: _lower(*tally) if tally[1] >= _ENOUGH else 0.0 for of, tally in tallies.items()}


def _lower(confirmed: int, decided: int) -> float:
    """Wilson's lower bound."""
    share, spread = confirmed / decided, _Z * _Z / decided
    half = _Z * math.sqrt(share * (1 - share) / decided + spread / (4 * decided))
    return max(0.0, (share + spread / 2 - half) / (1 + spread))


def passes(case: Record, said: Any) -> bool:
    if case["reason"] == "notMe":
        if said is not None and type(said) is not int:
            raise Refused(f"answer: {case['id']}")
        return said != case["number"]
    if case["reason"] == "didntHappen":
        if type(said) is not bool:
            raise Refused(f"answer: {case['id']}")
        return not said
    if said is not None and type(said) is not int:
        raise Refused(f"answer: {case['id']}")
    return said != case["color"]


def check(cases: object, old: object, new: object) -> Record:
    """Which confirmed cases each version passes. Open ones are counted beside them."""
    if not isinstance(old, dict) or not isinstance(new, dict):
        raise Refused("answers")
    passed: list[int] = [0, 0]
    counted, aside, opened, lost = 0, 0, 0, []
    for case in _cases(cases):
        if case["use"] == "counts":
            continue
        if case["state"] == "open":
            opened += 1
        if case["state"] != "confirmed":
            continue
        key = case["id"]
        if key not in old or key not in new:
            raise Refused(f"no answer: {key}")
        # A word about a hosted model's number says nothing about our reader, unless ours read that number too.
        if (
            case["reason"] == "notMe"
            and case.get("maker") == "hosted"
            and old[key] != case["number"]
        ):
            aside += 1
            continue
        before, after = passes(case, old[key]), passes(case, new[key])
        counted += 1
        passed[0] += before
        passed[1] += after
        if before and not after:
            lost.append(key)
    return {"counted": counted, "passed": passed, "lost": lost, "open": opened, "aside": aside}


def goes_out(scores: dict[str, Record], cases: Record) -> bool:
    """The known scores are no worse, and no case that passed before is lost."""
    worse = any(
        one["new"] < one["old"] or one["wrong"][1] > one["wrong"][0] for one in scores.values()
    )
    return not worse and not cases["lost"]
