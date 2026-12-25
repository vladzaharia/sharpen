from __future__ import annotations

import argparse
import contextlib
import getpass
import os
import subprocess
import sys
from datetime import date, datetime, timedelta

from .folder import Folder, today
from .games import PURPOSES, Allowed
from .index import Lab, LabError, Unreachable, digest, has_key, make_key, read_key
from .saving import LIMITS, Stopped, choose, day, finish, last_day, save

OPEN_REASONS = ("check", "label", "train", "test")
REMOVE_REASONS = ("person_asked", "team_asked", "rink_asked", "wrong_game")
DAILY = "here.sharpen.hone-films-expire"


def end(folder: Folder, say) -> None:
    """Ends what is due on this Mac. It needs neither the credential nor the index."""
    ended, left = folder.expire(today())
    if ended:
        say(f"Deleted {ended} ended or unfinished on this Mac.")
    if left:
        names = "".join(f"\n    {path}" for path in left)
        raise Stopped(f"Its day has come, but macOS did not delete it. Delete it yourself, then start again:{names}")


def tidy(lab: Lab, folder: Folder, say) -> tuple[dict, list[dict]]:
    """Brings this Mac and the index together, before anything else."""
    end(folder, say)
    status = lab.call("status")
    paid = folder.paid()
    for film in status["films"]:
        if film["state"] != "saving":
            if number(film) in paid:
                folder.pay(number(film), 0)
        elif folder.waiting(film):
            say(f"{number(film)} is paid for and not saved yet. Save again before {last_day(film)}.")
        else:
            try:
                lab.call("drop", film=film["id"])
                say(f"Dropped the unfinished {number(film)}.")
            except LabError:
                # The bucket failed. The lab goes on with it by itself.
                say(f"The unfinished {number(film)} is not dropped yet.")
    deleted, gone = folder.sweep(status)
    for start in range(0, len(gone), 1000):
        lab.call("gone", files=gone[start : start + 1000])
    return status, deleted


def number(film: dict) -> str:
    return film["game"].rsplit("-", 1)[1]


def found(status: dict, game: int, *states: str) -> dict:
    """The game in one of these states, or in any."""
    for film in status["films"]:
        if number(film) == str(game) and (not states or film["state"] in states):
            return film
    raise Stopped(f"{game} is not saved.")


def left_out(answer: dict, team: str) -> str:
    if answer["known"]:
        return "Their games stay out from now on."
    names = "".join(f"\n    {name}" for name in answer["teams"]) or " none"
    return f"No saved game has a team named {team}, so none was removed. The saved teams:{names}"


def about(film: dict) -> str:
    return f"{number(film)}  {film['start'][:10]}  {film['home']} - {film['away']}  for {film['purpose']}"


def show(status: dict, say) -> None:
    for film in status["films"]:
        files = [file for file in status["files"] if file["film"] == film["id"]]
        end = f"until {day(film['expiresAt'])}" if film["state"] == "saved" else film["state"]
        say(f"{about(film)}, asked for {day(film['askedAt'])}  {end}")
        for file in files:
            say(f"    {file['kind']}  {file['place']}  {file['bytes']} bytes  {file['id']}")
    if not status["films"]:
        say("No game is saved.")
    for row in status["leftOut"]:
        say(f"Out: {row['team']} {row['number']}  {row['from_day']} to {row['to_day'] or 'further notice'}")


def report(lab: Lab, folder: Folder, removed: list[dict], say) -> None:
    """Deletes the copies here too, then says what went."""
    _, copies = tidy(lab, folder, say)
    for film in removed:
        here = [copy for copy in copies if copy["film"] == film["film"]]
        say(f"Removed {number(film)} of {film['start'][:10]}:")
        for file in film["deleted"]:
            say(f"    {file['kind']}  {file['place']}  {file['bytes']} bytes  {file['file']}")
        for copy in here:
            say(f"    {copy['kind']}  mac  {copy['bytes']} bytes  {copy['id']}")
        say(f"    The label tool has its own folder. Remove {film['game']} there too.")
    if removed:
        say(f"Out of new training from {date.today()}. A model trained before that is not changed.")
    left = [number(film) for film in removed if not film["done"]]
    if left:
        raise Stopped(
            f"Not all is gone: the bucket failed for {', '.join(left)}. The lab goes on by itself. "
            "Run this again to see the end."
        )


def daily_job() -> bool:
    """Whether macOS has the job that deletes ended copies."""
    job = f"gui/{os.getuid()}/{DAILY}"
    return subprocess.run(["/bin/launchctl", "print", job], capture_output=True).returncode == 0


def need_daily_job() -> None:
    """Before any film comes to this Mac, also one that is only on its way to the bucket."""
    if not daily_job():
        raise Stopped(
            "The daily deletion is not loaded on this Mac, so no film was brought here. "
            "Do section 4 of the runbook hone-training-film.md, then start again."
        )


def need_text_live(live: str, today: date) -> None:
    """Players can read about it for two days before any game is saved. The day it went live is the first."""
    if not live.strip():
        raise Stopped("The runbook has no day on which the Hone+ text went live, so nothing is saved.")
    try:
        first = date.fromisoformat(live.strip())
    except ValueError:
        raise Stopped(f"{live} is not a day like 2026-12-31, so nothing is saved.") from None
    if today < first + timedelta(days=2):
        raise Stopped(f"The Hone+ text is live from {first}. Games can be saved from {first + timedelta(days=2)}.")


def copy(lab: Lab, folder: Folder, status: dict, game: int, reason: str, purpose: str, say) -> None:
    need_daily_job()
    film = found(status, game, "saved")
    if film["purpose"] != purpose:
        raise Stopped(f"{game} is saved for {film['purpose']} and not for {purpose}. Nothing was copied.")
    source = next(
        file
        for file in status["files"]
        if file["film"] == film["id"] and file["kind"] == "film" and file["place"] == "bucket"
    )
    facts = {"bytes": source["bytes"], "sha256": source["sha256"]}
    # Listed before the first byte arrives, so no copy is ever unknown to the index.
    listed = lab.call("file", film=film["id"], kind="film", place="mac", **facts)
    file = listed["file"]
    path = folder.copy(film["id"], file, listed["expiresAt"])
    # It gets its name once it is whole. What a crash leaves has no listed name, so the next start deletes it.
    part = path.with_name(f"{file}.part")
    good = False
    try:
        lab.open(film["id"], source["id"], reason, purpose, part)
        good = digest(part) == source["sha256"]
        if good:
            part.rename(path)
    finally:
        if not good:
            part.unlink(missing_ok=True)
            lab.call("gone", files=[file])
    if not good:
        raise Stopped("The copy was not whole and is deleted.")
    say(f"{path}\nIt is deleted by {day(listed['expiresAt'])}.")


def change(lab: Lab, status: dict, game: int, purpose: str, say, ask) -> None:
    """The owner asks for a saved game again, for the other purpose."""
    film = found(status, game, "saved")
    if film["purpose"] == purpose:
        raise Stopped(f"{game} is already saved for {purpose}.")
    say(about(film))
    question = f"From now on it is for {purpose} and no longer for {film['purpose']}. Type yes to change: "
    if ask(question).strip() != "yes":
        raise Stopped("Nothing was changed.")
    try:
        lab.call("change", film=film["id"], purpose=purpose)
    except LabError as error:
        if error.code != "opened":
            raise
        raise Stopped(f"{game} was opened before, so a model may know it. It stays for {film['purpose']}.") from None
    say(f"{game} is for {purpose} now.")


def arguments() -> argparse.Namespace:
    parser = argparse.ArgumentParser(prog="python3 -m lab.films")
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("key", help="make the credential").add_argument("--new", action="store_true")
    saving = commands.add_parser("save", help="save the games that were asked for")
    saving.add_argument("games", type=int, nargs="+", metavar="game")
    saving.add_argument("--for", dest="purpose", choices=PURPOSES, required=True)
    saving.add_argument("--text-live", required=True, metavar="day", help="when the Hone+ text went live")
    changing = commands.add_parser("change", help="change what a saved game is for")
    changing.add_argument("game", type=int)
    changing.add_argument("--for", dest="purpose", choices=PURPOSES, required=True)
    commands.add_parser("list", help="what is saved and what stays out")
    commands.add_parser("log", help="every open and removal")
    copying = commands.add_parser("copy", help="copy one game to this Mac")
    copying.add_argument("game", type=int)
    copying.add_argument("--for", dest="purpose", choices=PURPOSES, required=True)
    copying.add_argument("--reason", choices=OPEN_REASONS, required=True)
    game = commands.add_parser("remove-game", help="remove one game and every file made from it")
    game.add_argument("game", type=int)
    game.add_argument("--reason", choices=REMOVE_REASONS, required=True)
    person = commands.add_parser("remove-person", help="remove every game a player may be in")
    person.add_argument("team")
    person.add_argument("number")
    person.add_argument("--from", dest="start", type=date.fromisoformat, required=True)
    person.add_argument("--to", dest="end", type=date.fromisoformat)
    person.add_argument("--reason", choices=REMOVE_REASONS, default="person_asked")
    return parser.parse_args()


@contextlib.contextmanager
def awake():
    """An idle Mac would sleep in the middle of a game. A closed lid still puts it to sleep."""
    program = subprocess.Popen(["/usr/bin/caffeinate", "-i", "-w", str(os.getpid())])
    try:
        yield
    finally:
        program.terminate()
        program.wait()


def take(lab: Lab, folder: Folder, status: dict, numbers: list[int], purpose: str) -> None:
    need_daily_job()
    finish(lab, folder, status, print)
    allowed = Allowed()
    games = choose(lab, allowed, numbers, purpose, print)
    if not games:
        return
    from livebarn import LiveBarn, LiveBarnError
    from livebarn.signin import sign_in

    try:
        session = sign_in(input("LiveBarn email: ").strip(), getpass.getpass("LiveBarn password: "))
        barn = LiveBarn(session, limits=LIMITS)
    except LiveBarnError as error:
        raise Stopped(f"LiveBarn did not let you in: {error.code}. Nothing was taken.") from None
    save(lab, folder, allowed, games, barn, print, input)


def run(options: argparse.Namespace) -> None:
    if options.command == "key":
        if has_key() and not options.new:
            raise Stopped("There is a credential already. --new replaces it; deploy the lab after that.")
        make_key()
        print("The credential is in the keychain.")
        return
    folder = Folder()
    try:
        end(folder, print)
        folder.check_backups()
        if options.command == "save":
            need_text_live(options.text_live, date.today())
        key = read_key()
        if not key:
            raise Stopped("macOS gave no credential. Nothing more was done.")
        lab = Lab(key)
        status, _ = tidy(lab, folder, print)
        if options.command == "save":
            with awake():
                take(lab, folder, status, options.games, options.purpose)
        elif options.command == "list":
            show(status, print)
        elif options.command == "log":
            for row in lab.call("log"):
                when = datetime.fromtimestamp(row["at"] / 1000).strftime("%Y-%m-%d %H:%M")
                print(f"{when}  {row['action']}  {row['reason']}  {row['film'] or ''}  {row['file'] or ''}")
        elif options.command == "copy":
            copy(lab, folder, status, options.game, options.reason, options.purpose, print)
        elif options.command == "change":
            change(lab, status, options.game, options.purpose, print, input)
        elif options.command == "remove-game":
            film = found(status, options.game)
            report(lab, folder, [lab.call("remove", film=film["id"], reason=options.reason)], print)
        else:
            answer = lab.call(
                "leave-out",
                team=options.team,
                number=options.number,
                **{"from": str(options.start), "to": str(options.end) if options.end else None},
                reason=options.reason,
            )
            print(left_out(answer, options.team))
            report(lab, folder, answer["removed"], print)
    finally:
        folder.close()


def main() -> int:
    os.umask(0o077)
    try:
        run(arguments())
    except Unreachable:
        print("The index does not answer. Nothing more was done.", file=sys.stderr)
    except LabError as error:
        print(f"The index refused: {error.code}.", file=sys.stderr)
    except (Stopped, ValueError, OSError) as error:
        print(error, file=sys.stderr)
    except KeyboardInterrupt:
        print("Stopped.", file=sys.stderr)
    else:
        return 0
    return 1


if __name__ == "__main__":
    sys.exit(main())
