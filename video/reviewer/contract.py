"""Validated, private inputs. No person or team identifiers cross this boundary."""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any, TypeGuard

Record = dict[str, Any]
SIDES = ("home", "away")
LIMITS = {"own": 192, "medium": 40, "deep": 60}
PRESSURE = {"press1", "press2"}
REGISTRY = Path(__file__).resolve().parents[2] / "src/team/coaching/topics.json"


class ReviewError(Exception):
    """Safe to report. Known meters are floors only when a debit is uncertain."""

    def __init__(self, code: str, *, uncertain: bool = False):
        super().__init__(code)
        self.code = code
        self.uncertain = uncertain
        self.openaiMicros = 0
        self.anthropicMicros = 0


def integer(value: object, maximum: int) -> TypeGuard[int]:
    return type(value) is int and 0 <= value <= maximum


@dataclass(frozen=True, slots=True)
class Scope:
    level: str
    kind: str
    side: str
    colors: dict[str, tuple[str, str]]
    numbers: dict[int, bool]

    @property
    def session(self) -> bool:
        return self.kind in ("practice", "scrimmage")

    def allows(self, metric: str, group: str, side: str, angle: str) -> bool:
        if angle == "goalie" and group != "goalie":
            return False
        if group == "goalie":
            return self.level == "own" and self.kind != "scrimmage" and side == self.side
        if self.session:
            return side == self.side and group == "own"
        if metric in PRESSURE:
            return True
        if self.level == "own" and side == self.side:
            return group == "own"
        return group == "scout"


def settings(options: Record) -> Scope:
    if not isinstance(options, dict):
        raise ReviewError("invalid_options")
    level = options.get("level")
    kind = options.get("kind")
    side = options.get("expectedSide")
    if (
        not isinstance(level, str)
        or level not in LIMITS
        or kind not in ("game", "playoff", "practice", "scrimmage")
        or (level != "own" and kind not in ("game", "playoff"))
        or side not in SIDES
        or not integer(options.get("maxClips"), LIMITS[level])
        or not integer(options.get("openaiMicros"), 100_000_000)
        or not integer(options.get("anthropicMicros"), 100_000_000)
    ):
        raise ReviewError("invalid_options")
    colors: dict[str, tuple[str, str]] = {}
    raw = options.get("jerseyColors")
    if raw is not None:
        for key in SIDES:
            pair = raw.get(key) if isinstance(raw, dict) else None
            if not isinstance(pair, dict) or not all(
                isinstance(pair.get(name), str) and re.fullmatch("#[a-fA-F0-9]{6}", pair[name])
                for name in ("primary", "secondary")
            ):
                raise ReviewError("invalid_colors")
            colors[key] = (pair["primary"].lower(), pair["secondary"].lower())

    links = options.get("numbers", [])
    if not isinstance(links, list):
        raise ReviewError("invalid_numbers")
    numbers: dict[int, bool] = {}
    disputed: set[int] = set()
    for link in links:
        if (
            not isinstance(link, dict)
            or not integer(link.get("number"), 99)
            or type(link.get("goalie")) is not bool
        ):
            raise ReviewError("invalid_numbers")
        number = link["number"]
        if number in numbers:
            disputed.add(number)
        numbers[number] = link["goalie"]
    for number in disputed:
        del numbers[number]
    return Scope(level, kind, side, colors, numbers)


def topics() -> dict[str, Record]:
    try:
        data = json.loads(REGISTRY.read_text(encoding="utf-8"))
        if (
            isinstance(data, dict)
            and PRESSURE.issubset(data)
            and all(
                re.fullmatch("[A-Za-z0-9]+", key)
                and isinstance(row, dict)
                and row.get("kind") in ("own", "goalie", "scout")
                and all(isinstance(row.get(k), str) and row[k] for k in ("denom", "observed"))
                for key, row in data.items()
            )
        ):
            return data
    except (OSError, ValueError):
        pass
    raise ReviewError("topic_registry")
