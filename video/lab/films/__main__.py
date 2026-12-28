from __future__ import annotations

import argparse
import contextlib
import functools
import json
import os
import re
import signal
import subprocess
import sys
from datetime import date, datetime, timedelta
from pathlib import Path

from .folder import Folder, today
from .games import PURPOSES, Allowed
from .index import STOPS, Lab, LabError, NoKey, Unreachable, digest, one_key, set_key
from .saving import LIMITS, NotLetIn, Stopped, choose, day, finish, last_day, save

OPEN_REASONS = ("check", "label", "train", "test", "scout")
REMOVE_REASONS = ("person_asked", "team_asked", "rink_asked", "wrong_game")
DAILY = "here.sharpen.hone-films-expire"
# The only two lines of .env that are read.
LOGIN = re.compile(r"\s*(?:export\s+)?(LIVEBARN_EMAIL|LIVEBARN_PASSWORD)\s*=\s*(.*?)\s*")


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
    status = lab.again(lambda: lab.call("status"))
    for film in status["films"]:
        if film["state"] != "saving":
            continue
        if folder.waiting(film):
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
    return subprocess.run(["/bin/launchctl", "print", job], check=False, capture_output=True).returncode == 0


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
    """The owner asks for a saved game again, for another purpose."""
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


def minutes(text: str) -> int:
    if not re.fullmatch(r"[1-9][0-9]*", text):
        raise argparse.ArgumentTypeError("a whole number of minutes, 1 or more")
    return int(text)


def arguments() -> argparse.Namespace:
    parser = argparse.ArgumentParser(prog="python3 -m lab.films")
    parser.add_argument("--env", required=True, metavar="file", help="the .env with the LiveBarn login")
    parser.add_argument("--cf", required=True, metavar="program", help="the cf that gives the store its key")
    commands = parser.add_subparsers(dest="command", required=True)
    saving = commands.add_parser("save", help="save the games and sessions that were asked for")
    saving.add_argument("games", type=int, nargs="+", metavar="game")
    saving.add_argument("--for", dest="purpose", choices=PURPOSES, required=True)
    saving.add_argument("--text-live", required=True, metavar="day", help="when the Hone+ text went live")
    saving.add_argument(
        "--spend",
        type=minutes,
        required=True,
        metavar="minutes",
        help="nothing is spent if the games cost more; the charge may be a minute more for each half hour",
    )
    saving.add_argument(
        "--pay-again", action="store_true", help="pay once more for half hours that were charged and lost"
    )
    changing = commands.add_parser("change", help="change what a saved game is for")
    changing.add_argument("game", type=int)
    changing.add_argument("--for", dest="purpose", choices=PURPOSES, required=True)
    commands.add_parser("list", help="what is saved and what stays out")
    commands.add_parser("log", help="every open and removal")
    asking = commands.add_parser("cases", help="run one comparison with the cases from the thumbs")
    asking.add_argument("folder", type=Path, help="the run's folder: it has cases.json until the program ends")
    asking.add_argument("program", nargs=argparse.REMAINDER, help="the comparison")
    asking = commands.add_parser("sheets", help="run one program with the numbers both teams dressed")
    asking.add_argument("folder", type=Path, help="the run's folder: it has rosters.json until the program ends")
    asking.add_argument("program", nargs=argparse.REMAINDER, help="the program")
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


def login(path: str) -> tuple[str, str]:
    """The LiveBarn login from .env. No other line is kept, and nothing goes to the environment."""
    found = {}
    try:
        with open(path, encoding="utf-8") as lines:
            for line in lines:
                if match := LOGIN.fullmatch(line):
                    value = match[2]
                    if len(value) > 1 and value[0] == value[-1] and value[0] in "\"'":
                        value = value[1:-1]
                    found[match[1]] = value
    except (OSError, ValueError):
        # What the error would say may hold bytes of the file.
        raise Stopped("The .env with the LiveBarn login could not be read. Nothing was taken.") from None
    email, password = found.get("LIVEBARN_EMAIL"), found.get("LIVEBARN_PASSWORD")
    if not email or not password:
        raise Stopped("There is no LiveBarn login in .env. Nothing was taken.")
    return email, password


def enter(path: str):
    """LiveBarn, signed in with the login from .env."""
    from livebarn import LiveBarn, LiveBarnError
    from livebarn.signin import sign_in

    email, password = login(path)
    try:
        return LiveBarn(sign_in(email, password), limits=LIMITS)
    # Whatever breaks here has had the password, so nothing of it is shown.
    except Exception as error:  # noqa: BLE001
        why = error.code if isinstance(error, LiveBarnError) else "failed"
        raise NotLetIn(f"LiveBarn did not let you in: {why}. Do not sign in again before tomorrow.") from None
    finally:
        del email, password


def take(lab: Lab, folder: Folder, status: dict, options: argparse.Namespace, unsaved: dict) -> None:
    need_daily_job()
    finish(lab, folder, status, print)
    allowed = Allowed()
    games = choose(lab, folder, allowed, options.games, options.purpose, print, unsaved)
    if not games:
        return
    # Without a person at the keyboard nothing is paid for a second time, unless the request says so.
    asked = sys.stdin.isatty() and not options.pay_again
    again = input if asked else lambda _question: "yes" if options.pay_again else ""
    save(lab, folder, allowed, games, functools.partial(enter, options.env), print, again, options.spend, unsaved)


def compare(path: Path, rows: list | dict, what: str, program: list[str]) -> None:
    """The file is there for one program: what a removal takes from the store is in no file that stays."""
    try:
        path.write_text(json.dumps(rows), encoding="utf-8")
        print(f"{len(rows)} {what}.", flush=True)
        if subprocess.run(program, check=False).returncode:
            raise Stopped(f"The program failed. Its {what} are deleted.")
    finally:
        path.unlink(missing_ok=True)


def run(options: argparse.Namespace, unsaved: dict) -> None:
    # The folder's lock is taken first: two runs would change each other's key.
    folder = Folder()
    try:
        end(folder, print)
        folder.check_backups()
        if options.command == "save":
            need_text_live(options.text_live, date.today())
        with one_key(functools.partial(set_key, options.cf), Lab, print) as lab:
            status, _ = tidy(lab, folder, print)
            if options.command == "save":
                with awake():
                    take(lab, folder, status, options, unsaved)
            elif options.command == "list":
                show(status, print)
            elif options.command == "log":
                for row in lab.call("log"):
                    when = datetime.fromtimestamp(row["at"] / 1000).strftime("%Y-%m-%d %H:%M")
                    print(f"{when}  {row['action']}  {row['reason']}  {row['film'] or ''}  {row['file'] or ''}")
            elif options.command == "cases":
                handed = "cases.json", lab.call("cases"), "cases"
            elif options.command == "sheets":
                teams = {number(row): {side: row[side] for side in ("home", "away")} for row in lab.call("sheets")}
                handed = "rosters.json", teams, "sheets"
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
    # After the key is replaced and the folder is free: a comparison is long.
    if options.command in ("cases", "sheets"):
        name, rows, what = handed
        compare(options.folder / name, rows, what, options.program)


def main() -> int:
    os.umask(0o077)
    # A kill or a closed terminal ends a run as Ctrl-C does, so the key is replaced.
    for stop in STOPS:
        signal.signal(stop, signal.default_int_handler)
    options = arguments()
    # Every game that was asked for is in here until it is saved, whatever ends the run.
    unsaved = {game: f"{game} was not reached." for game in options.games} if options.command == "save" else {}
    try:
        run(options, unsaved)
    except Unreachable:
        print("The index does not answer. Nothing more was done.", file=sys.stderr)
    except LabError as error:
        print(f"The index refused: {error.code}.", file=sys.stderr)
    except (Stopped, NoKey, ValueError, OSError) as error:
        print(error, file=sys.stderr)
    except EOFError:
        print("Nobody is there to type yes. Nothing was changed.", file=sys.stderr)
    except KeyboardInterrupt:
        print("Stopped.", file=sys.stderr)
    else:
        return 1 if unsaved else 0
    finally:
        for why in unsaved.values():
            print(f"Not saved: {why}", file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())
