"""One game or session from the public calendar, and the list of what may be saved."""

from __future__ import annotations

import http.client
import json
import re
from dataclasses import dataclass
from datetime import datetime, timedelta
from pathlib import Path

HOST = "api.daysmartrecreation.com"
LIST = Path(__file__).parents[3] / "lab" / "leagues.json"
MAX_BODY = 1_000_000
# Events in one answer. All rinks together have about 150 in a day.
MOST = 500
# What a game may be asked for. The lab knows the same words.
PURPOSES = ("training", "test", "scouting")


class NotAllowed(Exception):
    """The game is not on the allow-list. LiveBarn is never asked about it."""


class NoAnswer(Exception):
    """The calendar cannot be reached. That may pass."""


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
    purpose: str


class Allowed:
    """The reviewed list: adult divisions, sheets, and the film for scouting. The lab reads the same file."""

    def __init__(self, path: Path = LIST):
        data = json.loads(path.read_text())
        self.calendar: str = data["calendar"]
        self._type = data["type"]
        self._divisions = {entry["id"] for entry in data["divisions"]}
        self._sheets = {entry["id"]: entry for entry in data["sheets"]}
        self._sessions = {entry["id"]: entry for entry in data["sessions"]}
        self._scouting = {entry["game"]: entry for entry in data["scouting"]}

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

    def scouted(self, number: int) -> Game:
        """The film for scouting as the list has it, with the moments it starts and ends."""
        entry = self._scouting.get(number)
        if not entry:
            raise NotAllowed
        facts = {name: entry[name] for name in ("game", "type", "sheet", "start", "end")}
        sides = {name: Side(**entry[name]) for name in ("home", "away")}
        return Game(calendar=self.calendar, **facts, **sides, purpose="scouting")

    def is_session(self, game: Game) -> bool:
        return game.type != self._type

    def on_the_sheet(self, game: Game) -> tuple[str, str, set[int]]:
        """From when to when nothing else may stand there, and the events that may. Two sessions of the list meet."""
        if not self.is_session(game):
            return game.start, game.end, {game.game}
        listed = self._scouting[game.game]["listed"]
        sessions = {number for number, entry in self._scouting.items() if entry["type"] != self._type}
        return min(game.start, listed["start"]), max(game.end, listed["end"]), sessions

    def require_session(self, session: Game, facts: dict, about: dict) -> None:
        """The calendar still has it at the time, on the sheet and for the class the list has, and for adults only."""
        league = self._sessions[session.home.division]
        listed = self._scouting[session.game]["listed"]
        rules = about["attributes"]
        if (
            facts["event_type_id"] != session.type
            or _number(facts["resource_id"]) != session.sheet
            or (_time(facts["start"]), _time(facts["end"])) != (listed["start"], listed["end"])
            or _number(facts["hteam_id"]) != session.home.id
            or session.home.id not in league["teams"]
            or facts["vteam_id"] is not None
            or {_number(facts["league_id"]), _number(about["id"])} != {league["id"]}
            or rules["name"] != league["name"]
            or _number(rules["min_age"]) < 18
            or _day(rules["max_birthdate"]) > league["bornBy"]
        ):
            raise NotAllowed

    def rink(self, game: Game) -> tuple[int, int]:
        sheet = self._sheets[game.sheet]
        return sheet["venue"], sheet["surface"]

    def rink_name(self, game: Game) -> str:
        return self._sheets[game.sheet]["name"]


def _fetch(path: str) -> object:
    connection = http.client.HTTPSConnection(HOST, timeout=30)
    try:
        connection.request(
            "GET", path, headers={"Accept": "application/vnd.api+json", "User-Agent": "sharpen"}
        )
        reply = connection.getresponse()
        body = reply.read(MAX_BODY + 1)
        if reply.status == 429 or reply.status >= 500:
            raise NoAnswer
        if reply.status != 200 or len(body) > MAX_BODY:
            raise ValueError
        return json.loads(body)
    except (OSError, http.client.HTTPException):
        raise NoAnswer from None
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


def _day(value: object) -> str:
    if not isinstance(value, str) or not re.match(r"(19|20)\d\d-\d\d-\d\d", value):
        raise ValueError
    return value[:10]


def read_game(allowed: Allowed, number: int, purpose: str, fetch=_fetch) -> Game:
    """The game as the calendar has it, and only when its league is on the list and the sheet is its own.

    For scouting the game itself is on the list, and the calendar must still say the same."""
    game = _from_calendar(allowed, number, purpose, fetch)
    _require_alone(allowed, game, fetch)
    return game


def _from_calendar(allowed: Allowed, number: int, purpose: str, fetch) -> Game:
    listed = allowed.scouted(number) if purpose == "scouting" else None
    try:
        data = fetch(f"/v1/events/{number}?company={allowed.calendar}&include=homeTeam,visitingTeam")
        event = data["data"]
        facts = event["attributes"]
        if _number(event["id"]) != number:
            raise ValueError
        if listed and allowed.is_session(listed):
            league = fetch(f"/v1/leagues/{listed.home.division}?company={allowed.calendar}")
            allowed.require_session(listed, facts, league["data"])
            return listed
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
            purpose=purpose,
        )
        division = facts["league_id"]
        allowed.require(game, None if division is None else _number(division))
        if listed and game != listed:
            raise NotAllowed
        return game
    except (KeyError, TypeError, ValueError):
        raise ValueError(f"The calendar's answer for {number} could not be read.") from None


def _require_alone(allowed: Allowed, game: Game, fetch) -> None:
    """Nothing else may stand on the sheet during the film, or it would hold other people."""
    start, end, own = allowed.on_the_sheet(game)
    before = (datetime.fromisoformat(start) - timedelta(days=1)).isoformat()
    try:
        data = fetch(
            f"/v1/events?company={allowed.calendar}&filter[start__gte]={before}&filter[start__lte]={end}"
            f"&page[size]={MOST}"
        )
        events = {_number(event["id"]): event["attributes"] for event in data["data"]}
        if game.game not in events or len(events) != data["meta"]["page"]["total"]:
            raise ValueError
        others = [
            str(number)
            for number, facts in events.items()
            if number not in own
            and str(facts["resource_id"]) == str(game.sheet)
            and facts["start"] < end
            and not (facts["end"] and facts["end"] <= start)
        ]
    except (KeyError, TypeError, ValueError):
        raise ValueError(f"The calendar's day of {game.game} could not be read.") from None
    if others:
        raise ValueError(f"{game.game} shares its sheet with {', '.join(others)}.")
