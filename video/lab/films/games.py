"""One league game from the public calendar, and the list of leagues it may come from."""

from __future__ import annotations

import http.client
import json
import re
from dataclasses import dataclass
from pathlib import Path

HOST = "api.daysmartrecreation.com"
LIST = Path(__file__).parents[3] / "lab" / "leagues.json"
MAX_BODY = 1_000_000
USES = {"train": "training", "held out": "test"}


class NotAllowed(Exception):
    """The game is not on the allow-list. LiveBarn is never asked about it."""


@dataclass(frozen=True, slots=True)
class Side:
    id: int
    name: str
    division: int


@dataclass(frozen=True, slots=True)
class Game:
    calendar: str
    game: int
    type: str
    sheet: int
    start: str
    end: str
    home: Side
    away: Side
    role: str


class Allowed:
    """The reviewed list of adult divisions and sheets. The lab reads the same file."""

    def __init__(self, path: Path = LIST):
        data = json.loads(path.read_text())
        self.calendar: str = data["calendar"]
        self._type = data["type"]
        self._divisions = {entry["id"] for entry in data["divisions"]}
        self._sheets = {entry["id"]: (entry["venue"], entry["surface"]) for entry in data["sheets"]}

    def require(self, game: Game, division: int | None = None) -> None:
        divisions = {game.home.division, game.away.division}
        if division is not None:
            divisions.add(division)
        if (
            game.calendar != self.calendar
            or game.type != self._type
            or game.sheet not in self._sheets
            or not divisions <= self._divisions
        ):
            raise NotAllowed

    def rink(self, game: Game) -> tuple[str, str]:
        return self._sheets[game.sheet]


def read_list(path: Path) -> list[tuple[int, str]]:
    """The rows of every table with the columns Game and Use, in their order. Other columns are for people."""
    wanted: dict[int, str] = {}
    columns: list[str] = []
    for line in path.read_text().splitlines():
        if not line.startswith("|"):
            columns = []
            continue
        cells = [cell.strip() for cell in line.strip().strip("|").split("|")]
        if not columns:
            columns = cells
            continue
        if "Game" not in columns or "Use" not in columns or not line.strip("|-: "):
            continue
        row = dict(zip(columns, cells, strict=False))
        game, use = row.get("Game", ""), row.get("Use", "")
        if not re.fullmatch(r"[1-9]\d{0,8}", game) or use not in USES:
            raise ValueError(f"Not a game and its use: {line}")
        if int(game) in wanted:
            raise ValueError(f"Listed twice: {game}")
        wanted[int(game)] = USES[use]
    return list(wanted.items())


def _fetch(path: str) -> object:
    connection = http.client.HTTPSConnection(HOST, timeout=30)
    try:
        connection.request(
            "GET", path, headers={"Accept": "application/vnd.api+json", "User-Agent": "sharpen"}
        )
        reply = connection.getresponse()
        body = reply.read(MAX_BODY + 1)
        if reply.status != 200 or len(body) > MAX_BODY:
            raise ValueError("The calendar did not answer.")
        return json.loads(body)
    except (OSError, http.client.HTTPException):
        raise ValueError("The calendar did not answer.") from None
    finally:
        connection.close()


def _number(value: object) -> int:
    if isinstance(value, bool) or not isinstance(value, int | str) or not re.fullmatch(
        r"[1-9]\d{0,8}", str(value)
    ):
        raise ValueError
    return int(value)


def _time(value: object) -> str:
    if not isinstance(value, str) or not re.fullmatch(r"20\d\d-\d\d-\d\dT\d\d:\d\d:\d\d", value):
        raise ValueError
    return value


def read_game(allowed: Allowed, number: int, role: str, fetch=_fetch) -> Game:
    """The game as the calendar has it, and only when its league is on the list."""
    data = fetch(
        f"/v1/events/{number}?company={allowed.calendar}&include=homeTeam,visitingTeam"
    )
    try:
        event = data["data"]
        facts = event["attributes"]
        if _number(event["id"]) != number:
            raise ValueError
        teams = {
            _number(item["id"]): item["attributes"]
            for item in data["included"]
            if item["type"] == "teams"
        }

        def side(key: str) -> Side:
            team = _number(facts[key])
            name = teams[team]["name"]
            if not isinstance(name, str) or not 0 < len(name) <= 80 or not name.isprintable():
                raise ValueError
            return Side(team, name, _number(teams[team]["league_id"]))

        game = Game(
            calendar=allowed.calendar,
            game=number,
            type=str(facts["event_type_id"]),
            sheet=_number(facts["resource_id"]),
            start=_time(facts["start"]),
            end=_time(facts["end"]),
            home=side("hteam_id"),
            away=side("vteam_id"),
            role=role,
        )
        division = facts["league_id"]
        allowed.require(game, None if division is None else _number(division))
        return game
    except (KeyError, TypeError, ValueError):
        raise ValueError(f"The calendar's answer for {number} could not be read.") from None
