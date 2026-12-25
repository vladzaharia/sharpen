"""python -m label start | sample | freeze | sets | agree | remove-game, each with --folder."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

from . import sample, tasks
from .server import Server
from .store import ROLES, Store
from .tasks import Record, Refused


def _dots_agree(first: Record, second: Record) -> bool:
    """The same number of people, by kind. Where two dots sit is the finder's test, not this one."""
    return sorted(d["who"] for d in first["dots"]) == sorted(d["who"] for d in second["dots"])


def _agree(store: Store) -> None:
    for task, pairs in store.agreement().items():
        if task in (tasks.FOLLOW, tasks.MARKS) or not pairs:
            continue
        same = sum(_dots_agree(a, b) if task == tasks.DOTS else a == b for a, b in pairs) / len(
            pairs
        )
        print(f"{task}: {same:.0%} of {len(pairs)} the same")
        if task == tasks.ANSWERABLE:
            unsure = sum(v["can"] == "unsure" for pair in pairs for v in pair) / (2 * len(pairs))
            stop = same < 0.8 or unsure > 0.4
            print(
                f"  can't tell {unsure:.0%}: {'do not tune on these questions' if stop else 'people can answer'}"
            )
    for task, (count, seconds) in store.seconds().items():
        print(f"{task}: {count} answers, {seconds / count:.0f} s each, {seconds / 3600:.1f} h")


def main() -> None:
    parser = argparse.ArgumentParser(prog="label")
    commands = parser.add_subparsers(dest="command", required=True)
    for name in ("start", "sample", "freeze", "sets", "agree", "remove-game"):
        one = commands.add_parser(name)
        one.add_argument("--folder", type=Path, required=True)
        if name == "start":
            one.add_argument("--port", type=int, default=8741)
        if name == "freeze":
            one.add_argument("--role", choices=ROLES, required=True)
            one.add_argument("--task", choices=tasks.ALL, action="append")
            one.add_argument("games", nargs="+")
        if name == "remove-game":
            one.add_argument("game")
    given = parser.parse_args()
    store = Store(given.folder)
    try:
        if given.command == "start":
            if not store.has_practice():
                print("Drawing the practice film")
                sample.practice(store)
            server = Server(store, given.port)
            print(f"Open {server.link}\nCtrl-C stops it", flush=True)
            try:
                server.serve_forever()
            except KeyboardInterrupt:
                server.server_close()
        elif given.command == "sample":
            print(f"{len(sample.sample(store))} items from four drawn games")
        elif given.command == "freeze":
            made = store.freeze(given.role, given.games, given.task or tasks.ALL)
            print(
                f"{made['id']}: {made['items']} items, {made['unanswered']} left out without an answer"
            )
        elif given.command == "sets":
            for row in store.sets():
                print(
                    f"{row['id']} {row['role']}: {row['items']} items, {row['removed']} removed, compared {row['uses']} times"
                )
        elif given.command == "agree":
            _agree(store)
        else:
            done = store.remove_game(given.game)
            print(
                f"Removed {done['items']} items and {done['files']} files, {done['sets']} sets changed"
            )
    except Refused as error:
        sys.exit(f"Refused: {error}")
    finally:
        store.close()


if __name__ == "__main__":
    main()
