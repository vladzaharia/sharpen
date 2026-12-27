"""Validated, private inputs. No person or team identifiers cross this boundary."""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any, TypeGuard

Record = dict[str, Any]
Jersey = tuple[int, int | None]
SIDES = ("home", "away")
# Keep the blind review key aligned with replay-print.ts and vision.sweater.Color.
SWEATERS = (
    "unknown",
    "white",
    "black",
    "gray",
    "red",
    "orange",
    "yellow",
    "green",
    "teal",
    "blue",
    "navy",
    "purple",
    "pink",
    "maroon",
    "light blue",
    "gold",
    "lime",
)
LIMITS = {"own": 384, "medium": 80, "deep": 120}
PRESSURE = {"press1", "press2"}
REGISTRY = Path(__file__).resolve().parents[2] / "src/team/coaching/topics.json"


class ReviewError(Exception):
    """Safe to report. Known meters are floors only when a debit is uncertain."""

    def __init__(self, code: str, *, uncertain: bool = False):
        super().__init__(code)
        self.code = code
        self.uncertain = uncertain
        self.openaiMicros = 0
        self.verificationMicros = 0
        self.wideMicros = 0


class PassedOver(Exception):
    """This question gave no answer twice, or there was no time or money to ask again."""

    def __init__(self, failure: ReviewError):
        super().__init__(failure.code)
        self.failure = failure


def integer(value: object, maximum: int) -> TypeGuard[int]:
    return type(value) is int and 0 <= value <= maximum


def shirt_color(value: object) -> TypeGuard[int]:
    return isinstance(value, int) and not isinstance(value, bool) and 0 < value < len(SWEATERS)


@dataclass(frozen=True, slots=True)
class Scope:
    level: str
    kind: str
    side: str
    colors: dict[str, tuple[str, str]]
    # A missing color is normal in a game. In legacy sessions it is a
    # selection hint only, never a wildcard for another wearer's color.
    links: dict[Jersey, bool]
    disputed: frozenset[Jersey] = frozenset()
    open_ice: bool = False

    @property
    def session(self) -> bool:
        return self.kind in ("practice", "scrimmage")

    @property
    def goalies(self) -> bool:
        return self.level == "own" and self.kind != "scrimmage" and not self.open_ice

    def assigned(self, number: int, goalie: bool, sweater: int | None = None) -> bool:
        if self.level != "own" or not integer(number, 99):
            return False
        if self.session:
            if not shirt_color(sweater):
                return False
        elif (
            sweater is not None
            or not self.colors
            or set(self.colors["home"]) == set(self.colors["away"])
        ):
            return False
        return (number, sweater) not in self.disputed and self.links.get(
            (number, sweater)
        ) is goalie

    def permits_print(self, number: int, goalie: bool, sweater: int | None) -> bool:
        # A visible print on open ice does not imply any roster assignment.
        # paired() must still prove it on a single, unambiguous camera track.
        if self.open_ice:
            return (
                self.level == "own"
                and self.session
                and not goalie
                and integer(number, 99)
                and shirt_color(sweater)
                and (number, sweater) not in self.disputed
            )
        return self.assigned(number, goalie, sweater)

    def permits_unit(self, actor: int | None, members: set[int], sweater: int | None) -> bool:
        if self.open_ice:
            return False
        if not self.session:
            return actor is None or actor in members
        # A session read carries just one independently attested sweater color.
        return (
            actor is not None
            and actor in members
            and all(self.assigned(n, False, sweater) for n in members)
        )

    def allows(self, metric: str, group: str, side: str, angle: str) -> bool:
        if angle == "goalie" and group != "goalie":
            return False
        if group == "goalie":
            return self.goalies and side == self.side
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
        or "anthropicMicros" in options
        or "anthropicKey" in options
        or "pairedReview" in options
    ):
        raise ReviewError("invalid_options")
    open_ice = "openIce" in options
    if open_ice and (
        options["openIce"] is not True
        or level != "own"
        or kind not in ("practice", "scrimmage")
        or side != "home"
        or options.get("numbers") != []
        or "jerseyColors" in options
        or options.get("upgrade", False) is not False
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
    roles: dict[Jersey, bool] = {}
    disputed: set[int] = set()
    for link in links:
        if (
            not isinstance(link, dict)
            or not integer(link.get("number"), 99)
            or type(link.get("goalie")) is not bool
        ):
            raise ReviewError("invalid_numbers")
        number = link["number"]
        color = None
        if "color" in link:
            if kind not in ("practice", "scrimmage") or not shirt_color(link["color"]):
                raise ReviewError("invalid_numbers")
            color = link["color"]
        if (number, color) in roles:
            disputed.add(number)
        roles[number, color] = link["goalie"]
    # An uncolored duplicate cannot be disambiguated. The processor rejects
    # any job where the validated count differs from the supplied link count.
    disputed.update(n for n, c in roles if c is not None and (n, None) in roles)
    roles = {key: role for key, role in roles.items() if key[0] not in disputed}
    return Scope(level, kind, side, colors, roles, open_ice=open_ice)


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
                and (
                    "read" not in row
                    or (isinstance(row["read"], str) and row["read"].count("|") == 1)
                )
                for key, row in data.items()
            )
        ):
            return data
    except (OSError, ValueError):
        pass
    raise ReviewError("topic_registry")
