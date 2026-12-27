"""Saves whole games and sessions: agree the minutes, take each half hour once, cut it at once, store the film.

A half hour also holds the ice before and after. It lies in one folder, which every start and the daily job
empty first, and it is deleted as soon as it is cut."""

from __future__ import annotations

import shutil
from dataclasses import asdict
from datetime import datetime
from pathlib import Path

from livebarn import Block, Limits, LiveBarnError, Quote, plan_blocks
from livebarn.planning import HALF_HOUR, milliseconds

from .cut import FILM, CutError, cut, join
from .folder import Folder
from .games import Allowed, Game, NotAllowed, read_game
from .index import Lab, LabError, Unreachable

# The whole rink is in every picture. The following camera leaves the play now and then.
VIEW = "pano"
GIB = 1024**3
# The largest sheet on the list makes about 2.7 GB in a half hour and 8 GB in a game. There is no whole time
# for a file: 20 seconds without a byte end a try, and a file that is paid for is tried again.
LIMITS = Limits(file_bytes=4 * GIB, total_bytes=16 * GIB, file_seconds=None, waits=(5, 15, 30, 60, 120, 240))
# The half hours and their pieces. The name has no last day, so whatever is in it goes at the next start.
NOW = "now"
# LiveBarn lists half hours that begin up to a second off. More than this, and its clock is wrong.
CLOCK_MS = 2_000
# After these LiveBarn gives nothing more, or nobody knows what it charges.
OVER = ("unauthorized", "restricted", "allowance_unknown", "insufficient_allowance", "charge_unconfirmed")
WHY_NOT = {
    "not_allowed": "is not on the list of what may be saved",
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
    """The games named in the request that may be saved and are not saved yet. No request to LiveBarn has been made.

    One that may not be saved is named, and the others go on."""
    saved = {
        film["game"]: film["purpose"] for film in lab.call("status")["films"] if film["state"] == "saved"
    }
    games = []
    refused = False
    for number in dict.fromkeys(numbers):
        known = saved.get(f"{allowed.calendar}-{number}")
        if known == purpose:
            say(f"{number} is already saved for {purpose}.")
            continue
        try:
            if known:
                # What is for scouting stays for scouting.
                other = f" change {number} --for {purpose} changes that, and costs no minutes."
                raise Stopped(
                    f"{number} is saved for {known} and not for {purpose}.{other if known != 'scouting' else ''}"
                )
            games.append(read(allowed, number, purpose))
        except NotAllowed:
            say(f"{number} {WHY_NOT['not_allowed']}.")
            refused = True
        except (Stopped, ValueError) as error:
            say(str(error))
            refused = True
    answers = lab.call("check", games=[asdict(game) for game in games]) if games else []
    for game, answer in zip(games, answers, strict=True):
        if answer:
            say(f"{game.game} {WHY_NOT.get(answer, 'may not be saved')}.")
            refused = True
    games = [game for game, answer in zip(games, answers, strict=True) if not answer]
    if refused and not games:
        raise Stopped("No game to save. Nothing was taken.")
    return games


def day(timestamp: int) -> str:
    return datetime.fromtimestamp(timestamp / 1000).strftime("%Y-%m-%d")


def last_day(film: dict) -> str:
    """Here a folder goes at the start of its last day in UTC, which is the day before in Seattle."""
    return day(film["expiresAt"] - film["expiresAt"] % 86_400_000)


def _halves(allowed: Allowed, game: Game) -> list[tuple[int, int, int]]:
    """The half hours a game lies in: the sheet, and when each starts."""
    return [(*allowed.rink(game), block.start_ms) for block in plan_blocks(game.start, game.end)]


def _on_time(quote: Quote, halves: list[tuple[int, int, int]]) -> bool:
    """One recording for each half hour, and each says that it starts where the half hour does."""
    return len(quote.blocks) == len(halves) and all(
        abs(block.start_ms - start) <= CLOCK_MS for block, (_, _, start) in zip(quote.blocks, halves, strict=True)
    )


def _too_large(quote: Quote) -> bool:
    """By the picture LiveBarn lists, with a quarter to spare. Without one the size is not known."""
    sizes = quote.listed_bytes
    return sizes is None or max(sizes) * 5 // 4 > LIMITS.file_bytes or sum(sizes) * 5 // 4 > LIMITS.total_bytes


def _no_room(folder: Folder, quote: Quote) -> str | None:
    """The half hours, their cut pieces and the film lie beside each other for a while."""
    need = 3 * sum(quote.listed_bytes) * 5 // 4 + GIB
    return f"needs {need // GIB + 1} GB free on this Mac" if shutil.disk_usage(folder.root).free < need else None


def save(lab: Lab, folder: Folder, allowed: Allowed, games: list[Game], barn, say, ask, spend: int) -> None:
    """`spend` is the most the quoted minutes may be. `ask` is only for paying a second time.

    The first to leave LiveBarn is saved first. A failure of one does not stop the others."""
    agreed = []
    halves = set()
    left = 0
    refused = False
    for game in sorted(games, key=lambda game: game.start):
        try:
            quote = barn.quote(*allowed.rink(game), game.start, game.end, view=VIEW)
        except LiveBarnError as error:
            # One recording may be private. A second refusal is about the account.
            if error.code in OVER and (error.code != "restricted" or refused):
                raise Stopped(f"LiveBarn could not price {game.game}: {error.code}. Nothing was taken.") from None
            refused = error.code == "restricted"
            why = "no longer whole at LiveBarn" if error.code == "incomplete" else f"not priced: {error.code}"
            say(f"   -      {line(allowed, game)}  {why}")
            continue
        refused = False
        if not _on_time(quote, _halves(allowed, game)):
            say(f"   -      {line(allowed, game)}  LiveBarn's clock is wrong there")
            continue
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
        agreed.append((game, quote))
        left = quote.remaining_minutes
        # A half hour that two of them share is paid for once.
        new = set(_halves(allowed, game)) - halves
        halves |= new
        say(f"{30 * len(new):4} min  {line(allowed, game)}")
    if not agreed:
        raise Stopped("No game to save.")
    total = 30 * len(halves)
    if total > left:
        raise Stopped(f"{total} min are needed and {left} are left. Nothing was taken.")
    say(f"{total:4} min in all. {left} min are left now, {left - total} after.")
    if total > spend:
        raise Stopped(f"{total} min are needed and {spend} may be spent. Nothing was taken.")
    run = _Run(lab, folder, allowed, barn, [game for game, _ in agreed])
    unsaved = []
    try:
        for game, quote in agreed:
            why = run.save(game, quote)
            if why:
                unsaved.append(str(game.game))
            say(why or f"Saved {game.game}.")
    finally:
        shutil.rmtree(run.now, ignore_errors=True)
    if unsaved:
        raise Stopped(f"Not saved: {', '.join(unsaved)}. {run.charged} min charged.")
    say(f"{run.charged} min charged.")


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


class _Run:
    """The games of one request. Each half hour is loaded once and cut for all of them that lie in it."""

    def __init__(self, lab: Lab, folder: Folder, allowed: Allowed, barn, games: list[Game]):
        self.lab, self.folder, self.allowed, self.barn = lab, folder, allowed, barn
        self.games = games
        self.charged = 0
        self.unsent = 0
        self.uncut: dict[Path, CutError] = {}
        self.now = folder.root / NOW
        self.now.mkdir(mode=0o700)

    def save(self, game: Game, quote: Quote) -> str | None:
        """Why the game is not saved, or nothing. What keeps the others from being saved too is raised."""
        film = work = None
        kept = False
        try:
            # The lab reads the left-out list once more here, just before the download.
            begun = self.lab.call("begin", game=asdict(game))
            film = begun["film"]
            if short := _no_room(self.folder, quote):
                raise Stopped(f"{short}.")
            pieces = [self._piece(game, half) for half in _halves(self.allowed, game)]
            whole = self.now / f"{game.game}.mp4"
            join(pieces, whole)
            # Only the finished film leaves the folder that every start empties.
            work = self.folder.work(film, begun["expiresAt"])
            whole.replace(work / FILM)
            state = {"sent": {}}
            self.folder.keep(work, state)
            kept = True
            _send(self.lab, self.folder, film, str(game.game), work, state)
            return None
        except _ENDS as error:
            why = _why(error, game.game)
            if kept:
                self.unsent += 1
                why += f" It is paid for and kept on this Mac until {last_day(begun)}. Save again to finish it."
            else:
                why += " It was not saved."
                if work:
                    shutil.rmtree(work, ignore_errors=True)
                if film:
                    _drop(self.lab, film)
            if not self._over(error):
                return why
        finally:
            self.games = [other for other in self.games if other != game]
            for path in self.now.glob(f"{game.game}[-.]*"):
                path.unlink()
        sure = " LiveBarn may have charged more; check the account." if self.barn.uncertain else ""
        raise Stopped(f"{why} {self.charged} min charged.{sure}")

    def _over(self, error: BaseException) -> bool:
        """Whether the others would fail the same way, or cost what nobody can say."""
        if isinstance(error, LiveBarnError):
            return error.code in OVER or self.barn.uncertain
        return self.unsent > 1 or not isinstance(error, (LabError, CutError, Stopped))

    def _piece(self, game: Game, half: tuple[int, int, int]) -> Path:
        """What a half hour has of the game."""
        piece = self._place(game, half)
        if not piece.exists() and piece not in self.uncut:
            self._load(half)
        if piece in self.uncut:
            raise self.uncut[piece]
        return piece

    def _place(self, game: Game, half: tuple[int, int, int]) -> Path:
        return self.now / f"{game.game}-{half[2]}.mp4"

    def _load(self, half: tuple[int, int, int]) -> None:
        """Pays for a half hour, cuts it for every game still to come, and deletes it."""
        venue, surface, start = half
        quote = self.barn.quote(venue, surface, start, start + HALF_HOUR, view=VIEW)
        if not _on_time(quote, [half]):
            raise Stopped("has a half hour whose clock is wrong.")
        if _too_large(quote):
            raise Stopped("is too large now.")
        games = [game for game in self.games if half in _halves(self.allowed, game)]
        before = self.folder.paid()

        def note(minutes: int) -> None:
            for game in games:
                self.folder.pay(str(game.game), before.get(str(game.game), 0) + minutes)

        # Written down first: after a crash nobody knows whether it was charged.
        note(quote.required_minutes)
        try:
            (recording,) = self.barn.download(quote, self.now, max_minutes=quote.required_minutes)
        except _ENDS:
            note(self.barn.charged_minutes or (quote.required_minutes if self.barn.uncertain else 0))
            raise
        finally:
            self.charged += self.barn.charged_minutes
        try:
            for game in games:
                piece = self._place(game, half)
                try:
                    cut(recording.path, _part(game, recording.block), piece)
                except CutError as error:
                    piece.unlink(missing_ok=True)
                    self.uncut[piece] = error
        finally:
            recording.path.unlink()


def _part(game: Game, block: Block) -> Block:
    """Where the game lies in a recording, by the start that LiveBarn lists for it."""
    start, end = milliseconds(game.start), milliseconds(game.end)
    return Block(
        block.start_ms,
        block.end_ms,
        max(0, start - block.start_ms),
        min(block.end_ms, end) - block.start_ms,
    )


def _send(lab: Lab, folder: Folder, film: str, number: str, work: Path, state: dict) -> None:
    """Goes on wherever it was, and only then deletes the film here."""
    lab.put(film, "film", work / FILM, state["sent"], lambda: folder.keep(work, state))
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
            _send(lab, folder, film["id"], number, *found)
        except _ENDS as error:
            why = (
                f"{_why(error, int(number))} It is kept on this Mac until {last_day(film)}. "
                "Nothing more was charged."
            )
            if not isinstance(error, LabError):
                raise Stopped(why) from None
            say(why)
            continue
        say(f"Saved {number}. Nothing more was charged.")


def _drop(lab: Lab, film: str) -> None:
    try:
        lab.call("drop", film=film)
    except (LabError, Unreachable):
        # The next start drops it, and the lab does so by itself after its last day.
        pass
