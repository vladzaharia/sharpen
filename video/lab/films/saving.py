"""Saves whole games and sessions: agree the minutes, take each half hour once, cut it at once, store the film.

A half hour also holds the ice before and after. It lies in one folder, which every start and the daily job
empty first, and it is deleted as soon as it is cut. What is cut out of it is paid for, so it waits in the
game's own folder, and the same request asked again goes on from there."""

from __future__ import annotations

import functools
import shutil
from dataclasses import asdict
from datetime import datetime
from pathlib import Path

from livebarn import Block, Limits, LiveBarnError, Quote, Recording, plan_blocks
from livebarn.planning import is_half_hour, middle_of, milliseconds

from .cut import FILM, CutError, cut, join
from .folder import KEPT, Folder
from .games import Allowed, Game, NoAnswer, NotAllowed, read_game
from .index import PAUSES, Lab, LabError, Unreachable

# The whole rink is in every picture. The following camera leaves the play now and then.
VIEW = "pano"
GIB = 1024**3
# The largest sheet on the list makes about 2.7 GB in a half hour and 8 GB in a game. There is no whole time
# for a file: 20 seconds without a byte end a try, and a file that is paid for is tried again.
LIMITS = Limits(file_bytes=4 * GIB, total_bytes=16 * GIB, file_seconds=None, waits=(5, 15, 30, 60, 120, 240))
# The half hours and their pieces. The name has no last day, so whatever is in it goes at the next start.
NOW = "now"
# After these LiveBarn gives nothing more, or nobody knows what it charges.
OVER = (
    "sign_in_refused",
    "sign_in_unanswered",
    "unauthorized",
    "restricted",
    "allowance_unknown",
    "insufficient_allowance",
    "charge_unconfirmed",
)
WHY_NOT = {
    "not_allowed": "is not on the list of what may be saved",
    "left_out": "stays out",
    "saving": "is still being saved from an earlier run",
    "saved": "is already saved",
    "withdrawn": "was removed",
    "expired": "has reached its end date",
}


class Stopped(Exception):
    """One sentence for the owner."""


class NotLetIn(Stopped):
    """LiveBarn refused the sign-in, so nothing more is asked of it."""


def line(allowed: Allowed, game: Game) -> str:
    when = game.start[:16].replace("T", " ")
    teams = f"{game.home.name} - {game.away.name}"
    return f"{game.game}  {when}  {teams}  {allowed.rink_name(game)}  for {game.purpose}"


def _begun(folder: Folder, film: dict) -> Path | None:
    """The folder of a film that has some of its half hours, and is not joined yet."""
    found = folder.waiting(film)
    return found[0] if found and not (found[0] / FILM).exists() else None


def choose(
    lab: Lab, folder: Folder, allowed: Allowed, numbers: list[int], purpose: str, say, unsaved: dict, read=read_game
) -> list[Game]:
    """The games named in the request that may be saved and are not saved yet. No request to LiveBarn has been made.

    One that may not be saved is named in `unsaved` with the reason, and the others go on."""
    films = {
        film["game"]: film
        for film in lab.again(lambda: lab.call("status"))["films"]
        if film["state"] == "saved" or _begun(folder, film)
    }

    def refuse(number: int, why: str) -> None:
        unsaved[number] = why
        say(why)

    games = []
    for number in dict.fromkeys(numbers):
        film = films.get(f"{allowed.calendar}-{number}")
        saved = film and film["state"] == "saved"
        if saved and film["purpose"] == purpose:
            say(f"{number} is already saved for {purpose}.")
            unsaved.pop(number, None)
            continue
        try:
            if film and film["purpose"] != purpose:
                known = film["purpose"]
                # What is for scouting stays for scouting.
                other = f" change {number} --for {purpose} changes that, and costs no minutes."
                raise Stopped(
                    f"{number} is {'' if saved else 'being '}saved for {known} and not for {purpose}."
                    f"{other if saved and known != 'scouting' else ''}"
                )
            game = lab.again(functools.partial(read, allowed, number, purpose), NoAnswer)
            if film and (film["start"], film["end"]) != (game.start, game.end):
                raise Stopped(f"{number} has another time in the calendar than when its saving began.")
            games.append(game)
        except NotAllowed:
            refuse(number, f"{number} {WHY_NOT['not_allowed']}.")
        except NoAnswer:
            refuse(number, f"The calendar did not answer for {number}.")
        except (Stopped, ValueError) as error:
            refuse(number, str(error))
    answers = lab.again(lambda: lab.call("check", games=[asdict(game) for game in games])) if games else []
    good = []
    for game, answer in zip(games, answers, strict=True):
        # One of an earlier run is taken up again. The lab says so only when it may still be saved.
        if answer and not (answer == "saving" and f"{game.calendar}-{game.game}" in films):
            refuse(game.game, f"{game.game} {WHY_NOT.get(answer, 'may not be saved')}.")
        else:
            good.append(game)
    if unsaved and not good:
        raise Stopped("No game to save. Nothing was taken.")
    return good


def day(timestamp: int) -> str:
    return datetime.fromtimestamp(timestamp / 1000).strftime("%Y-%m-%d")


def last_day(film: dict) -> str:
    """Here a folder goes at the start of its last day in UTC, which is the day before in Seattle."""
    return day(film["expiresAt"] - film["expiresAt"] % 86_400_000)


def _halves(allowed: Allowed, game: Game) -> list[tuple[int, int, int]]:
    """The half hours a game lies in: the sheet, and when each starts."""
    return [(*allowed.rink(game), block.start_ms) for block in plan_blocks(game.start, game.end)]


def _place(work: Path, half: tuple[int, int, int]) -> Path:
    """Where a game's folder has its part of a half hour."""
    return work / f"{half[2]}.mp4"


def _key(half: tuple[int, int, int]) -> str:
    """What the minutes of a half hour that is charged and not cut yet are written down under."""
    return "-".join(map(str, half))


def _on_time(quote: Quote, halves: list[tuple[int, int, int]]) -> bool:
    """One recording for each half hour, and each says that it starts where the half hour does."""
    return len(quote.blocks) == len(halves) and all(
        is_half_hour(block, start) for block, (_, _, start) in zip(quote.blocks, halves, strict=True)
    )


def _too_large(quote: Quote) -> bool:
    """By the picture LiveBarn lists, with a quarter to spare. Without one the size is not known."""
    sizes = quote.listed_bytes
    return sizes is None or max(sizes) * 5 // 4 > LIMITS.file_bytes or sum(sizes) * 5 // 4 > LIMITS.total_bytes


def _no_room(folder: Folder, quote: Quote) -> str | None:
    """The half hours, their cut pieces and the film lie beside each other for a while."""
    need = 3 * sum(quote.listed_bytes) * 5 // 4 + GIB
    return f"needs {need // GIB + 1} GB free on this Mac" if shutil.disk_usage(folder.root).free < need else None


class _Door:
    """LiveBarn, signed in. When it no longer knows the sign-in there is one more, and only one in a run."""

    def __init__(self, enter, wait):
        self._enter, self._wait = enter, wait
        self.barn = enter()
        self.renewed = False

    def ask(self, what):
        """Asks again after a lost connection or a new sign-in, but never once a charge was tried."""
        pauses = iter(PAUSES)
        while True:
            try:
                return what(self.barn)
            except LiveBarnError as error:
                if error.charged_minutes or error.uncertain:
                    raise
                if error.code == "unavailable" and (pause := next(pauses, None)):
                    self._wait(pause)
                elif error.code == "unauthorized" and not self.renewed:
                    self.renewed = True
                    self.barn = self._enter()
                else:
                    raise


def save(
    lab: Lab, folder: Folder, allowed: Allowed, games: list[Game], enter, say, ask, spend: int, unsaved: dict
) -> None:
    """`spend` is the most the quoted minutes may be. `enter` signs in. `ask` is only for paying a second time.

    The first to leave LiveBarn is saved first. A failure of one does not stop the others. `unsaved` has every
    game with the reason why it is not saved, and loses those that are."""
    begun = {
        int(film["game"].rsplit("-", 1)[1]): (film, work)
        for film in lab.again(lambda: lab.call("status"))["films"]
        if (work := _begun(folder, film))
    }
    door = _Door(enter, lab.wait)
    agreed = []
    needed = set()
    left = 0
    refused = False

    def leave(game: Game, why: str) -> None:
        unsaved[game.game] = f"{line(allowed, game)}  {why}"
        say(f"   -      {unsaved[game.game]}")

    for game in sorted(games, key=lambda game: game.start):
        halves = _halves(allowed, game)
        missing = [half for half in halves if game.game not in begun or not _place(begun[game.game][1], half).exists()]
        quote = None
        if missing:
            wanted = halves[halves.index(missing[0]) : halves.index(missing[-1]) + 1]
            place = (*allowed.rink(game), middle_of(wanted[0][2])[0], middle_of(wanted[-1][2])[1])
            try:
                quote = door.ask(lambda barn, place=place: barn.quote(*place, view=VIEW))
            except LiveBarnError as error:
                why = "no longer whole at LiveBarn" if error.code == "incomplete" else f"not priced: {error.code}"
                leave(game, why)
                # One recording may be private. A second refusal is about the account.
                if error.code in OVER and (error.code != "restricted" or refused):
                    raise Stopped(f"LiveBarn could not price {game.game}: {error.code}. Nothing was taken.") from None
                refused = error.code == "restricted"
                continue
            refused = False
            if not _on_time(quote, wanted):
                leave(game, "LiveBarn's clock is wrong there")
                continue
            if _too_large(quote):
                leave(game, "too large, or its size is not listed")
                continue
            if short := _no_room(folder, quote):
                raise Stopped(f"{game.game} {short}. Nothing was taken.")
            left = quote.remaining_minutes
        paid = folder.paid()
        spent = sum(paid.get(_key(half), 0) for half in missing)
        if spent and ask(
            f"{game.game} may have cost {spent} min that are lost. Type yes to pay for them again: "
        ).strip() != "yes":
            leave(game, f"{spent} min are lost, and are paid for again only with --pay-again")
            continue
        agreed.append((game, quote))
        # A half hour that two of them share is paid for once.
        new = set(missing) - needed
        needed |= new
        say(f"{30 * len(new):4} min  {line(allowed, game)}")
    if not agreed:
        raise Stopped("No game to save.")
    if needed:
        total = 30 * len(needed)
        if total > left:
            raise Stopped(f"{total} min are needed and {left} are left. Nothing was taken.")
        say(f"{total:4} min in all. {left} min are left now, {left - total} after.")
        if total > spend:
            raise Stopped(f"{total} min are needed and {spend} may be spent. Nothing was taken.")
    run = _Run(lab, folder, allowed, door, [game for game, _ in agreed], begun, unsaved)
    try:
        for game, quote in agreed:
            say(run.save(game, quote) or f"Saved {game.game}.")
    finally:
        shutil.rmtree(run.now, ignore_errors=True)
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
        case CutError() | NotLetIn():
            return f"{game}: {error}"
    return f"{game} {error}"


# Everything that may end a game half way, Control-C and a full disk among it.
_ENDS = (LiveBarnError, LabError, Unreachable, CutError, Stopped, OSError, KeyboardInterrupt)


class _Run:
    """The games of one request. Each half hour is loaded once and cut for all of them that lie in it."""

    def __init__(
        self, lab: Lab, folder: Folder, allowed: Allowed, door: _Door, games: list[Game], begun: dict, unsaved: dict
    ):
        self.lab, self.folder, self.allowed, self.door = lab, folder, allowed, door
        self.games = games
        # Each game that the lab knows of: its film there, and its folder here.
        self.begun: dict[int, tuple[dict, Path]] = begun
        self.unsaved = unsaved
        self.charged = 0
        self.unsent = 0
        # Games that cannot be saved in this run any more.
        self.broken: dict[int, Exception] = {}
        self.now = folder.root / NOW
        self.now.mkdir(mode=0o700)

    def save(self, game: Game, quote: Quote | None) -> str | None:
        """Why the game is not saved, or nothing. What keeps the others from being saved too is raised."""
        try:
            if quote and (short := _no_room(self.folder, quote)):
                raise Stopped(f"{short}.")
            halves = _halves(self.allowed, game)
            for half in halves:
                self._piece(game, half)
            film, work = self.begun[game.game]
            pieces = [_place(work, half) for half in halves]
            whole = work / "whole.mp4"
            join(pieces, whole)
            # With this name the next start sends it by itself.
            whole.replace(work / FILM)
            for piece in pieces:
                piece.unlink()
            state = {**self.folder.kept(work), "sent": {}}
            _send(self.lab, self.folder, film["id"], work, state)
            self.unsaved.pop(game.game, None)
            return None
        except _ENDS as error:
            why = _why(error, game.game)
            film, work = self.begun.get(game.game, (None, None))
            if film and (work / KEPT).exists():
                self.unsent += (work / FILM).exists()
                why += f" What is paid for is kept on this Mac until {last_day(film)}. Save again to finish it."
            else:
                why += " It was not saved."
                if film:
                    shutil.rmtree(work, ignore_errors=True)
                    _drop(self.lab, film["id"])
            self.unsaved[game.game] = why
            if not self._over(error):
                return why
        finally:
            self.games = [other for other in self.games if other != game]
        sure = " LiveBarn may have charged more; check the account." if self.door.barn.uncertain else ""
        raise Stopped(f"{why} {self.charged} min charged.{sure}")

    def _over(self, error: BaseException) -> bool:
        """Whether the others would fail the same way, or cost what nobody can say."""
        if isinstance(error, LiveBarnError):
            # The next request signs in once more.
            forgotten = error.code == "unauthorized" and not self.door.renewed
            return self.door.barn.uncertain or (error.code in OVER and not forgotten)
        return (
            self.unsent > 1
            or isinstance(error, NotLetIn)
            or not isinstance(error, (LabError, CutError, Stopped))
        )

    def _has(self, game: Game, half: tuple[int, int, int]) -> bool:
        return game.game in self.begun and _place(self.begun[game.game][1], half).exists()

    def _piece(self, game: Game, half: tuple[int, int, int]) -> None:
        """Sees to it that the game's folder has its part of a half hour."""
        if game.game not in self.broken and not self._has(game, half):
            self._load(half)
        if game.game in self.broken:
            raise self.broken[game.game]

    def _begin(self, game: Game) -> None:
        """Lists the game in the lab, which reads the left-out list once more here, just before the download."""
        if game.game in self.begun:
            return

        def ask() -> dict:
            try:
                answer = self.lab.call("begin", game=asdict(game))
                return {"id": answer["film"], "expiresAt": answer["expiresAt"]}
            except LabError as error:
                # Only this run can have begun it, and the answer was lost.
                if error.code == "saving":
                    for film in self.lab.call("status")["films"]:
                        if film["game"] == f"{game.calendar}-{game.game}" and film["state"] == "saving":
                            return film
                raise

        film = self.lab.again(ask)
        self.begun[game.game] = film, self.folder.work(film["id"], film["expiresAt"])

    def _load(self, half: tuple[int, int, int]) -> None:
        """Pays for a half hour, cuts it for every game that needs it, and deletes it."""
        games = []
        for game in self.games:
            if half in _halves(self.allowed, game) and game.game not in self.broken and not self._has(game, half):
                try:
                    self._begin(game)
                    games.append(game)
                except LabError as error:
                    self.broken[game.game] = error
        if not games:
            return
        recording = self.door.ask(functools.partial(self._take, half))
        try:
            for game in games:
                try:
                    self._cut(recording, game, half)
                except CutError as error:
                    self.broken[game.game] = error
        finally:
            recording.path.unlink()
        if not any(game.game in self.broken for game in games):
            self.folder.pay(_key(half), 0)

    def _take(self, half: tuple[int, int, int], barn) -> Recording:
        venue, surface, start = half
        quote = barn.quote(venue, surface, *middle_of(start), view=VIEW)
        if not _on_time(quote, [half]):
            raise Stopped("has a half hour whose clock is wrong.")
        if _too_large(quote):
            raise Stopped("is too large now.")
        before = self.folder.paid().get(_key(half), 0)
        # Written down first: after a crash nobody knows whether it was charged.
        self.folder.pay(_key(half), before + quote.required_minutes)
        try:
            (recording,) = barn.download(quote, self.now, max_minutes=quote.required_minutes)
        except _ENDS:
            charged = quote.required_minutes if barn.uncertain else barn.charged_minutes
            self.folder.pay(_key(half), before + charged)
            raise
        finally:
            self.charged += barn.charged_minutes
        return recording

    def _cut(self, recording: Recording, game: Game, half: tuple[int, int, int]) -> None:
        """Cuts in the folder that every start empties. What was read back goes on into the game's own."""
        piece = self.now / f"{game.game}-{half[2]}.mp4"
        asked = _part(game, recording.block)
        part = recording.filmed(asked)
        try:
            try:
                cut(recording.path, part, piece)
            except CutError:
                # Once more, because the half hour is paid for and is deleted in any case.
                cut(recording.path, part, piece)
            _, work = self.begun[game.game]
            state = self.folder.kept(work)
            # A game that begins in a gap has its first picture this long after its start.
            late = part.trim_start_ms - asked.trim_start_ms
            if late and half == _halves(self.allowed, game)[0]:
                state["offset"] = late / 1000
            self.folder.keep(work, state)
            piece.replace(_place(work, half))
        finally:
            piece.unlink(missing_ok=True)


def _part(game: Game, block: Block) -> Block:
    """Where the game lies in a recording, by the start that LiveBarn lists for it."""
    start, end = milliseconds(game.start), milliseconds(game.end)
    return Block(
        block.start_ms,
        block.end_ms,
        max(0, start - block.start_ms),
        min(block.end_ms, end) - block.start_ms,
    )


def _send(lab: Lab, folder: Folder, film: str, work: Path, state: dict) -> None:
    """Goes on wherever it was, and only then deletes the film here."""
    keep = functools.partial(folder.keep, work, state)
    lab.put(film, "film", work / FILM, state["sent"], keep, state.get("offset", 0))
    shutil.rmtree(work)


def finish(lab: Lab, folder: Folder, status: dict, say) -> None:
    """Sends the films that are whole, before anything new is paid for."""
    for film in status["films"]:
        found = folder.waiting(film)
        if not found or _begun(folder, film):
            continue
        number = film["game"].rsplit("-", 1)[1]
        try:
            _send(lab, folder, film["id"], *found)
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
