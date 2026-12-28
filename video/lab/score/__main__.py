"""python -m score add | compare | try."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from label.store import Store
from label.tasks import Record, Refused

from . import made, ratings
from .compare import PARTS, compare

_FILE = 256 * 1024 * 1024


def _show(result: Record) -> None:
    for task, one in result["scores"].items():
        print(f"{task}: {one['old']} to {one['new']} of {one['of']}, chance {one['chance']}")
        print(
            f"  wrong {one['wrong'][0]} to {one['wrong'][1]}, coverage {one['coverage'][0]} to {one['coverage'][1]}"
        )
        if "color" in one:
            print(f"  color {one['color'][0]} to {one['color'][1]} of {one['colored']}")
        if "whole" in one:
            print(f"  whole 20 s {one['whole'][0]} to {one['whole'][1]} of {one['whole_of']}")
            print(
                f"  switches a minute {one['switches_a_minute'][0]} to {one['switches_a_minute'][1]}"
            )
        for line in one["lines"]:
            print(
                f"  {line['line']}: {line['old']} to {line['new']} on {line['size']}, {line['says']}"
            )
    print(f"Decision: {result['decision']}" + (f", {result['where']}" if result["where"] else ""))
    for reason in result["reasons"]:
        print(f"  {reason}")


def _read(path: Path) -> object:
    if path.stat().st_size > _FILE:
        raise Refused("the file is too large")
    return json.loads(path.read_bytes())


def main() -> None:
    parser = argparse.ArgumentParser(prog="score")
    commands = parser.add_subparsers(dest="command", required=True)
    add = commands.add_parser("add")
    add.add_argument("--part", choices=tuple(PARTS), required=True)
    learned = add.add_mutually_exclusive_group(required=True)
    learned.add_argument("--trained", metavar="SET", action="append")
    learned.add_argument("--untrained", action="store_true")
    add.add_argument("name")
    add.add_argument("answers", type=Path)
    test = commands.add_parser("compare")
    for name in ("set", "old", "new"):
        test.add_argument(name)
    # The cases from the thumbs, and what the old and the new version answer to them.
    test.add_argument("--cases", type=Path, nargs=3, metavar=("CASES", "OLD", "NEW"))
    for one in (add, test):
        one.add_argument("--folder", type=Path, required=True)
    commands.add_parser("try")
    given = parser.parse_args()
    if given.command == "try":
        for gain, wrong, uneven, few, many in made.CASES:
            for each, design in ((1, few), (4, many)):
                share = made.let_through(each, gain, wrong, uneven=uneven)
                print(
                    f"{gain:+.0%}, {wrong:.0%} wrong, {uneven:.0%} from game to game, {each * made.MOMENTS} numbers: {share:.0%} let through, design {design}"
                )
        return
    store = Store(given.folder)
    try:
        if given.command == "compare":
            result = compare(store, given.set, given.old, given.new)
            _show(result)
            if given.cases:
                told = ratings.check(*map(_read, given.cases))
                print(
                    f"Cases: {told['passed'][0]} to {told['passed'][1]} of {told['counted']} confirmed, {len(told['lost'])} lost, {told['open']} open"
                    + (f", {told['aside']} not about our reader" if told["aside"] else "")
                )
                for case in told["lost"]:
                    print(f"  lost: {case}")
                print(f"Goes out: {'yes' if ratings.goes_out(result['scores'], told) else 'no'}")
            return
        said = _read(given.answers)
        if not isinstance(said, dict):
            raise Refused("answers")
        store.add_version(given.name, given.part, said, given.trained or ())
        print(f"{given.name}: {len(said)} answers")
    except (Refused, OSError, ValueError) as error:
        sys.exit(f"Refused: {error}")
    finally:
        store.close()


if __name__ == "__main__":
    main()
