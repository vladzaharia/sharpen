"""Saves whole games: agree the minutes, take the film, cut it, store it, and keep here only what is paid for."""

from __future__ import annotations

import shutil
from dataclasses import asdict
from datetime import datetime
from pathlib import Path

from livebarn import Block, Limits, LiveBarnError, Quote, Recording

from .cut import FILM, CutError, cut
from .folder import Folder
from .games import Allowed, Game, NotAllowed, read_game
from .index import Lab, LabError, Unreachable

# The whole rink is in every picture. The following camera leaves the play now and then.
VIEW = "pano"
GIB = 1024**3
# The largest sheet on the list makes about 2.7 GB in a half hour and 8 GB in a game. There is no whole time
# for a file: 20 seconds without a byte end a try, and a file that is paid for is tried again.
LIMITS = Limits(file_bytes=4 * GIB, total_bytes=16 * GIB, file_seconds=None, waits=(5, 15, 30, 60, 120, 240))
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


def line(allowed: Allowed, game: Game) -> str:
    when = game.start[:16].replace("T", " ")
    teams = f"{game.home.name} - {game.away.name}"
    return f"{game.game}  {when}  {teams}  {allowed.rink_name(game)}  for {game.purpose}"


def choose(lab: Lab, allowed: Allowed, numbers: list[int], purpose: str, say, read=read_game) -> list[Game]:
    """The games named in the request that are not saved yet. No request to LiveBarn has been made.

    One that may not be saved stops them all, so what is asked for is what is paid for."""
    saved = {
        film["game"]: film["purpose"] for film in lab.call("status")["films"] if film["state"] == "saved"
    }
    games = []
    for number in dict.fromkeys(numbers):
        known = saved.get(f"{allowed.calendar}-{number}")
        if known == purpose:
            say(f"{number} is already saved for {purpose}.")
        elif known:
            raise Stopped(
                f"{number} is saved for {known} and not for {purpose}. Nothing was taken. "
                f"change {number} --for {purpose} changes that, and costs no minutes."
            )
        else:
            try:
                games.append(read(allowed, number, purpose))
            except NotAllowed:
                raise Stopped(f"{number} {WHY_NOT['not_allowed']}. Nothing was taken.") from None
    if games:
        for game, answer in zip(games, lab.call("check", games=[asdict(game) for game in games]), strict=True):
            if answer:
                raise Stopped(f"{game.game} {WHY_NOT.get(answer, 'may not be saved')}. Nothing was taken.")
    return games


def day(timestamp: int) -> str:
    return datetime.fromtimestamp(timestamp / 1000).strftime("%Y-%m-%d")


def last_day(film: dict) -> str:
    """Here a folder goes at the start of its last day in UTC, which is the day before in Seattle."""
    return day(film["expiresAt"] - film["expiresAt"] % 86_400_000)


def _quote(barn, allowed: Allowed, game: Game) -> Quote:
    venue, surface = allowed.rink(game)
    return barn.quote(venue, surface, game.start, game.end, view=VIEW)


def _too_large(quote: Quote) -> bool:
    """By the picture LiveBarn lists, with a quarter to spare. Without one the size is not known."""
    sizes = quote.listed_bytes
    return sizes is None or max(sizes) * 5 // 4 > LIMITS.file_bytes or sum(sizes) * 5 // 4 > LIMITS.total_bytes


def _no_room(folder: Folder, quote: Quote) -> str | None:
    """The half hours, their cut pieces and the film lie beside each other for a while."""
    need = 3 * sum(quote.listed_bytes) * 5 // 4 + GIB
    return f"needs {need // GIB + 1} GB free on this Mac" if shutil.disk_usage(folder.root).free < need else None


def save(lab: Lab, folder: Folder, allowed: Allowed, games: list[Game], barn, say, ask, spend: int) -> None:
    """`spend` is the most the quoted minutes may be. `ask` is only for paying a second time."""
    agreed = []
    left = 0
    for game in games:
        try:
            quote = _quote(barn, allowed, game)
        except LiveBarnError as error:
            if error.code == "incomplete":
                say(f"   -      {line(allowed, game)}  no longer whole at LiveBarn")
                continue
            raise Stopped(f"LiveBarn could not price {game.game}: {error.code}. Nothing was taken.") from None
        if _too_large(quote):
            say(f"   -      {line(allowed, game)}  too large, or its size is not listed")
            continue
        if short := _no_room(folder, quote):
            raise Stopped(f"{game.game} {short}. Nothing was taken.")
        spent = folder.paid().get(str(game.game))
        if spent and ask(
            f"{game.game} may have cost {spent} min before, and is not saved. Type {game.game} to pay again: "
        ).strip() != str(game.game):
            say(f"   -      {line(allowed, game)}  not paid for again")
            continue
        agreed.append((game, quote.required_minutes))
        left = quote.remaining_minutes
        say(f"{quote.required_minutes:4} min  {line(allowed, game)}")
    if not agreed:
        raise Stopped("No game to save.")
    total = sum(minutes for _, minutes in agreed)
    if total > left:
        raise Stopped(f"{total} min are needed and {left} are left. Nothing was taken.")
    say(f"{total:4} min in all. {left} min are left now, {left - total} after.")
    if total > spend:
        raise Stopped(f"{total} min are needed and {spend} may be spent. Nothing was taken.")
    charged = 0
    for game, minutes in agreed:
        charged += _save_one(lab, folder, allowed, game, minutes, barn, charged)
        say(f"Saved {game.game}.")
    say(f"{charged} min charged.")


def _why(error: BaseException, game: int) -> str:
    match error:
        case LiveBarnError():
            return f"LiveBarn stopped {game}: {error.code}."
        case LabError():
            known = WHY_NOT.get(error.code)
            return f"{game} {known}." if known else f"The index refused {game}: {error.code}."
        case Unreachable():
            return f"The index stopped answering during {game}."
        case KeyboardInterrupt():
            return f"You stopped {game}."
        case OSError():
            return f"This Mac could not keep {game}: {error.strerror or 'a file failed'}."
        case CutError():
            return f"{game}: {error}"
    return f"{game} {error}"


# Everything that may end a game half way, Control-C and a full disk among it.
_ENDS = (LiveBarnError, LabError, Unreachable, CutError, Stopped, OSError, KeyboardInterrupt)


def _save_one(lab: Lab, folder: Folder, allowed: Allowed, game: Game, minutes: int, barn, before: int) -> int:
    number = str(game.game)
    earlier = folder.paid().get(number, 0)
    film = None
    work = None
    asked = kept = False
    try:
        # The lab reads the left-out list once more here, just before the download.
        begun = lab.call("begin", game=asdict(game))
        film = begun["film"]
        work = folder.work(film, begun["expiresAt"])
        quote = _quote(barn, allowed, game)
        if quote.required_minutes != minutes:
            raise Stopped(f"now needs {quote.required_minutes} min.")
        if _too_large(quote):
            raise Stopped("is too large now.")
        if short := _no_room(folder, quote):
            raise Stopped(f"{short}.")
        # Written down first: after a crash nobody knows whether it was charged.
        folder.pay(number, earlier + minutes)
        asked = True
        recordings = barn.download(quote, work, max_minutes=minutes)
        state = {"recordings": [_row(recording, work) for recording in recordings], "sent": {}}
        folder.keep(work, state)
        kept = True
        _store(lab, folder, film, number, work, state)
        return barn.charged_minutes
    except _ENDS as error:
        charged = barn.charged_minutes if asked else 0
        uncertain = asked and barn.uncertain
        reason = _why(error, game.game)
        if kept:
            reason += f" It is paid for and kept on this Mac until {last_day(begun)}. Save again to finish it."
        else:
            reason += " It was not saved."
            if work:
                shutil.rmtree(work, ignore_errors=True)
            if film:
                _drop(lab, film)
            if asked:
                folder.pay(number, earlier + (charged or (minutes if uncertain else 0)))
    sure = " LiveBarn may have charged more; check the account." if uncertain else ""
    raise Stopped(f"{reason} {before + charged} min charged.{sure}")


def _row(recording: Recording, work: Path) -> dict:
    return {**asdict(recording), "path": str(recording.path.relative_to(work))}


def _store(lab: Lab, folder: Folder, film: str, number: str, work: Path, state: dict) -> None:
    """Goes on wherever it was: cut the half hours, send the film, and only then delete it here."""
    path = work / FILM
    if not path.exists():
        recordings = tuple(
            Recording(**{**row, "path": work / row["path"], "block": Block(**row["block"])})
            for row in state["recordings"]
        )
        path = cut(recordings, work)
    lab.put(film, "film", path, state["sent"], lambda: folder.keep(work, state))
    shutil.rmtree(work)
    folder.pay(number, 0)


def finish(lab: Lab, folder: Folder, status: dict, say) -> None:
    """Saves what is already paid for, before anything new is paid for."""
    for film in status["films"]:
        found = folder.waiting(film)
        if not found:
            continue
        number = film["game"].rsplit("-", 1)[1]
        try:
            _store(lab, folder, film["id"], number, *found)
        except _ENDS as error:
            give_up = f" remove-game {number} gives it up." if isinstance(error, CutError) else ""
            raise Stopped(
                f"{_why(error, int(number))} It is kept on this Mac until {last_day(film)}."
                f"{give_up} Nothing more was charged."
            ) from None
        say(f"Saved {number}. Nothing more was charged.")


def _drop(lab: Lab, film: str) -> None:
    try:
        lab.call("drop", film=film)
    except (LabError, Unreachable):
        # The next start drops it, and the lab does so by itself after its last day.
        pass
