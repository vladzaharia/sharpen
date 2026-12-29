"""The numbers the courier sends with a question for work: fixed words and numbers within limits.

`test/fixtures/places-report.json` holds the same limits for the app, which refuses all else.
"""

from __future__ import annotations

NUMBERS = {
    "courier": (1, 9999),
    "macos": (0, 999999),
    "up": (0, 4102444800),
    "disk": (0, 100000),
    "memory": (0, 1024),
}
WORDS = {
    "why": (
        "none",
        "house",
        "memory",
        "disk",
        "heat",
        "test",
        "walls",
        "unclean",
        "port",
        "stopped",
        "update",
        "unknown",
    ),
    "heat": ("cool", "hot", "unknown"),
    "ended": ("app", "walls", "busy", "program", "stopped", "stuck", "silent"),
    # Only a failure is said: how an update by itself ended, and whether none did well for long.
    "update": (
        "walls",
        "failed",
        "foreign",
        "late",
        "late_walls",
        "late_failed",
        "late_foreign",
    ),
}
FLAGS = ("left",)
LAST = {"film": (0, 600), "took": (0, 600), "others": (0, 1024)}


def number(value: float, name: str, limits: dict[str, tuple[int, int]] = NUMBERS) -> int:
    low, high = limits[name]
    return min(high, max(low, int(value)))


def _fits(said: object, numbers: dict[str, tuple[int, int]], words: tuple[str, ...]) -> bool:
    return (
        isinstance(said, dict)
        and all(
            type(said.get(n)) is int and low <= said[n] <= high
            for n, (low, high) in numbers.items()
        )
        and all(said.get(n) in WORDS[n] for n in words)
    )


def allowed(said: object) -> bool:
    words = ("why", "heat")
    if not _fits(said, NUMBERS, words):
        return False
    assert isinstance(said, dict)
    if set(said) - {"update"} != {*NUMBERS, *words, *FLAGS, "last"}:
        return False
    if "update" in said and said["update"] not in WORDS["update"]:
        return False
    if any(type(said[name]) is not bool for name in FLAGS):
        return False
    last = said["last"]
    return last is None or (_fits(last, LAST, ("ended",)) and set(last) == {*LAST, "ended"})
