from __future__ import annotations

import argparse
import getpass
import os
import sys
from datetime import UTC, date, datetime
from pathlib import Path

from .folder import Folder
from .games import Allowed, read_list
from .index import Lab, LabError, Unreachable, digest, make_key, read_key
from .saving import Stopped, choose, save

OPEN_REASONS = ("check", "label", "train", "test")
REMOVE_REASONS = ("person_asked", "team_asked", "rink_asked", "wrong_game")


def tidy(lab: Lab, folder: Folder, say) -> tuple[dict, list[dict]]:
    """Ends what is due on this Mac, before anything else. The first part needs no index."""
    ended = folder.expire(datetime.now(UTC).strftime("%Y%m%d"))
    if ended:
        say(f"Deleted {ended} ended or unfinished on this Mac.")
    status = lab.call("status")
    for film in status["films"]:
        if film["state"] == "saving":
            lab.call("drop", film=film["id"])
            say(f"Dropped the unfinished {number(film)}.")
    deleted, gone = folder.sweep(status)
    for start in range(0, len(gone), 1000):
        lab.call("gone", files=gone[start : start + 1000])
    return status, deleted


def number(film: dict) -> str:
    return film["game"].split(":")[1]


def day(timestamp: int) -> str:
    return datetime.fromtimestamp(timestamp / 1000).strftime("%Y-%m-%d")


def saved(status: dict, game: int) -> dict:
    for film in status["films"]:
        if number(film) == str(game) and film["state"] == "saved":
            return film
    raise Stopped(f"{game} is not saved.")


def show(status: dict, say) -> None:
    for film in status["films"]:
        files = [file for file in status["files"] if file["film"] == film["id"]]
        end = f"until {day(film['expiresAt'])}" if film["state"] == "saved" else film["state"]
        say(f"{number(film)}  {film['start'][:10]}  {film['home']} - {film['away']}  {film['role']}  {end}")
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
    if removed:
        say(f"Out of new training from {date.today()}. A model trained before that is not changed.")


def copy(lab: Lab, folder: Folder, status: dict, game: int, reason: str, say) -> None:
    film = saved(status, game)
    source = next(
        file
        for file in status["files"]
        if file["film"] == film["id"] and file["kind"] == "film" and file["place"] == "bucket"
    )
    facts = {"bytes": source["bytes"], "sha256": source["sha256"]}
    # Listed before the first byte arrives, so no copy is ever unknown to the index.
    file = lab.call("file", film=film["id"], kind="film", place="mac", **facts)["file"]
    path = folder.copy(film["id"], file, film["expiresAt"])
    good = False
    try:
        lab.open(film["id"], source["id"], reason, path)
        good = digest(path) == source["sha256"]
    finally:
        if not good:
            path.unlink(missing_ok=True)
            lab.call("gone", files=[file])
    if not good:
        raise Stopped("The copy was not whole and is deleted.")
    say(f"{path}\nIt is deleted on {day(film['expiresAt'])}.")


def arguments() -> argparse.Namespace:
    parser = argparse.ArgumentParser(prog="python3 -m lab.films")
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("key", help="make the credential").add_argument("--new", action="store_true")
    commands.add_parser("save", help="save the games in a list").add_argument("list", type=Path)
    commands.add_parser("list", help="what is saved and what stays out")
    commands.add_parser("log", help="every open and removal")
    copying = commands.add_parser("copy", help="copy one game to this Mac")
    copying.add_argument("game", type=int)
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


def take(lab: Lab, folder: Folder, path: Path) -> None:
    allowed = Allowed()
    games = choose(lab, allowed, read_list(path), print)
    if not games:
        raise Stopped("No game to save.")
    from livebarn import LiveBarn, LiveBarnError
    from livebarn.signin import sign_in

    try:
        barn = LiveBarn(sign_in(input("LiveBarn email: ").strip(), getpass.getpass("LiveBarn password: ")))
    except LiveBarnError as error:
        raise Stopped(f"LiveBarn did not let you in: {error.code}. Nothing was taken.") from None
    save(lab, folder, allowed, games, barn, print, input)


def run(options: argparse.Namespace) -> None:
    if options.command == "key":
        if read_key() and not options.new:
            raise Stopped("There is a credential already. --new replaces it; deploy the lab after that.")
        make_key()
        print("The credential is in the keychain.")
        return
    folder = Folder()
    try:
        # The day's deletions come first: they need neither the credential nor the index.
        lab = Lab(read_key() or "")
        status, _ = tidy(lab, folder, print)
        if options.command == "save":
            take(lab, folder, options.list)
        elif options.command == "list":
            show(status, print)
        elif options.command == "log":
            for row in lab.call("log"):
                when = datetime.fromtimestamp(row["at"] / 1000).strftime("%Y-%m-%d %H:%M")
                print(f"{when}  {row['action']}  {row['reason']}  {row['film'] or ''}  {row['file'] or ''}")
        elif options.command == "copy":
            copy(lab, folder, status, options.game, options.reason, print)
        elif options.command == "remove-game":
            film = saved(status, options.game)
            report(lab, folder, [lab.call("remove", film=film["id"], reason=options.reason)], print)
        else:
            answer = lab.call(
                "leave-out",
                team=options.team,
                number=options.number,
                **{"from": str(options.start), "to": str(options.end) if options.end else None},
                reason=options.reason,
            )
            if not answer["known"]:
                print("No saved game has a team of this name. Check the spelling in the league's calendar.")
            report(lab, folder, answer["removed"], print)
            print("Their games stay out from now on.")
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
