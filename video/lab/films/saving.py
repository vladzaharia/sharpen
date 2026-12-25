"""Saves whole games: agree the minutes, take the film, cut it, store it, keep nothing here."""

from __future__ import annotations

import shutil
from dataclasses import asdict
from pathlib import Path

from livebarn import LiveBarnError, Quote

from .cut import CutError, cut
from .folder import Folder
from .games import Allowed, Game, NotAllowed, read_game
from .index import Lab, LabError, Unreachable

# The whole rink is in every picture. The following camera leaves the play now and then.
VIEW = "pano"
WHY_NOT = {
    "not_allowed": "is not in an allowed league",
    "left_out": "stays out",
    "too_early": "was asked for before saving may start",
    "saving": "is being saved",
    "saved": "is already saved",
    "withdrawn": "was removed",
    "expired": "has reached its end date",
}


class Stopped(Exception):
    """One sentence for the owner."""


def line(game: Game) -> str:
    return f"{game.game}  {game.start[:16].replace('T', ' ')}  {game.home.name} - {game.away.name}  {game.role}"


def choose(lab: Lab, allowed: Allowed, wanted: list[tuple[int, str]], say, read=read_game) -> list[Game]:
    """The games that may be saved. No request to LiveBarn has been made yet."""
    games = []
    for number, role in wanted:
        try:
            games.append(read(allowed, number, role))
        except NotAllowed:
            say(f"{number} {WHY_NOT['not_allowed']}.")
    if not games:
        return []
    answers = lab.call("check", games=[asdict(game) for game in games])
    for game, answer in zip(games, answers, strict=True):
        if answer:
            say(f"{game.game} {WHY_NOT.get(answer, 'may not be saved')}.")
    return [game for game, answer in zip(games, answers, strict=True) if answer is None]


def _quote(barn, allowed: Allowed, game: Game) -> Quote:
    venue, surface = allowed.rink(game)
    return barn.quote(venue, surface, game.start, game.end, view=VIEW)


def save(lab: Lab, folder: Folder, allowed: Allowed, games: list[Game], barn, say, ask) -> None:
    agreed = []
    left = 0
    for game in games:
        try:
            quote = _quote(barn, allowed, game)
        except LiveBarnError as error:
            if error.code == "incomplete":
                say(f"   -      {line(game)}  no longer whole at LiveBarn")
                continue
            raise Stopped(f"LiveBarn could not price {game.game}: {error.code}. Nothing was taken.") from None
        agreed.append((game, quote.required_minutes))
        left = quote.remaining_minutes
        say(f"{quote.required_minutes:4} min  {line(game)}")
    if not agreed:
        raise Stopped("No game to save.")
    total = sum(minutes for _, minutes in agreed)
    say(f"{total:4} min in all, {left} left.")
    if total > left:
        raise Stopped("Not enough minutes are left. Nothing was taken.")
    if ask("Type the total to start: ").strip() != str(total):
        raise Stopped("Nothing was taken.")
    charged = 0
    for game, minutes in agreed:
        charged += _save_one(lab, folder, allowed, game, minutes, barn, charged)
        say(f"Saved {game.game}.")
    say(f"{charged} min charged.")


def _save_one(lab: Lab, folder: Folder, allowed: Allowed, game: Game, minutes: int, barn, before: int) -> int:
    # The lab reads the left-out list once more here, just before the download.
    try:
        film = lab.call("begin", game=asdict(game))["film"]
    except LabError as error:
        raise Stopped(
            f"{game.game} {WHY_NOT.get(error.code, 'may not be saved')}. {before} min charged."
        ) from None
    charged = 0
    uncertain = False
    work: Path | None = None
    done = False
    try:
        work = folder.work(film)
        quote = _quote(barn, allowed, game)
        if quote.required_minutes != minutes:
            raise Stopped(f"{game.game} now needs {quote.required_minutes} min.")
        recordings = barn.download(quote, work, max_minutes=minutes)
        charged = sum(recording.charged_minutes for recording in recordings)
        lab.put(film, "film", cut(recordings, work))
        done = True
        return charged
    except LiveBarnError as error:
        charged = error.charged_minutes
        uncertain = error.uncertain
        reason = f"LiveBarn stopped {game.game}: {error.code}."
    except LabError as error:
        reason = f"{game.game} could not be stored: {error.code}."
    except Unreachable:
        reason = f"The index stopped answering during {game.game}."
    except (CutError, Stopped) as error:
        reason = f"{game.game}: {error}"
    finally:
        # Also when the owner stops the program with Control-C.
        if work:
            shutil.rmtree(work, ignore_errors=True)
        if not done:
            _drop(lab, film)
    sure = " LiveBarn may have charged more; check the account." if uncertain else ""
    raise Stopped(f"{reason} It was not saved. {before + charged} min charged.{sure} Take it off the list to go on without it.")


def _drop(lab: Lab, film: str) -> None:
    try:
        lab.call("drop", film=film)
    except (LabError, Unreachable):
        # The next start drops it, and the lab does so by itself after a day.
        pass
