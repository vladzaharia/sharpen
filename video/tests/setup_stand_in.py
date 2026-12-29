"""Stands in for every command of the set-up script that would need root or the network.

It is run by a link of the command's name. Each call is written down. What it would have changed
is kept in one JSON file beside the calls.
"""

from __future__ import annotations

import json
import os
import shutil
import signal
import subprocess
import sys
from pathlib import Path


def main(name: str, words: list[str]) -> int:
    top = Path(os.environ["STAND_IN"])
    call = " ".join([name, *words])
    with (top / "calls").open("a") as calls:
        calls.write(call + "\n")
    state = json.loads((top / "state.json").read_text())
    fail = state.get("fail")
    if fail and fail in call:
        state["fail"] = None
        (top / "state.json").write_text(json.dumps(state))
        return 1
    if state.get("stuck") and state["stuck"] in call:  # Fails every time.
        return 1
    if state.get("cut") and state["cut"] in call:  # The run is killed here.
        state["cut"] = None
        (top / "state.json").write_text(json.dumps(state))
        os.kill(os.getppid(), signal.SIGKILL)
        return 1
    if name == "sudo":  # -n -u who -- command
        return subprocess.run(words[4:], check=False).returncode
    status = answer(name, words, state, top)
    (top / "state.json").write_text(json.dumps(state))
    return status


def answer(name: str, words: list[str], state: dict, top: Path) -> int:
    root = os.environ["HONE_ROOT"]
    match [name, *words]:
        case ["pmset", "-g", "custom"]:
            power = state["power"]
            print(f"AC Power:\n sleep {power['sleep']}\n autorestart {power['autorestart']}")
        case ["pmset", "-c", key, value]:
            if key != state["deaf"]:  # Says yes and keeps what it had.
                state["power"][key] = value
        case ["defaults", *_]:
            print(state["time_machine"])
        case ["diskutil", *_]:
            print(state["snapshots"])
        case ["tmutil", "isexcluded", _]:
            print("[Excluded] x" if state["excluded"] else "[Included] x")
        case ["tmutil", "addexclusion" | "removeexclusion" as what, _]:
            state["excluded"] = what == "addexclusion"
        case ["dscl", ".", "-list", folder, key]:
            for path, held in state["accounts"].items():
                if path.startswith(folder + "/") and key in held:
                    print(path.rsplit("/", 1)[1], held[key])
        case ["dscl", ".", "-read", path, key]:
            if path not in state["accounts"]:
                return 56
            print(f"{key}: {state['accounts'][path].get(key, '')}")
        case ["dscl", ".", "-create", path, key, value]:
            state["accounts"].setdefault(path, {})[key] = value
        case ["dscl", ".", "-delete", path]:
            state["accounts"].pop(path, None)
        case ["stat", "-f", form, path]:
            if path.endswith("/dev/console"):
                print("root")
            else:
                owner = state["owners"].get(path.removeprefix(root), "root 755")
                print(owner if form == "%Su %Lp" else owner.split()[0])
        case ["chown", who, path] if path.endswith("/kept/stop-here"):
            state["owners"][path.removeprefix(root)] = f"{who} 755"
        case ["crontab", "-u", user, "-l"]:
            return 0 if user in state["tables"] else 1
        case ["crontab", "-u", user, "-r"]:
            state["tables"].remove(user)
        case ["pgrep", "-u", user]:
            if state["left"] and user == "hone-courier":  # One that comes back.
                print(4242)
                return 0
            return 0 if user in state["running"] else 1
        case ["lsof", *_]:
            print(f"p4242\nftxt\nn{state['left']}")
        case ["pkill", "-9", "-u", user]:
            if user in state["running"]:
                state["running"].remove(user)
        case ["launchctl", "bootstrap", _, plist]:
            label = Path(plist).name.removesuffix(".plist")
            if label in state["loaded"]:  # Not before the one before it has ended.
                return 5
            state["loaded"].append(label)
            if label.endswith(".trial"):
                said = state["walls"] or "walls_failed read"
                if said is True:
                    said = "walls_held"
                if not state["chip"]:
                    said = f"chip_not_used\n{said}"
                Path(root, "var/log/hone-courier/trial.log").write_text(said + "\n")
        case ["launchctl", "print", label]:
            label = label.split("/")[1]
            if label not in state["loaded"]:
                return 113
            if label in state["ending"]:
                state["ending"][label] -= 1
                if not state["ending"][label]:
                    del state["ending"][label]
                    state["loaded"].remove(label)
                return 0
            print(f"\tlast exit code = {0 if state['walls'] is True else 1}")
        case ["launchctl", "bootout", label]:
            label = label.split("/")[1]
            if label not in state["loaded"]:
                return 3
            if state["lingers"]:  # Told to end, and not yet gone.
                state["ending"][label] = state["lingers"]
            else:
                state["loaded"].remove(label)
        case ["git", *_]:
            return git(words, state, top)
        case ["curl", *_]:
            shutil.copy(top / "parts" / words[-1].rsplit("/", 1)[1], words[words.index("-o") + 1])
        case ["otool", "-L", file]:
            print(f"{file}:\n\t/usr/lib/libSystem.B.dylib (version 1.0.0)")
            if state["outside"] and file.endswith("/ffmpeg"):
                print("\t/opt/homebrew/lib/libx264.dylib (version 1.0.0)")
        case ["otool", "-D", file]:
            print(f"{file}:")
    return 0


def git(words: list[str], state: dict, top: Path) -> int:
    if "merge-base" in words:
        older, newer = words[-2:]
        main_line = state["on_main"]  # The oldest first.
        if older not in main_line:
            return 1
        return 0 if newer == "FETCH_HEAD" or main_line.index(older) <= main_line.index(newer) else 1
    if "archive" in words:
        made = words[words.index("-o") + 1]
        subprocess.run(["/usr/bin/tar", "-cf", made, "-C", top / "tree", "."], check=True)
    return 0


if __name__ == "__main__":
    sys.exit(main(Path(sys.argv[0]).name, sys.argv[1:]))
