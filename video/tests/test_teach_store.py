"""The learning store against the teaching program, on 127.0.0.1.

The shapes and checks are copied from lab/src/orders.ts, rounds.ts and runner.ts: a change there
is made here too. Every call goes through the courier's own relay, and `teach/round.py` runs as it
is. Only the part it teaches is a stand-in, so that nothing is taught.
"""

from __future__ import annotations

import datetime
import hashlib
import io
import json
import pickle
import re
import tarfile
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest import mock

from places import relay
from teach import rules, server

# orders.ts and runner.ts
SAID = {"nothing", "goes on", "wants reading", "wants exam", "waits", "passed", "failed",
        "refused", "broken"}  # fmt: skip
ORDER = {"v", "round", "part", "do", "night", "until", "chip", "base", "games", "exam", "history",
         "stock", "lessons", "open", "state", "beside"}  # fmt: skip
MADE = re.compile(r"[a-z0-9][a-z0-9.-]{0,59}")
MAX_MADE, MAX_FILES = 256 * 1024**2, 200
STEP = re.compile(r"[A-Za-z][A-Za-z0-9 ,.]{0,59}")
SHA = re.compile(r"[0-9a-f]{64}")
# rounds.ts, `keep`: what a turn of teaching may make.
KEPT = re.compile(
    r"package\.json|state-\d{1,6}|lesson-\d{1,12}\.tar|[a-z-]{1,40}\.(onnx|safetensors)"
)
NUMBERS = "numbers-reader"

TEACH, CHOOSE, EXAM = ["400258", "399881", "399135"], ["398911"], ["397507", "399331"]

# What stands in for `parts/numbers.py`. A round of 2026-11-02 teaches until it is stopped.
PART = f"""
import os, runpy, sys, time, types
os.dup2(os.open(os.devnull, os.O_WRONLY), 1)
part = types.ModuleType('parts.numbers')
part.FORM, part.AGAIN, part.RUNS = 1, True, {{'one': ()}}
part.WEIGHTS, part.ONNX = '{NUMBERS}.safetensors', '{NUMBERS}.onnx'
part.NEED = ('head.json', 'numbers.json', 'crops.jsonl', 'solver.json', 'record')
def lesson(r, g, to): (to / 'cuts.json').write_text('{{}}'); return {{'worth': True}}
def teach(r, run, folders):
    while r.night == '2026-11-02': r.check(); time.sleep(.1)
def choose(r, games):
    (r.work / 'candidate' / part.WEIGHTS).write_bytes((2).to_bytes(8, 'little') + b'{{}}')
    (r.work / 'candidate' / part.ONNX).write_bytes(b'\\x08candidate')
    return {{'fits': True, 'why': '', 'before': {{'sure': 1}}, 'after': {{'sure': 2}}, 'settings': {{}}}}
part.lesson, part.teach, part.choose = lesson, teach, choose
part.enough, part.ready = lambda lessons: '', lambda r: None
part.choose_again = lambda r, games: {{'fits': True}}
part.exam = lambda r, games: ({{'sure': 1}}, {{'sure': 3}}, {{'sure': True}})
sys.modules['parts'], sys.modules['parts.numbers'] = types.ModuleType('parts'), part
sys.path.insert(0, {str(server.ROUND.parent)!r})
runpy.run_path({str(server.ROUND)!r}, run_name='__main__')
"""


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def tar(files: dict[str, bytes]) -> bytes:
    out = io.BytesIO()
    with tarfile.open(fileobj=out, mode="w") as archive:
        for name, data in files.items():
            member = tarfile.TarInfo(name)
            member.size = len(data)
            archive.addfile(member, io.BytesIO(data))
    return out.getvalue()


class Gifts(list):
    def give(self, name: str, data: bytes) -> dict[str, object]:
        """`Given` of orders.ts."""
        self.append(data)
        return {"file": len(self) - 1, "name": name, "bytes": len(data), "sha256": digest(data)}


class StoreTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.dir = Path(temporary.name).resolve()
        stand_in = self.dir / "round.py"
        stand_in.write_text(PART)
        patch = mock.patch.object(server, "ROUND", stand_in)
        patch.start()
        self.addCleanup(patch.stop)
        self.net = (2).to_bytes(8, "little") + b"{}"
        self.onnx = b"\x08today"

    def order(self, gifts: Gifts, **more) -> dict[str, object]:
        """`TeachOrder` as `order()` of rounds.ts builds it."""
        until = datetime.datetime.now(datetime.UTC) + datetime.timedelta(
            seconds=more.pop("ahead", 3600)
        )
        return {
            "v": 1,
            "round": "numbers-1",
            "part": "numbers",
            "do": "round",
            "night": "2026-11-01",
            "until": until.isoformat(timespec="milliseconds").replace("+00:00", "Z"),
            "chip": True,
            "base": {
                "net": gifts.give("numbers.safetensors", self.net),
                "onnx": gifts.give("numbers.onnx", self.onnx),
                "taught": [],
            },
            "open": gifts.give("open.tar", tar({"drawn/cuts.json": b"{}"})),
            "games": [],
            "history": [],
            "stock": [{"game": game, "played": "2026-11-01"} for game in EXAM],
            "lessons": [],
            **more,
        }

    def game(self, gifts: Gifts, number: str, side: str, *, whole=True, again="") -> dict:
        """`Game` of orders.ts, with the names the film store keeps."""
        files = {
            "head.json": b"{}",
            "numbers.json": b"[]",
            "record.tar": tar({"record/1.json": b"{}"}),
            "crops.jsonl": b"{}\n",
            "numbers-1.tar": tar({"cut.jpg": b"cut"}),
            "solver.json": b"{}",
        }
        second = {n: files[n] for n in ("head.json", "numbers.json", "record.tar", "solver.json")}
        return {
            "game": number,
            "played": "2026-11-01",
            "side": side,
            "from": "league",
            "answers": "own",
            "files": [gifts.give(name, data) for name, data in files.items()] if whole else [],
            **(
                {"again": [gifts.give(n, d) for n, d in second.items()], "again_with": again}
                if again
                else {}
            ),
            "dressed": {"home": [1], "away": [2]},
        }

    def turn(self, gifts: Gifts, order: dict) -> tuple[dict, dict[str, bytes], list[dict]]:
        """One turn as runner.ts takes it: the files in pieces, the order, then the status."""
        root = Path(tempfile.mkdtemp(dir=self.dir))
        program = server.Server(("127.0.0.1", 0), "token", root)
        threading.Thread(target=program.serve_forever, args=(0.05,), daemon=True).start()
        self.addCleanup(program.server_close)
        self.addCleanup(program.shutdown)
        self.addCleanup(program.end)

        def ask(method: str, path: str, data: bytes = b"", headers=None) -> tuple[int, bytes]:
            call = relay.call_of(
                {
                    "id": "0" * 16,
                    "method": method,
                    "path": path,
                    "type": "application/json" if method == "POST" else "",
                    "length": len(data),
                    "headers": headers or {},
                }
            )
            self.assertIsNotNone(call, f"the courier does not ask {method} {path}")
            body, answer = self.dir / "body", self.dir / "answer"
            body.write_bytes(data)
            answer.unlink(missing_ok=True)
            said = relay.forward(
                program.server_address, "token", call, body if data else None, answer, lambda: False
            )
            return said.status, answer.read_bytes() if answer.exists() else b""

        def status() -> dict:
            code, body = ask("GET", "/status")
            self.assertEqual(code, 200)
            return json.loads(body)

        self.assertEqual(status(), {"state": "empty"})
        for number, data in enumerate(gifts):
            cut = len(data) // 2
            for at, piece in ((0, data[:cut]), (cut, data[cut:])):
                if not piece:
                    continue
                headers = {"X-Hone-Object": digest(data), "X-Hone-At": str(at)}
                if at + len(piece) == len(data):
                    headers["X-Hone-Last"] = "1"
                self.assertEqual(ask("PUT", f"/give/{number}", piece, headers)[0], 204)
        self.assertEqual(server.KEYS, ORDER)
        self.assertLessEqual(set(order), ORDER)
        self.assertEqual(ask("POST", "/run", json.dumps(order).encode())[0], 202)
        running, spent = [], time.monotonic() + 60
        while (said := status())["state"] == "running":
            self.assertRegex(said["step"], STEP)
            self.assertTrue(type(said["done"]) is int and type(said["of"]) is int)
            running.append(said)
            self.assertLess(time.monotonic(), spent)
            time.sleep(0.05)
        self.assertEqual(said["state"], "complete", said)
        self.shaped(said)
        made = {}
        for file in said["files"]:
            code, data = ask("GET", f"/made/{file['name']}")
            self.assertEqual((code, len(data), digest(data)), (200, file["bytes"], file["sha256"]))
            made[file["name"]] = data
        return said["said"], made, running

    def shaped(self, status: dict) -> None:
        """What `madeOf` and `saidOf` let through."""
        said, files = status["said"], status["files"]
        self.assertIn(said["state"], SAID)
        self.assertLessEqual(len(files), MAX_FILES)
        self.assertEqual(len({file["name"] for file in files}), len(files))
        for file in files:
            self.assertEqual(set(file), {"name", "bytes", "sha256"})
            self.assertTrue(MADE.fullmatch(file["name"]) and KEPT.fullmatch(file["name"]), file)
            self.assertTrue(0 < file["bytes"] <= MAX_MADE)
            self.assertRegex(file["sha256"], SHA)
        for games in (said.get("taught_on", []), said.get("wants", {}).get("games", [])):
            self.assertTrue(all(re.fullmatch(r"\d{1,12}", game) for game in games), games)
        if "wants" in said:
            self.assertEqual(set(said["wants"]), {"games", "candidate"})
            self.assertRegex(said["wants"]["candidate"], SHA)
        self.assertTrue(all(type(met) is bool for met in said.get("bars", {}).values()))

    def test_a_round_from_the_first_turn_to_its_package(self):
        self.assertEqual({rules.side("numbers", g) for g in TEACH}, {"teach"})
        gifts = Gifts()
        games = [self.game(gifts, g, "teach") for g in TEACH]
        games += [self.game(gifts, g, "choose") for g in CHOOSE]
        said, made, _ = self.turn(gifts, self.order(gifts, games=games))
        self.assertEqual(said["state"], "wants reading", said)
        self.assertEqual((said["taught_on"], said["wants"]["games"]), (sorted(TEACH), CHOOSE))
        candidate = said["wants"]["candidate"]
        self.assertEqual(digest(made[f"{NUMBERS}.onnx"]), candidate)
        lessons = [f"lesson-{game}.tar" for game in [*TEACH, *CHOOSE]]
        [state] = [name for name in made if name.startswith("state-")]
        self.assertEqual(set(made), {*lessons, state, f"{NUMBERS}.onnx"})

        def next_turn(exam_read: bool | None):
            gifts = Gifts()
            kept = [gifts.give(name, made[name]) for name in lessons]
            games = [self.game(gifts, g, "teach", whole=False) for g in TEACH]
            games += [self.game(gifts, g, "choose", again=candidate) for g in CHOOSE]
            history = {
                "round": "numbers-1",
                "part": "numbers",
                "night": "2026-11-01",
                "games": [],
                "base": digest(self.net),
            }
            more = {}
            if exam_read is not None:
                history |= {"exam": EXAM, "candidate": candidate}
                examined = [
                    self.game(gifts, g, "exam", again=candidate if exam_read else "") for g in EXAM
                ]
                more["exam"] = {"candidate": candidate, "games": examined}
            order = self.order(
                gifts,
                games=games,
                lessons=kept,
                history=[history],
                state=gifts.give(state, made[state]),
                **more,
            )
            return self.turn(gifts, order)

        said, again, _ = next_turn(None)
        self.assertEqual(said["state"], "wants exam", said)
        self.assertEqual(said["wants"], {"games": EXAM, "candidate": candidate})
        [state] = [name for name in again if name.startswith("state-")]
        made[state] = again[state]

        said, _, _ = next_turn(False)
        self.assertEqual(said["state"], "wants exam", said)

        said, package, _ = next_turn(True)
        self.assertEqual(said["state"], "passed", said)
        self.assertEqual(said["bars"], {"sure": True})
        self.assertLessEqual(
            {f"{NUMBERS}.onnx", f"{NUMBERS}.safetensors", "package.json"}, set(package)
        )
        self.assertFalse([name for name in package if name.startswith("state-")])

    def test_it_ends_by_itself_before_the_time_it_was_given(self):
        gifts = Gifts()
        games = [self.game(gifts, g, "teach") for g in TEACH]
        games += [self.game(gifts, g, "choose") for g in CHOOSE]
        # The program stops 20 seconds before `until`.
        order = self.order(gifts, games=games, night="2026-11-02", ahead=23)
        said, made, running = self.turn(gifts, order)
        ended = datetime.datetime.now(datetime.UTC)
        self.assertLess(ended, datetime.datetime.fromisoformat(order["until"]))
        self.assertEqual(said["state"], "goes on", said)
        self.assertTrue([name for name in made if name.startswith("state-")], made.keys())
        lessons = {file["name"] for status in running for file in status["files"]}
        self.assertIn(f"lesson-{TEACH[0]}.tar", lessons)


class PlainTests(unittest.TestCase):
    """What the program opens is one of the known forms by its first bytes, never a pickle."""

    def looked(self, name: str, data: bytes) -> bool:
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "given"
            path.write_bytes(data)
            try:
                server.plain(path, name)
            except server.Wrong:
                return False
            return True

    def test_a_pickle_of_any_protocol_passes_under_no_name(self) -> None:
        for protocol in (0, 1, 2, pickle.HIGHEST_PROTOCOL):
            held = pickle.dumps({"a": [1.5, "b"]}, protocol=protocol)  # Only its bytes are used.
            for end in (*server.PLAIN, ".gz", ".jpg", ""):
                self.assertFalse(self.looked(f"one{end}", held), (protocol, end))

    def test_each_form_passes_under_its_own_name(self) -> None:
        for name, data in (
            ("head.json", b"{}"),
            ("numbers.json", b"[]"),
            ("crops.jsonl", b""),
            ("0.gz", b"\x1f\x8b\x08"),
            ("today.onnx", b"\x08\x08"),
            ("today.safetensors", (2).to_bytes(8, "little") + b"{}"),
            ("one.done", b""),
            ("open.tar", tar({"a.json": b"{}"})),
            ("state-3", tar({"a.json": b"{}"})),
        ):
            self.assertTrue(self.looked(name, data), name)


class UnpackTests(unittest.TestCase):
    def refused(self, data: bytes) -> list[str]:
        with tempfile.TemporaryDirectory() as folder:
            path, to = Path(folder) / "given.tar", Path(folder) / "out"
            path.write_bytes(data)
            with self.assertRaisesRegex(server.Wrong, "wrong_archive"):
                server.unpack(path, to)
            return sorted(p.name for p in to.iterdir())

    def test_a_sparse_member_is_refused(self) -> None:
        out = io.BytesIO()
        with tarfile.open(fileobj=out, mode="w") as archive:
            member = tarfile.TarInfo("a.json")
            member.size = 2
            member.pax_headers = {"GNU.sparse.map": "0,2", "GNU.sparse.size": "1000000"}
            archive.addfile(member, io.BytesIO(b"{}"))
        self.assertEqual(self.refused(out.getvalue()), [])

    def test_the_members_together_have_a_limit(self) -> None:
        with mock.patch.object(server, "WHOLE", 5):
            data = tar({"a.json": b"[1]", "b.json": b"[2]"})
            self.assertEqual(self.refused(data), ["a.json"])


if __name__ == "__main__":
    unittest.main()
