"""A round of each real part of the teaching program on made-up lessons, broken off by the
signal the machine sends, once while teaching and once while choosing.

Every turn has folders of its own, filled only from what the turn before handed out, through
the server's own unpacking: a state that holds a file the program does not take back fails
here. The nets are untrained and a few steps long, so nothing is said of what they learn. Runs
where what teaching needs is installed (teach/requirements.txt).
"""

from __future__ import annotations

import datetime
import hashlib
import importlib.util
import io
import json
import os
import re
import subprocess
import sys
import tarfile
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

VIDEO = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(Path(__file__).resolve().parent))

import tiny_onnx

from teach import server

INSTALLED = all(importlib.util.find_spec(name) for name in ("torch", "safetensors", "onnx"))
# What the store keeps of a turn: lab/src/rounds.ts, `keep`, and runner.ts.
MADE = re.compile(r"[a-z0-9][a-z0-9.-]{0,59}")
KEPT = re.compile(
    r"package\.json|state-\d{1,6}|lesson-\d{1,12}\.tar|[a-z-]{1,40}\.(onnx|safetensors)"
)
TEACH = ["400258", "399881", "399135"]

# `round.py` as it is, with a part that is a few steps long. BREAK names the call of
# `Round.step` after which the process is sent SIGTERM; LOG takes every call.
TRIAL = """
import importlib, json, multiprocessing, os, signal, sys

def main():
    part, order = sys.argv[1:]
    sys.path[:0] = [{teach!r}, {video!r}]
    R, of = importlib.import_module('round'), importlib.import_module(f'parts.{{part}}')
    if part == 'puck':
        of.STEPS, of.EVERY, of.WORTH, of.ALL = 6, 3, 50, 0
        of.RUNS = {{'hide': of.RUNS['hide']}}
        of.TAUGHT, of.STOPS, of.COUNTED = (1,), (9,), ()
        of.BARS = {{name: (-1e9 if name == 'seen' else 1e9) for name in of.BARS}}
    else:
        of.RUNS = {{name: (*run[:3], 4) for name, run in of.RUNS.items()}}
        of.BATCH, of.PIECE, of.WORTH, of.DIFFERENT = 8, 4, 8, 2
        of.BARS = {{**of.BARS, 'answered': -100, 'open': -1}}
    at, seen, step = os.environ.get('BREAK', ''), {{}}, R.Round.step
    def told(r, what, done, whole):
        step(r, what, done, whole)
        with open(os.environ['LOG'], 'a') as log: log.write(json.dumps([what, int(done)]) + '\\n')
        seen[what] = seen.get(what, 0) + 1
        if at == f'{{what}}|{{seen[what]}}':
            os.kill(os.getpid(), signal.SIGTERM)
            r.ended.wait(60)
    R.Round.step = told
    code = R.main(order)
    sys.stdout.flush()
    for child in multiprocessing.active_children(): child.kill()
    os._exit(code)

if __name__ == '__main__': main()
"""


def digest(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


class Names(unittest.TestCase):
    def test_a_state_with_a_name_that_is_not_taken_back_is_refused(self) -> None:
        with tempfile.TemporaryDirectory() as folder:
            state = Path(folder) / "state-1"
            with tarfile.open(state, "w") as archive:
                member = tarfile.TarInfo("chance/stop-hide.txt")
                member.size = 4
                archive.addfile(member, io.BytesIO(b"step"))
            with self.assertRaises(server.Wrong):
                server.unpack(state, Path(folder) / "work")


@unittest.skipUnless(INSTALLED, "Needs what teaching needs installed (teach/requirements.txt)")
class Rounds(unittest.TestCase):
    def setUp(self) -> None:
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name).resolve()
        for name in ("open", "games", "lessons"):
            (self.root / name).mkdir()
        (self.root / "trial.py").write_text(
            TRIAL.format(teach=str(VIDEO / "teach"), video=str(VIDEO))
        )
        self.turns = 0
        self.state: Path | None = None

    def turn(self, part: str, games: list[dict], stop: str = "") -> tuple[dict, list[list]]:
        """One order on folders of its own: what it said and every step it told."""
        self.turns += 1
        at = self.root / f"turn-{self.turns}"
        for name in ("lessons", "work"):
            (at / name).mkdir(parents=True)
        for lesson in (self.root / "lessons").iterdir():
            server.unpack(lesson, at / "lessons" / part / lesson.name[7:-4])
        state = 0
        if self.state:
            server.unpack(self.state, at / "work")
            state = int(self.state.name[6:])
        net, onnx = self.root / "today.safetensors", self.root / "today.onnx"
        until = datetime.datetime.now(datetime.UTC) + datetime.timedelta(hours=2)
        order = {
            "v": 1, "round": f"{part}-1", "part": part, "do": "round", "night": "2026-11-01",
            "until": until.isoformat(), "chip": False, "code": str(VIDEO),
            "base": {"file": str(net), "sha256": digest(net), "onnx": str(onnx),
                     "onnx_sha256": digest(onnx), "taught": []},
            "open": str(self.root / "open"), "games": games, "history": [], "stock": [],
            "lessons": str(at / "lessons"), "work": str(at / "work"), "out": str(at / "out"),
            "state": state,
        }  # fmt: skip
        (at / "order.json").write_text(json.dumps(order))
        env = {**os.environ, "BREAK": stop, "LOG": str(at / "steps.jsonl")}
        done = subprocess.run(
            [sys.executable, "-B", str(self.root / "trial.py"), part, str(at / "order.json")],
            env=env, capture_output=True, text=True, timeout=900, check=False,
        )  # fmt: skip
        self.assertEqual(done.returncode, 75 if stop else 0, done.stdout + done.stderr)
        said = json.loads((at / "out" / "result.json").read_text())
        made = sorted((at / "out" / "made").iterdir())
        for file in made:
            self.assertTrue(MADE.fullmatch(file.name) and KEPT.fullmatch(file.name), file.name)
            if file.name.startswith("lesson-"):
                file.replace(self.root / "lessons" / file.name)
        states = [f for f in made if f.name.startswith("state-")]
        if said["state"] != "failed":
            self.state = max(states, key=lambda f: int(f.name[6:]))
            # What the next turn is given must be taken back whole.
            server.unpack(self.state, at / "taken")
        log = at / "steps.jsonl"
        steps = log.read_text().splitlines() if log.exists() else []
        return said, [json.loads(line) for line in steps]

    def game(self, number: str, side: str) -> dict:
        return {"game": number, "played": "2026-11-01", "side": side, "from": "league",
                "answers": "own", "folder": str(self.root / "games" / number),
                "dressed": {"home": [12, 34], "away": [56, 78]}}  # fmt: skip

    def test_the_puck_goes_on_after_being_broken_off(self) -> None:
        self.puck_files()
        games = [self.game(g, "teach") for g in TEACH] + [self.game("398917", "choose")]
        for game in games:
            self.puck_game(Path(game["folder"]))
        teaching = "Teaching, run hide."

        said, steps = self.turn("puck", games, f"{teaching}|2")
        self.assertEqual(said["state"], "goes on", said)
        self.assertEqual([done for what, done in steps if what == teaching], [1, 2])

        said, steps = self.turn("puck", games, "Counting.|2")
        self.assertEqual(said["state"], "goes on", said)
        self.assertEqual([done for what, done in steps if what == teaching], [3, 4, 5, 6])
        first = [done for what, done in steps if what == "Counting."]

        said, steps = self.turn("puck", games)
        self.assertEqual(said["state"], "waits", said)
        self.assertNotIn(teaching, [what for what, _ in steps])
        rest = [done for what, done in steps if what == "Counting."]
        self.assertGreater(rest[0], first[0], "what was counted is not counted again")

    def test_the_numbers_go_on_after_being_broken_off(self) -> None:
        self.number_files()
        games = [self.game(g, "teach") for g in TEACH] + [self.game("398911", "choose")]
        for game in games:
            self.number_game(Path(game["folder"]))
        one, two = "Teaching, run one.", "Teaching, run two."

        said, steps = self.turn("numbers", games, f"{one}|2")
        self.assertEqual(said["state"], "goes on", said)
        self.assertEqual([done for what, done in steps if what == one], [1, 2])

        said, steps = self.turn("numbers", games, "The open exam.|1")
        self.assertEqual(said["state"], "goes on", said)
        self.assertEqual([done for what, done in steps if what == one], [3, 4])
        self.assertEqual([done for what, done in steps if what == two], [1, 2, 3, 4])

        said, steps = self.turn("numbers", games)
        self.assertEqual(said["state"], "wants reading", said)
        told = [what for what, _ in steps]
        self.assertNotIn(one, told)
        self.assertNotIn(two, told)
        # The second run's and today's reader's: what the first run was asked is kept.
        self.assertEqual(told.count("The open exam."), 2)

    # ---- what is made up ------------------------------------------------------

    def puck_files(self) -> None:
        import numpy as np
        import torch
        from safetensors.torch import save_file

        sys.path.insert(0, str(VIDEO / "teach"))
        from parts import puck

        torch.manual_seed(0)
        save_file(puck.plain(puck.Judge()), str(self.root / "today.safetensors"))
        cells = [tiny_onnx.info(name, tiny_onnx.FLOAT, ["n", 12]) for name in "xys"]
        judge = tiny_onnx.graph(
            "judge",
            [tiny_onnx.node("Identity", ["s"], ["chance"])],
            [*cells, tiny_onnx.info("z", tiny_onnx.FLOAT, ["n", 12, 13])],
            [tiny_onnx.info("chance", tiny_onnx.FLOAT, ["n", 12])],
        )
        (self.root / "today.onnx").write_bytes(tiny_onnx.model(judge, ir=9, version=17))
        xs, t = self.slide(), np.arange(600)
        sure = np.full(600, 4.0)
        for name in ("drawn-1.npz", "drawn-9.npz"):
            np.savez(
                self.root / "open" / name,
                looked=np.ones(600, bool),
                places=np.stack([t, xs, np.zeros(600), sure, sure], 1),
                men=np.stack([t, xs, np.full(600, 2.0)], 1),
                truth=np.stack([xs, np.zeros(600)], 1),
                vis=np.ones(600, bool),
            )

    @staticmethod
    def slide():
        """A puck that crosses the ice at 10 ft/s and turns back."""
        import numpy as np

        return -40.0 + np.abs((np.arange(600) + 80) % 160 - 80)

    def puck_game(self, folder: Path) -> None:
        import numpy as np

        folder.mkdir()
        xs, t = self.slide(), np.arange(600)
        places = np.stack([t, xs, np.zeros(600), np.full(600, 0.99)], 1)
        men = np.stack([t, np.full(600, 7), xs, np.full(600, 2), np.full(600, 10), t * 0], 1)
        np.savez(
            folder / "puck.npz", own=places, two=places, men=men,
            looked=np.ones((2, 600), bool), size=np.array([200.0, 85.0]),
        )  # fmt: skip
        (folder / "periods.json").write_text(
            json.dumps({"periods": [[0, 599]], "stops": [], "warmup": False})
        )

    def number_files(self) -> None:
        import numpy as np
        import torch
        from safetensors.torch import save_file

        sys.path.insert(0, str(VIDEO / "teach"))
        from parts import numbers, reader

        torch.manual_seed(0)
        save_file(reader.Reader().state_dict(), str(self.root / "today.safetensors"))
        (self.root / "today.onnx").write_bytes(b"\x08today")
        codes = [12, 34, 107, -1]
        for name in ("drawn", "soccer", "nhl", "exam"):
            numbers.Pictures.save(
                self.root / "open", name,
                [self.picture(k) for k in range(40)], np.resize(codes, 40),
            )  # fmt: skip

    @staticmethod
    def picture(seed: int) -> bytes:
        import cv2
        import numpy as np

        pixels = np.random.default_rng(seed).integers(0, 255, (112, 128, 3), np.uint8)
        return cv2.imencode(".jpg", pixels)[1].tobytes()

    def number_game(self, folder: Path) -> None:
        """Four skaters, each read surely eight times over four seconds."""
        (folder / "record").mkdir(parents=True)
        rows = []
        with tarfile.open(folder / "numbers-1.tar", "w") as cuts:
            for track, number in enumerate((12, 34, 56, 78)):
                for k in range(8):
                    path = f"{track}-{k}.jpg"
                    rows.append(
                        {"path": path, "tracklet": track, "second": k / 2, "why": None,
                         "number": number, "sure": 0.99, "box": [200, 100], "size": [56, 48]}
                    )  # fmt: skip
                    data = self.picture(100 * track + k)
                    member = tarfile.TarInfo(path)
                    member.size = len(data)
                    cuts.addfile(member, io.BytesIO(data))
        (folder / "crops.jsonl").write_text("".join(json.dumps(row) + "\n" for row in rows))
        (folder / "head.json").write_text('{"parts": {}}')
        (folder / "numbers.json").write_text("[]")
        (folder / "solver.json").write_text('{"looks": [], "reads": {}}')


def kept_again() -> list[str]:
    """What the store keeps of a second reading: `keep` of lab/src/rounds.ts."""
    source = (VIDEO.parent / "lab/src/rounds.ts").read_text()
    keeps = re.search(r"if \(!(\w+)\.includes\(made\.name\)\) return \"skip\";", source)
    assert keeps
    names = re.search(rf"^const {keeps[1]} = \[([^\]]*)\];", source, re.MULTILINE)
    assert names
    return re.findall(r'"([^"]+)"', names[1])


@unittest.skipUnless(INSTALLED, "Needs what teaching needs installed (teach/requirements.txt)")
class SecondReading(unittest.TestCase):
    def test_the_judge_finds_all_it_opens_among_what_the_store_keeps(self) -> None:
        sys.path.insert(0, str(VIDEO / "teach"))
        import judge
        import record_made_up
        from parts import numbers

        from vision.record.form import pack, record_file

        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        root = Path(temporary.name).resolve()
        whole, again = root / "whole", root / "again"
        head, parts = record_made_up.made_up()
        for name, files in parts.items():
            made = head["parts"][name]
            for n, rows in files.items():
                file = whole / "record" / record_file(name, made["make"], n, made["files"])
                file.parent.mkdir(parents=True, exist_ok=True)
                file.write_bytes(pack(rows))
        (whole / "head.json").write_text(json.dumps(head))
        (whole / "numbers.json").write_text(json.dumps(record_made_up.NUMBERS))
        judge.use(str(VIDEO))
        given = judge.load(whole)[0]
        (whole / "solver.json").write_text(
            json.dumps({"looks": given["looks"], "reads": given["reads"]})
        )
        with tarfile.open(whole / "record.tar", "w") as archive:
            archive.add(whole / "record", "record")

        again.mkdir()
        for name in kept_again():
            if name == "record.tar":
                server.unpack(whole / name, again, record=True)
            else:
                (again / name).write_bytes((whole / name).read_bytes())
        turn = SimpleNamespace(
            work=root / "work", code=VIDEO, check=lambda: None,
            folder=lambda game, which="folder": game[which],
        )  # fmt: skip
        turn.work.mkdir()
        game = {"game": "398911", "folder": whole, "again": again,
                "dressed": {"home": [9, 17], "away": [10, 30]}}  # fmt: skip
        today, new = numbers.readings(turn, [game])
        self.assertIsNotNone(new["sure_players"])
        self.assertEqual(new, today)


@unittest.skipUnless(INSTALLED, "Needs what teaching needs installed (teach/requirements.txt)")
class Noise(unittest.TestCase):
    """A judge that is off today's by just what noise explains: the exam lets it through,
    choosing does not."""

    def setUp(self) -> None:
        sys.path.insert(0, str(VIDEO / "teach"))
        from parts import puck

        self.puck = puck
        held = tempfile.TemporaryDirectory()
        self.addCleanup(held.cleanup)
        self.work = Path(held.name)
        (self.work / "chance").mkdir()
        self.round = SimpleNamespace(work=self.work, onnx=None, sets=None, check=lambda: None)
        self.old = {"seen_in_play": 20.0, "record": 40.0, **dict.fromkeys(puck.WRONG, 1.0)}
        wrong = {name: 1.0 + puck.NOISE[bar] for name, bar in puck.WRONG.items()}
        self.near = {"seen_in_play": 30.0, "record": 50.0, **wrong}

    def exam(self, right: int, wrong: int) -> dict:
        got = {"today": dict(self.old), "candidate": dict(self.near)}
        drawn = iter(([[479, 1000, 158, 60000]], [[right, 1000, wrong, 60000]]))
        with (
            mock.patch.object(self.puck, "figures", return_value=got),
            mock.patch.object(self.puck, "told", side_effect=lambda *_: next(drawn)),
        ):
            return self.puck.exam(self.round, [])[2]

    def test_the_exam_leaves_room_for_noise(self) -> None:
        self.assertEqual([name for name, met in self.exam(470, 214).items() if not met], [])
        self.assertEqual(
            [name for name, met in self.exam(469, 215).items() if not met],
            ["drawn games, right", "drawn games, wrong"],
        )
        self.near |= {name: self.near[name] + 0.01 for name in self.puck.WRONG}
        self.assertEqual(sum(not met for met in self.exam(470, 214).values()), 4)

    def test_choosing_leaves_none(self) -> None:
        import torch

        def figures(_round, _games, judges: dict) -> dict:
            return {name: dict(self.old if name == "today" else self.near) for name in judges}

        def net(_file) -> SimpleNamespace:
            return SimpleNamespace(o=[SimpleNamespace(bias=torch.zeros(1))])

        with (
            mock.patch.object(self.puck, "figures", figures),
            mock.patch.object(self.puck, "net", net),
            mock.patch.object(self.puck, "export"),
            mock.patch.object(self.puck, "stop_at", return_value=Path("kept")),
        ):
            said = self.puck.choose(self.round, [])
        self.assertEqual((said["fits"], said["after"]["held"]), (False, 0), said)


if __name__ == "__main__":
    unittest.main()
