"""The set-up script of the courier, against a made-up root and stand-ins. No root, no network."""

from __future__ import annotations

import fcntl
import hashlib
import io
import json
import os
import plistlib
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
import zipfile
from collections.abc import Iterator
from contextlib import contextmanager, redirect_stdout
from importlib.util import find_spec
from pathlib import Path
from unittest.mock import patch

from places import settings, walls
from places.own import first_trial, follow

SCRIPT = Path(__file__).parents[1] / "places" / "own" / "setup.sh"

# Every stand-in writes down its call, then answers what the file of answers says.
STAND_IN = """#!/bin/sh
name=${0##*/}
printf '%s %s\\n' "$name" "$*" >>"$CALLS"
case "$name $*" in
"fdesetup status") echo "FileVault is Off." ;;
"pmset -g custom") printf 'AC Power:\\n sleep 0\\n autorestart 1\\n' ;;
"stat -f %Su "*) echo root ;;
"defaults read "*) echo 0 ;;
"diskutil apfs listSnapshots "*) echo "No snapshots" ;;
"tmutil isexcluded "*) echo "[Included] x" ;;
"tmutil latestbackup") echo "latestbackup requires Full Disk Access" >&2; exit 80 ;;
"df "*) printf 'head\\ndisk 1 1 30000000 1%% /\\n' ;;
"dscl "*) exit 56 ;;
"launchctl print "*) exit 113 ;;
"netstat "*) echo "tcp4 0 0 127.0.0.1.8787 *.* LISTEN" ;;
esac
"""

NAMES = [
    "fdesetup",
    "pmset",
    "stat",
    "defaults",
    "diskutil",
    "tmutil",
    "df",
    "sysctl",
    "sw_vers",
    "dscl",
    "launchctl",
    "netstat",
    "xcode-select",
]


def follow_ends(word: str) -> int:
    """How the set-up ends for the updater to say this word."""
    return next(status for status, said in follow.FAULTS.items() if said == word)


@contextmanager
def keeping_umask() -> Iterator[None]:
    before = os.umask(0o022)
    try:
        yield
    finally:
        os.umask(before)


@unittest.skipUnless(sys.platform == "darwin" and os.getuid() != 0, "A Mac's script, not as root")
class LookTests(unittest.TestCase):
    def setUp(self) -> None:
        self.top = Path(tempfile.mkdtemp()).resolve()
        self.addCleanup(shutil.rmtree, self.top, True)
        self.root = self.top / "root"
        self.stubs = self.top / "stubs"
        self.calls = self.top / "calls"
        self.root.mkdir()
        self.stubs.mkdir()
        for name in NAMES:
            (self.stubs / name).write_text(STAND_IN)
            (self.stubs / name).chmod(0o755)

    def run_script(self, *words: str) -> subprocess.CompletedProcess[str]:
        env = {
            "PATH": f"{self.stubs}:/usr/bin:/bin",
            "HOME": str(self.top),
            "HONE_ROOT": str(self.root),
            "CALLS": str(self.calls),
        }
        return subprocess.run(
            ["/bin/sh", str(SCRIPT), *words], env=env, capture_output=True, text=True, check=False
        )

    def test_look_says_one_line_each_and_calls_nothing_that_writes(self) -> None:
        (self.root / "opt/hone").mkdir(parents=True)
        before = sorted(self.top.rglob("*"))
        done = self.run_script("look")
        self.assertEqual(done.returncode, 0, done.stderr)
        said = dict(line.split(": ", 1) for line in done.stdout.splitlines())
        self.assertEqual(said["FileVault"], "no")
        self.assertEqual(said["Time Machine is on"], "no")
        self.assertEqual(said["full disk access over this connection"], "no")
        self.assertEqual(said["free disk"], "31 GB")
        self.assertEqual(said["memory"], "cannot tell")
        self.assertEqual(said["/opt/hone is free"], "no")
        self.assertEqual(said["/usr/local/bin/hone is free"], "yes")
        self.assertEqual(said["port 8787 is free here"], "no")
        self.assertEqual(said["it follows the releases"], "no")
        self.assertEqual(sorted(self.top.rglob("*")), sorted([*before, self.calls]))
        reading = (
            "fdesetup status",
            "pmset -g ",
            "stat -f ",
            "defaults read ",
            "diskutil apfs listSnapshots ",
            "tmutil destinationinfo",
            "tmutil listlocalsnapshotdates ",
            "tmutil latestbackup",
            "df ",
            "sysctl -n ",
            "sw_vers ",
            "dscl . -read ",
            "launchctl print ",
            "netstat ",
            "xcode-select -p",
        )
        for call in self.calls.read_text().splitlines():
            self.assertTrue(call.startswith(reading), call)


VIDEO = Path(__file__).parents[1]
ONE, TWO = "1" * 40, "2" * 40
STOOD_IN = [
    "chown",
    "crontab",
    "curl",
    "defaults",
    "diskutil",
    "dscl",
    "git",
    "launchctl",
    "lsof",
    "otool",
    "pgrep",
    "pkill",
    "pmset",
    "stat",
    "sudo",
    "tmutil",
    "visudo",
]
FFMPEG = """#!/bin/sh
case "$*" in
*"framemd5 -") for frame in 0 1 2 3 4 5 6 7 8 9; do echo "0, $frame, $frame, 1, 9, abc"; done ;;
*) echo film ;;
esac
"""


@unittest.skipUnless(sys.platform == "darwin" and os.getuid() != 0, "A Mac's script, not as root")
class MadeUpMac(unittest.TestCase):
    """A made-up root with stand-ins. It has no tests of its own."""

    def setUp(self) -> None:
        self.top = Path(tempfile.mkdtemp()).resolve()
        self.addCleanup(shutil.rmtree, self.top, True)
        self.root = self.top / "root"
        self.script = SCRIPT
        for folder in (
            "etc",
            "Users/Shared",
            "Applications",
            "usr/local",
            "Library/LaunchDaemons",
        ):
            (self.root / folder).mkdir(parents=True)
        (self.root / "etc/sudoers").write_text("#includedir /private/etc/sudoers.d\n")
        stubs = self.top / "stubs"
        stubs.mkdir()
        stand_in = stubs / "stand_in"
        code = (VIDEO / "tests/setup_stand_in.py").read_text()
        stand_in.write_text(f"#!{sys.executable} -IS\n{code}")
        stand_in.chmod(0o755)
        for name in STOOD_IN:
            (stubs / name).symlink_to(stand_in)
        self.make_tree()
        self.tell(
            power={"sleep": "1", "autorestart": "0"},
            time_machine=0,
            snapshots="No snapshots",
            excluded=False,
            accounts={},
            loaded=[],
            walls=True,
            chip=True,
            outside=False,
            on_main=[ONE, TWO],
            fail=None,
            stuck=None,
            cut=None,
            owners={},
            running=[],
            tables=[],
            left=None,
            deaf=None,
            lingers=0,
            ending={},
        )

    def make_tree(self) -> None:
        """What the script would fetch: the code, and small parts with their true hashes."""
        parts = self.top / "parts"
        parts.mkdir()
        (parts / "python/bin").mkdir(parents=True)
        # It does nothing, but for the one step that swaps two folders. The updater answers what a
        # file of this name says.
        (parts / "python/bin/python3").write_text(
            f'#!/bin/sh\nprintf "python3 %s\\n" "$*" >>"{self.top}/calls"\n'
            f'case "$*" in *renamex_np*) exec {sys.executable} "$@" ;;\n'
            f'*follow.py*) exit "$(cat "{self.top}/updater" 2>/dev/null || echo 0)" ;;\n'
            f'*" --target "*) into="$*" && into=${{into#* --target }} && mkdir -p "${{into%% *}}" ;; esac\n'
        )
        (parts / "python/bin/python3").chmod(0o755)
        subprocess.run(["tar", "-czf", "python.tar.gz", "python"], cwd=parts, check=True)
        for name in ("ffmpeg", "ffprobe"):
            with zipfile.ZipFile(parts / f"{name}.zip", "w") as made:
                made.writestr(name, FFMPEG)
        (parts / "yolox.onnx").write_bytes(b"weights")
        tree = self.top / "tree"
        for name in ("places", "vision", "livebarn", "processor", "reviewer", "teach"):
            shutil.copytree(
                VIDEO / name, tree / "video" / name, ignore=shutil.ignore_patterns("*.pyc")
            )
        (tree / "src/team/coaching").mkdir(parents=True)
        (tree / "src/team/coaching/topics.json").write_text("{}")
        lines = []
        for name, file in (
            ("python", "python.tar.gz"),
            ("ffmpeg", "ffmpeg.zip"),
            ("ffprobe", "ffprobe.zip"),
            ("weights", "yolox.onnx"),
        ):
            found = hashlib.sha256((parts / file).read_bytes()).hexdigest()
            lines.append(f"{name} 1 {found} https://example.invalid/{file}")
        (tree / "video/places/own/parts.txt").write_text("\n".join(lines) + "\n")

    def tell(self, **changes: object) -> None:
        path = self.top / "state.json"
        state = json.loads(path.read_text()) if path.exists() else {}
        path.write_text(json.dumps(state | changes))

    def state(self) -> dict:
        return json.loads((self.top / "state.json").read_text())

    def run_script(
        self, *words: str, user: str | None = "everyday"
    ) -> subprocess.CompletedProcess[str]:
        env = {
            "PATH": f"{self.top}/stubs:/usr/bin:/bin",
            "HOME": str(self.top),
            "HONE_ROOT": str(self.root),
            "STAND_IN": str(self.top),
        }
        if user is not None:
            env["SUDO_USER"] = user
        return subprocess.run(
            ["/bin/sh", str(self.script), *words],
            env=env,
            stdin=subprocess.DEVNULL,
            capture_output=True,
            text=True,
            timeout=300,
            check=False,
        )

    def done(self, *words: str) -> str:
        done = self.run_script(*words)
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)
        return done.stdout

    def machine(self) -> tuple:
        """All that the script may change. Two empty folders of the system's aside."""
        state = self.state()
        files = sorted(
            str(path.relative_to(self.root))
            for path in self.root.rglob("*")
            if str(path.relative_to(self.root)) not in ("etc/sudoers.d", "etc/newsyslog.d", "var")
            and str(path.relative_to(self.root)) != "var/log"
        )
        kept = ("power", "excluded", "accounts", "loaded")
        return (files, *(state[name] for name in kept[:-1]), sorted(state["loaded"]))

    def changed_nothing(self, before: tuple, said: str, *words: str) -> None:
        done = self.run_script(*words)
        self.assertNotEqual(done.returncode, 0, done.stdout)
        self.assertIn(said, done.stderr)
        self.assertEqual(self.machine(), before)

    def calls(self) -> list[str]:
        return (self.top / "calls").read_text().splitlines()

    def installed(self) -> None:
        """Installed, with a key, the courier running."""
        self.done("install", ONE)
        self.done("key")
        self.done("key", "use")

    def newer(self) -> tuple[Path, str]:
        """The next commit changes one file. Where it lies once installed, and its old text."""
        program = self.root / "opt/hone/live/video/places/settings.py"
        old = program.read_text()
        (self.top / "tree/video/places/settings.py").write_text(old + "# newer\n")
        return program, old

    def whole(self, commit: str, text: str) -> None:
        live = self.root / "opt/hone/live"
        self.assertEqual((live / "commit").read_text(), commit + "\n")
        self.assertEqual((live / "video/places/settings.py").read_text(), text)
        for part in ("python/bin/python3", "bin/ffmpeg", "weights/yolox.onnx"):
            self.assertTrue((live / part).is_file(), part)


@unittest.skipUnless(sys.platform == "darwin" and os.getuid() != 0, "A Mac's script, not as root")
class InstallTests(MadeUpMac):
    def test_every_path_that_is_started_is_there_once_installed(self) -> None:
        self.installed()
        files = (
            "opt/hone/live/video/places/film",
            "opt/hone/live/video/places/film.py",
            "Library/LaunchDaemons/here.sharpen.hone-courier.plist",
            "etc/sudoers.d/hone-courier",
        )
        for file in files:
            named = re.findall(r"/opt/hone/[\w./-]*\w", (self.root / file).read_text())
            for path in named:
                self.assertTrue((self.root / path.lstrip("/")).exists(), f"{file}: {path}")
            self.assertTrue(named or file.endswith(".py"), file)

    def test_a_second_key_for_the_store_lies_beside_the_first_and_only_its_hash_is_printed(
        self,
    ) -> None:
        self.installed()
        kept = self.root / "Users/Shared/hone-courier/home/.hone-courier"
        first = (kept / "key").read_text()
        said = self.done("key", "store").strip()
        key = (kept / "store-key.new").read_text()
        self.assertEqual(said, hashlib.sha256(key.encode()).hexdigest())
        self.assertEqual((kept / "store-key.new").stat().st_mode & 0o077, 0)
        self.assertNotIn(key, (self.top / "calls").read_text())
        self.done("key", "store", "use")
        self.assertEqual((kept / "store-key").read_text(), key)
        self.assertEqual((kept / "key").read_text(), first)
        self.assertFalse((kept / "store-key.new").exists())

    def test_install_twice_then_key_then_remove_leaves_all_as_before(self) -> None:
        before = self.machine()
        self.assertIn("the courier is not started", self.done("install", ONE))
        once = self.machine()
        self.assertEqual(self.state()["loaded"], [])
        self.assertEqual(self.state()["power"], {"sleep": "0", "autorestart": "1"})
        self.assertTrue(self.state()["excluded"])
        self.done("install", ONE)
        self.assertEqual(self.machine(), once)

        said = self.done("key").strip()
        kept = self.root / "Users/Shared/hone-courier/home/.hone-courier"
        key = (kept / "key.new").read_text()
        self.assertEqual(said, hashlib.sha256(key.encode()).hexdigest())
        self.assertEqual((kept / "key.new").stat().st_mode & 0o077, 0)
        self.assertNotIn(key, (self.top / "calls").read_text())
        self.done("key", "use")
        self.assertEqual((kept / "key").read_text(), key)
        self.assertEqual(self.state()["loaded"], ["here.sharpen.hone-courier"])

        word = self.root / "usr/local/bin/hone"
        word.write_text(word.read_text().replace("folder=", f"folder={self.root}"))
        subprocess.run([word, "stop"], check=True)
        stopped = self.root / "opt/hone/kept/stop-here/word"
        self.assertEqual(stopped.read_text(), "none\n")

        self.assertEqual(self.done("remove"), "left: nothing\n")
        self.assertEqual(self.machine(), before)

    def test_a_helper_macos_keeps_starting_stops_nothing_and_another_program_does(self) -> None:
        self.done("install", ONE)
        self.tell(left="/usr/libexec/lsd")
        self.done("install", ONE)
        (self.top / "stubs/sleep").symlink_to(self.top / "stubs/stand_in")  # Not 90 seconds.
        self.tell(left="/bin/sh")
        done = self.run_script("install", ONE)
        self.assertNotEqual(done.returncode, 0)
        self.assertIn("Processes of ours do not end.", done.stderr)

    def test_remove_ends_what_a_deleted_account_still_runs(self) -> None:
        self.done("install", ONE)
        uids = [
            self.state()["accounts"][f"/Users/{name}"]["UniqueID"]
            for name in ("hone-courier", "hone-film")
        ]
        self.done("remove")
        calls = self.calls()
        for name, uid in zip(("hone-courier", "hone-film"), uids, strict=True):
            after = calls[calls.index(f"dscl . -delete /Users/{name}") :]
            self.assertIn(f"pkill -9 -U {uid}", after)

    def test_sudo_becomes_the_film_program_and_does_not_stay_above_it(self) -> None:
        self.done("install", ONE)
        (rule,) = (self.root / "etc/sudoers.d").iterdir()
        checked = subprocess.run(
            ["/usr/sbin/visudo", "-c", "-f", str(rule)], capture_output=True, text=True, check=False
        )
        self.assertEqual(checked.returncode, 0, checked.stdout + checked.stderr)
        words = "Defaults!/opt/hone/live/video/places/film !pam_session, !pam_setcred, !use_pty\n"
        self.assertIn(words, rule.read_text())
        film = "/opt/hone/live/video/places/film"
        (allowed,) = [line for line in rule.read_text().splitlines() if "NOPASSWD" in line]
        self.assertEqual(
            allowed.split("NOPASSWD: ")[1].split(", "),
            [f"{film} {word}" for word in ("stop", "go", "end")]
            + [f"{film} {word} *" for word in ("loosen", "program", "refusals", "leaves", "needs")]
            + [f"{film} {word} *" for word in ("teach", "teach_refusals", "teach_needs")],
        )

    def test_what_teaching_needs_is_installed_apart_and_by_hash(self) -> None:
        self.done("install", ONE)
        installs = [line for line in self.calls() if " pip " in line and " install " in line]
        self.assertEqual(len(installs), 2)
        (teaching,) = [line for line in installs if "/teaching " in line]
        self.assertIn("--require-hashes --only-binary=:all:", teaching)
        # The list is whole but for torchvision, which onnx2torch names.
        self.assertIn("--no-deps", teaching)
        self.assertTrue(teaching.endswith("/source/video/teach/requirements.txt"))

    def test_the_trial_package_holds_the_teaching_program(self) -> None:
        self.done("install", ONE)
        trial = self.root / "opt/hone/live/trial/video"
        for name in ("server.py", "round.py", "rules.json", "judge.py"):
            self.assertTrue((trial / "teach" / name).is_file(), name)

    def test_the_couriers_log_is_there_and_its_own_before_it_is_started(self) -> None:
        self.done("install", ONE)
        log = self.root / "var/log/hone-courier/courier.log"
        self.assertTrue(log.is_file())
        self.assertIn(f"chown hone-courier {log}", self.calls())

    def test_each_step_that_fails_takes_back_all_of_the_run(self) -> None:
        before = self.machine()
        for fail in (
            "git --git-dir",
            "curl ",
            "-create /Groups/hone-film",
            "-create /Users/hone-film UserShell",
            "-create /Users/hone-courier IsHidden",
            "chown -h hone-courier",
            "chown hone-courier ",
            "sudo ",
            "visudo ",
            "pmset -c sleep",
            "pmset -c autorestart",
            "launchctl bootstrap",
        ):
            with self.subTest(fail=fail):
                self.tell(fail=fail)
                done = self.run_script("install", ONE)
                self.assertNotEqual(done.returncode, 0, done.stdout)
                self.assertIsNone(self.state()["fail"], "the step was never reached")
                self.assertEqual(self.machine(), before, done.stderr)
        self.tell(walls=False)
        self.changed_nothing(before, "The walls did not hold", "install", ONE)

    def test_a_power_setting_that_pmset_does_not_take_stops_the_install(self) -> None:
        before = self.machine()
        self.tell(deaf="autorestart")
        self.changed_nothing(before, "pmset did not take autorestart 1", "install", ONE)

    def test_a_refused_exclusion_is_said_and_no_failure(self) -> None:
        self.tell(fail="tmutil addexclusion")
        self.assertIn("out of Time Machine was refused", self.done("install", ONE))
        self.assertEqual(self.done("remove"), "left: nothing\n")

    def test_it_stops_before_it_changes_anything(self) -> None:
        before = self.machine()
        for said, changes, commit in (
            ("Time Machine is on", {"time_machine": 1}, ONE),
            ("A snapshot", {"snapshots": "Name: one"}, ONE),
            ("not on main", {}, "3" * 40),
            ("Libraries lead outside", {"outside": True}, ONE),
            ("whole number", {}, "main"),
        ):
            with self.subTest(said=said):
                self.tell(time_machine=0, snapshots="No snapshots", outside=False)
                self.tell(**changes)
                self.changed_nothing(before, said, "install", commit)
        (self.top / "parts/yolox.onnx").write_bytes(b"other")
        self.tell(outside=False)
        self.changed_nothing(before, "Wrong hash: weights", "install", ONE)

    def test_what_was_there_before_is_never_taken_over_or_removed(self) -> None:
        self.tell(accounts={"/Users/hone-film": {"UniqueID": "450"}})
        self.changed_nothing(self.machine(), "was there before", "install", ONE)
        self.assertEqual(self.done("remove"), "Nothing was set up here.\n")
        self.tell(accounts={})
        (self.root / "Users/Shared/hone-courier").mkdir()
        self.changed_nothing(self.machine(), "was there before", "install", ONE)

    def test_settings_that_were_already_so_are_left_by_remove(self) -> None:
        self.tell(power={"sleep": "0", "autorestart": "1"}, excluded=True)
        self.done("install", ONE)
        self.done("remove")
        self.assertNotIn("pmset -c", (self.top / "calls").read_text())
        self.assertNotIn("removeexclusion", (self.top / "calls").read_text())

    def test_a_broken_off_install_is_finished_by_the_next_or_removed(self) -> None:
        before = self.machine()
        record = self.root / "opt/hone/record"
        record.parent.mkdir(parents=True)
        # As a run that was killed leaves it: written down, and only partly made.
        record.write_text("opt\nprograms\ngroup:hone-film\n")
        self.tell(accounts={"/Groups/hone-film": {"PrimaryGroupID": "455"}})
        self.assertEqual(self.done("remove"), "left: nothing\n")
        self.assertEqual(self.machine()[0], before[0])
        record.parent.mkdir(parents=True)
        record.write_text("opt\nprograms\ngroup:hone-film\n")
        self.tell(accounts={"/Groups/hone-film": {"PrimaryGroupID": "455"}})
        self.done("install", ONE)
        self.assertEqual(self.state()["accounts"]["/Users/hone-film"]["UniqueID"], "455")

    @unittest.skipUnless(
        all(find_spec(name) for name in ("cv2", "numpy", "onnxruntime", "cryptography")),
        "Needs the film program's Python packages",
    )
    def test_what_is_installed_holds_all_that_the_courier_and_the_trial_import(self) -> None:
        self.done("install", ONE)
        code = "import sys; sys.path.insert(0, '.'); import places.courier, places.own.first_trial"
        done = subprocess.run(
            [sys.executable, "-B", "-c", code],
            cwd=self.root / "opt/hone/live/video",
            env={"HOME": str(self.top), "PATH": "/usr/bin:/bin", "ORT_DISABLE_TELEMETRY": "1"},
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(done.returncode, 0, done.stderr)

    def test_the_parts_name_the_weights_of_the_image(self) -> None:
        own = (VIDEO / "places/own/parts.txt").read_text().split()
        image = (VIDEO / "Dockerfile").read_text()
        self.assertIn(own[-2], image)
        self.assertIn(own[-1], image)


class FirstTrialTests(unittest.TestCase):
    def tried(self, *answers: bool) -> tuple[int, list[tuple[str, Path]], str]:
        """The trial with walls that answer so: what it gave, what was tried and what it said."""
        top = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, top, True)
        asked, said, left = [], io.StringIO(), list(answers)

        def walls_tried(_program: Path, job: Path, _key: Path | None, kind: str) -> bool:
            self.assertEqual(list(job.iterdir()), [])
            (job / "left").write_text("x")
            asked.append((kind, job))
            return left.pop(0)

        with (
            patch.object(settings, "SHARED", top),
            patch.object(settings, "KEY_FILE", top / "none"),
            patch.object(walls, "tried", walls_tried),
            patch.object(walls, "sweep", return_value=True),
            redirect_stdout(said),
            keeping_umask(),
        ):
            ended = first_trial.main(top / "program")
        self.assertFalse([job for _, job in asked if job.exists()])
        return ended, asked, said.getvalue()

    def test_both_walls_are_tried_each_in_a_folder_of_its_own(self) -> None:
        ended, asked, said = self.tried(True, True)
        self.assertEqual((ended, said), (0, "walls_held\n"))
        self.assertEqual([kind for kind, _ in asked], ["film", "teach"])
        self.assertNotEqual(asked[0][1], asked[1][1])

    def test_one_wall_that_does_not_hold_fails_the_trial(self) -> None:
        for answers in ((True, False), (False, True)):
            ended, asked, said = self.tried(*answers)
            self.assertEqual((ended, said, len(asked)), (1, "", 2))


@unittest.skipUnless(sys.platform == "darwin" and os.getuid() != 0, "A Mac's script, not as root")
class SafetyTests(MadeUpMac):
    def test_root_touches_nothing_inside_a_folder_of_the_couriers(self) -> None:
        self.done("install", ONE)
        shared = self.root / "Users/Shared/hone-courier"
        for name in ("weights", "house.json", "stop-here", "stop-app"):
            self.assertFalse((shared / name).exists(), name)
        elsewhere = self.top / "elsewhere"
        elsewhere.mkdir(mode=0o755)
        for name in ("home", "packages"):
            with self.subTest(link=name):
                shutil.rmtree(shared / name, ignore_errors=True)
                (shared / name).symlink_to(elsewhere)
                self.tell(running=["hone-courier", "hone-film"])
                done = self.run_script("install", ONE)
                self.assertNotEqual(done.returncode, 0)
                self.assertIn("is a link", done.stderr)
                self.assertEqual(list(elsewhere.iterdir()), [])
                self.assertEqual(elsewhere.stat().st_mode & 0o777, 0o755)
                self.assertEqual(self.state()["running"], [], "its processes were not ended")
                (shared / name).unlink()
        for call in self.calls():
            if call.startswith("chown ") and "/Users/Shared/" in call:
                self.assertTrue(call.endswith("/Users/Shared/hone-courier"), call)
                self.assertIn(" -h ", call)

    def test_a_pipe_nobody_reads_holds_nothing_up(self) -> None:
        """Whoever has taken the courier over lays it down where root's words are written."""
        self.installed()
        kept = self.root / "Users/Shared/hone-courier/home/.hone-courier"
        needs = kept / "needs.txt"

        def pipe(path: Path) -> None:
            path.unlink(missing_ok=True)
            os.mkfifo(path)

        self.newer()
        pipe(needs)
        self.done("update", TWO)
        self.assertEqual(needs.read_text(), (VIDEO / "places/own/requirements.txt").read_text())

        pipe(needs)
        self.tell(cut="trial.plist", on_main=[ONE, TWO, "3" * 40])
        # Laid down again while the update is cut: what puts the old code back meets it.
        self.assertLess(self.run_script("update", "3" * 40).returncode, 0)
        pipe(needs)
        self.assertIn("is back", self.done("recover"))
        self.assertTrue(needs.is_file())
        self.assertEqual(self.state()["loaded"], ["here.sharpen.hone-courier"])

        pipe(kept / "key.new")
        self.assertRegex(self.done("key"), "^[0-9a-f]{64}\n$")
        self.assertEqual((kept / "key.new").stat().st_mode & 0o777, 0o600)

        pipe(self.top / "key.pub")
        done = self.run_script("follow", "on", str(self.top / "key.pub"))
        self.assertEqual(done.returncode, 1)
        self.assertIn("one ssh-ed25519 key", done.stderr)

    def test_what_is_done_as_the_courier_has_an_end(self) -> None:
        self.installed()
        _, old = self.newer()
        kept = self.root / "Users/Shared/hone-courier/home/.hone-courier"
        (self.top / "stubs/chmod").write_text(
            f'#!/bin/sh\ncase "$*" in *"{kept}") exec sleep 1000 ;; esac\nexec /bin/chmod "$@"\n'
        )
        (self.top / "stubs/chmod").chmod(0o755)
        text = SCRIPT.read_text()
        self.assertEqual(text.count("\nAS_SECONDS=60\n"), 1)
        self.script = self.top / "setup.sh"
        self.script.write_text(text.replace("AS_SECONDS=60", "AS_SECONDS=1"))
        self.assertEqual(self.run_script("update", TWO).returncode, 1)
        self.whole(ONE, old)
        self.assertEqual(self.state()["loaded"], ["here.sharpen.hone-courier"])

    def test_a_folder_of_root_that_others_can_write_is_refused(self) -> None:
        (self.root / "usr/local/bin").mkdir()
        for folder, owner in (("/opt", "root 775"), ("/usr/local/bin", "somebody 755")):
            with self.subTest(folder=folder):
                (self.root / "opt").mkdir(exist_ok=True)
                self.tell(owners={folder: owner})
                self.changed_nothing(self.machine(), folder, "install", ONE)

    def test_what_cannot_be_deleted_is_named_and_stays_written_down(self) -> None:
        before = self.machine()
        self.tell(walls=False, stuck="-delete /Users/")
        done = self.run_script("install", ONE)
        self.assertNotEqual(done.returncode, 0)
        self.assertIn("left: user:hone-courier user:hone-film", done.stderr)
        record = (self.root / "opt/hone/record").read_text()
        self.assertIn("user:hone-film", record)
        done = self.run_script("remove")
        self.assertNotEqual(done.returncode, 0)
        self.assertIn("user:hone-courier", done.stdout)
        self.tell(stuck=None, walls=True)
        self.assertEqual(self.done("remove"), "left: nothing\n")
        self.assertEqual(self.machine(), before)

    def test_nothing_is_changed_while_a_game_is_read(self) -> None:
        self.installed()
        shared = self.root / "Users/Shared/hone-courier"
        (shared / "locks").mkdir()
        (shared / "jobs/one").mkdir(parents=True)
        lock = os.open(shared / "locks/game", os.O_RDONLY | os.O_CREAT, 0o644)
        self.addCleanup(os.close, lock)
        fcntl.flock(lock, fcntl.LOCK_EX)
        before = (self.machine(), len(self.calls()))
        for words in (("install", ONE), ("update", TWO)):
            with self.subTest(words=words):
                self.changed_nothing(before[0], "A game is being read", *words)
        for call in self.calls()[before[1] :]:
            self.assertNotRegex(call, "^(launchctl boot|pkill|curl|git)")
        # A stop word holds the same lock, with no game.
        (shared / "jobs/one").rmdir()
        (self.root / "opt/hone/kept/stop-here/word").write_text("none\n")
        self.done("update", TWO)


@unittest.skipUnless(sys.platform == "darwin" and os.getuid() != 0, "A Mac's script, not as root")
class UpdateTests(MadeUpMac):
    def test_an_update_that_fails_its_trial_puts_the_old_code_back(self) -> None:
        self.installed()
        program, old = self.newer()
        self.tell(walls=False)
        self.assertNotEqual(self.run_script("update", TWO).returncode, 0)
        self.assertEqual(program.read_text(), old)
        self.assertEqual(self.state()["loaded"], ["here.sharpen.hone-courier"])
        self.assertFalse((self.root / "opt/hone/new").exists())
        self.tell(walls=True)
        self.done("update", TWO)
        self.assertEqual(program.read_text(), old + "# newer\n")
        self.whole(TWO, old + "# newer\n")

    def test_a_signal_while_the_old_code_is_deleted_leaves_the_new_in_use(self) -> None:
        self.installed()
        _, old = self.newer()
        new = self.root / "opt/hone/new"
        # `rm` of what the update leaves over, with the signal that Ctrl-C would be.
        (self.top / "stubs/rm").write_text(
            f'#!/bin/sh\nif [ "$*" = "-rf {new}" ] && grep -qx {TWO} {new.parent}/live/commit; then\n'
            f'    /bin/rm -rf "{new}/live/video"\n    kill -TERM $PPID\n    exit 143\nfi\n'
            'exec /bin/rm "$@"\n'
        )
        (self.top / "stubs/rm").chmod(0o755)
        self.assertNotEqual(self.run_script("update", TWO).returncode, 0)
        self.whole(TWO, old + "# newer\n")

    def test_update_tries_again_what_a_cut_install_left_untried(self) -> None:
        self.tell(cut="trial.plist")
        self.assertLess(self.run_script("install", ONE).returncode, 0)
        self.assertIn(f"installed {ONE}", self.done("update", ONE))
        self.assertNotIn("untried", (self.root / "opt/hone/record").read_text())

    def test_a_mac_whose_chip_is_not_used_is_told_so_and_set_up(self) -> None:
        self.assertIn("the chip answered: yes\n", self.done("install", ONE))
        self.newer()
        self.tell(chip=False)
        said = self.done("update", TWO)
        self.assertIn("chip_not_used\nwalls_held\n", said)
        self.assertIn("the chip answered: no\n", said)
        # An open wall still stops it, whatever the chip did.
        self.tell(walls=False)
        self.assertNotEqual(self.run_script("update", ONE).returncode, 0)

    def test_update_writes_the_sudo_rule_and_a_failed_trial_takes_it_back(self) -> None:
        self.installed()
        (rule,) = (self.root / "etc/sudoers.d").iterdir()
        before = "".join(
            line for line in rule.read_text().splitlines(True) if "!use_pty" not in line
        )
        rule.chmod(0o600)
        rule.write_text(before)
        self.newer()
        self.tell(walls=False)
        self.assertNotEqual(self.run_script("update", TWO).returncode, 0)
        self.assertEqual(rule.read_text(), before)
        self.tell(walls=True)
        self.done("update", TWO)
        self.assertIn("!use_pty", rule.read_text())

    def test_a_courier_that_is_slow_to_end_is_waited_for(self) -> None:
        self.installed()
        self.tell(lingers=2)
        self.done("update", TWO)
        self.assertEqual(self.state()["loaded"], ["here.sharpen.hone-courier"])

    def test_a_commit_that_is_not_on_main_touches_nothing(self) -> None:
        self.installed()
        before, told = self.machine(), len(self.calls())
        self.changed_nothing(before, "not on main", "update", "3" * 40)
        for call in self.calls()[told:]:
            self.assertNotRegex(call, "^(launchctl boot|pkill)")

    def test_an_update_to_an_older_commit_says_so(self) -> None:
        self.done("install", TWO)
        self.assertIn("older than what was installed", self.done("update", ONE))

    def test_an_update_cut_anywhere_leaves_the_old_or_the_new_whole(self) -> None:
        self.installed()
        _, old = self.newer()
        for cut, commit, text in (
            ("launchctl bootout system/here.sharpen.hone-courier", ONE, old),
            ("launchctl bootstrap", TWO, old + "# newer\n"),
        ):
            with self.subTest(cut=cut):
                self.tell(cut=cut)
                self.assertLess(self.run_script("update", TWO).returncode, 0)
                self.whole(commit, text)
        self.done("update", TWO)
        self.whole(TWO, old + "# newer\n")
        self.assertEqual(self.state()["loaded"], ["here.sharpen.hone-courier"])

    def test_an_install_cut_anywhere_is_finished_by_the_next(self) -> None:
        before = self.machine()
        for cut in ("chown -R root:wheel", "-create /Groups/hone-film"):
            with self.subTest(cut=cut):
                self.tell(cut=cut)
                self.assertLess(self.run_script("install", ONE).returncode, 0)
                self.done("install", ONE)
                self.whole(ONE, (VIDEO / "places/settings.py").read_text())
                self.assertEqual(self.done("remove"), "left: nothing\n")
                self.assertEqual(self.machine()[0], before[0])

    def refuses(self) -> bool:
        """What launchd would start, run here: whether it does nothing but wait."""
        plist = self.root / "Library/LaunchDaemons/here.sharpen.hone-courier.plist"
        words = plistlib.loads(plist.read_bytes())["ProgramArguments"]
        self.assertEqual(words[-2:], ["-m", "places.courier"])
        script = words[2].replace("/opt/hone", str(self.root / "opt/hone"))
        (self.top / "stubs/sleep").write_text("#!/bin/sh\necho waits\n")
        (self.top / "stubs/sleep").chmod(0o755)
        env = {"PATH": f"{self.top}/stubs:/usr/bin:/bin"}
        said = subprocess.check_output(
            ["/bin/sh", "-c", script, "sh", "/bin/echo", "started"], env=env, text=True
        )
        if said == "started\n":
            return False
        self.assertEqual(said, "This code has not passed its trial: nothing is done.\nwaits\n")
        return True

    def cut_after_the_swap(self) -> str:
        """A power cut in the trial of an update. The old text of the file that changed."""
        self.installed()
        _, old = self.newer()
        self.assertFalse(self.refuses())
        self.tell(cut="trial.plist")
        self.assertLess(self.run_script("update", TWO).returncode, 0)
        self.whole(TWO, old + "# newer\n")
        self.assertTrue(self.refuses())
        return old

    def test_after_a_cut_the_next_run_puts_the_tried_code_back_first(self) -> None:
        old = self.cut_after_the_swap()
        # The new one fails its trial: the one before stays, and not the one that was cut off.
        self.tell(walls=False)
        self.assertNotEqual(self.run_script("update", TWO).returncode, 0)
        self.whole(ONE, old)
        self.assertFalse(self.refuses())
        self.assertEqual(self.state()["loaded"], ["here.sharpen.hone-courier"])
        self.assertNotIn("untried", (self.root / "opt/hone/record").read_text())

    def test_after_a_cut_install_puts_the_tried_code_back(self) -> None:
        old = self.cut_after_the_swap()
        self.assertIn("is back", self.done("install", ONE))
        self.whole(ONE, old)
        self.assertFalse(self.refuses())

    def test_after_a_cut_the_sudo_rule_from_before_is_back_too(self) -> None:
        self.installed()
        (rule,) = (self.root / "etc/sudoers.d").iterdir()
        before = "".join(
            line for line in rule.read_text().splitlines(True) if "!use_pty" not in line
        )
        rule.chmod(0o600)
        rule.write_text(before)
        _, old = self.newer()
        self.tell(cut="trial.plist")
        self.assertLess(self.run_script("update", TWO).returncode, 0)
        self.assertNotEqual(rule.read_text(), before)
        # A mistyped commit: nothing is built, and the old code and its rule are what stays.
        self.assertNotEqual(self.run_script("update", "3" * 40).returncode, 0)
        self.whole(ONE, old)
        self.assertEqual(rule.read_text(), before)

    def test_a_new_python_that_cannot_swap_is_still_swapped_back(self) -> None:
        self.installed()
        _, old = self.newer()
        parts = self.top / "parts"
        before = hashlib.sha256((parts / "python.tar.gz").read_bytes()).hexdigest()
        (parts / "python/bin/python3").write_text("#!/bin/sh\nexit 1\n")
        subprocess.run(["tar", "-czf", "python.tar.gz", "python"], cwd=parts, check=True)
        after = hashlib.sha256((parts / "python.tar.gz").read_bytes()).hexdigest()
        listed = self.top / "tree/video/places/own/parts.txt"
        listed.write_text(listed.read_text().replace(before, after))
        self.tell(walls=False)
        self.assertNotEqual(self.run_script("update", TWO).returncode, 0)
        self.whole(ONE, old)
        self.assertEqual(self.state()["loaded"], ["here.sharpen.hone-courier"])

    def test_a_half_deleted_program_folder_is_made_anew(self) -> None:
        self.installed()
        (self.root / "opt/hone/live/commit").unlink()
        self.done("install", ONE)
        self.whole(ONE, (VIDEO / "places/settings.py").read_text())
        self.assertFalse((self.root / "opt/hone/live/live").exists())


@unittest.skipUnless(sys.platform == "darwin" and os.getuid() != 0, "A Mac's script, not as root")
class FollowTests(MadeUpMac):
    """The updater's place on the machine, and the updates it starts."""

    KEY = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI" + "B" * 43
    OTHER = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI" + "C" * 43
    COURIER = "here.sharpen.hone-courier"
    LABEL = f"{COURIER}.follow"

    def setUp(self) -> None:
        super().setUp()
        self.kept = self.root / "opt/hone/kept"
        self.pin = self.top / "key.pub"
        self.pin.write_text(f"{self.KEY} somebody\n")

    def following(self) -> None:
        self.installed()
        self.done("follow", "on", str(self.pin))

    def by_itself(self, commit: str = TWO) -> subprocess.CompletedProcess[str]:
        return self.run_script("update", commit, "followed", user=None)

    def recovers(self) -> subprocess.CompletedProcess[str]:
        """What launchd has the set-up do before each run of the updater."""
        done = self.run_script("recover", user=None)
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)
        return done

    def test_on_writes_the_pin_and_off_takes_all_of_it_away(self) -> None:
        self.installed()
        before = self.machine()
        said = self.done("follow", "on", str(self.pin))
        self.assertRegex(said, r"signed by SHA256:[A-Za-z0-9+/]{43}\n$")
        own = self.kept / "follow"
        self.assertEqual((own / "signers").read_text(), f'hone namespaces="git" {self.KEY}\n')
        self.assertEqual(
            sorted(path.name for path in (own / "programs").iterdir()), ["follow.py", "setup.sh"]
        )
        self.assertIn(self.LABEL, self.state()["loaded"])
        self.assertIn("it follows the releases: yes", self.done("look"))
        # Two days without a clear end are counted from here on, and not anew by a second `on`.
        self.assertRegex((own / "clear").read_text(), "^[0-9]{10}\n$")
        (own / "clear").write_text("1\n")
        on = self.machine()
        self.done("follow", "on", str(self.pin))
        self.assertEqual(self.machine(), on)
        self.assertEqual((own / "clear").read_text(), "1\n")
        self.done("follow", "off")
        self.assertEqual(self.machine(), before)
        self.assertIn("it follows the releases: no", self.done("look"))

    def test_remove_takes_the_updater_away_first(self) -> None:
        before = self.machine()
        self.following()
        (self.top / "calls").unlink()
        self.assertEqual(self.done("remove"), "left: nothing\n")
        self.assertEqual(self.machine(), before)
        ends = [call for call in self.calls() if call.startswith("launchctl bootout")]
        self.assertTrue(ends[0].endswith(self.LABEL))

    def test_the_starter_puts_back_what_a_cut_left_before_it_asks_anybody(self) -> None:
        starter = plistlib.loads((SCRIPT.parent / "follow.plist").read_bytes())
        self.assertEqual(starter["Label"], self.LABEL)
        self.assertEqual(
            starter["ProgramArguments"],
            [
                "/bin/sh",
                "-c",
                (
                    f"/bin/sh {follow.SETUP} recover && exec {follow.LIVE}/python/bin/python3"
                    f" -I -B {follow.FOLLOW}/programs/follow.py"
                ),
            ],
        )
        # An update that is broken off has the time to put the old code back.
        self.assertGreater(starter["ExitTimeOut"], follow.BACK_LIMIT)

    def test_a_file_that_is_not_one_key_is_no_pin(self) -> None:
        self.installed()
        before = self.machine()
        for text in (
            "",
            f"{self.KEY}\n{self.OTHER}\n",
            f'namespaces="file" {self.KEY}\n',
            f"* {self.KEY}\n",
            self.KEY.replace("ssh-ed25519", "ssh-rsa"),
            self.KEY[:-1],
            self.KEY + "B",
            self.KEY.replace("BBB", "B$B"),
        ):
            with self.subTest(text):
                self.pin.write_text(text)
                self.changed_nothing(before, "one ssh-ed25519 key", "follow", "on", str(self.pin))
        self.changed_nothing(before, "whole path", "follow", "on", "key.pub")

    def test_a_key_that_does_not_hold_for_what_is_installed_is_no_pin(self) -> None:
        self.installed()
        before = self.machine()
        (self.top / "updater").write_text("3")
        self.changed_nothing(before, "not by this key", "follow", "on", str(self.pin))

    def test_another_key_is_never_taken_over(self) -> None:
        self.following()
        before = self.machine()
        self.pin.write_text(self.OTHER)
        self.changed_nothing(before, "Another key is pinned", "follow", "on", str(self.pin))
        self.assertIn(self.KEY, (self.kept / "follow/signers").read_text())

    def test_an_update_by_itself_takes_the_name_from_the_machine(self) -> None:
        self.following()
        _, old = self.newer()
        changed = self.top / "tree/video/places/own/follow.py"
        changed.write_text(changed.read_text() + "# newer\n")
        before = self.machine()
        self.assertNotEqual(self.run_script("update", TWO, "followed").returncode, 0)
        self.assertEqual(self.machine(), before)
        done = self.by_itself()
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)
        self.whole(TWO, old + "# newer\n")
        programs = self.kept / "follow/programs"
        self.assertTrue((programs / "follow.py").read_text().endswith("# newer\n"))
        self.assertIn(self.KEY, (self.kept / "follow/signers").read_text())
        self.assertFalse((self.root / "opt/hone/new").exists())
        calls = self.calls()
        # The exam asks the ffmpeg in use here, not one that somebody else renews.
        asked = [
            call for call in calls if call.startswith("sudo -n -u everyday") and "ffmpeg" in call
        ]
        self.assertTrue(asked)
        self.assertTrue(all("/opt/hone/live/bin/ffmpeg" in call for call in asked))

    def test_who_types_an_update_is_the_one_who_set_this_up(self) -> None:
        self.following()
        before = self.machine()
        for user, said in (
            ("another", "Another account"),
            ("hone-courier", "everyday"),
            (None, ""),
        ):
            done = self.run_script("update", TWO, user=user)
            self.assertEqual(done.returncode, 1)
            self.assertIn(said, done.stderr)
        done = self.run_script("update", TWO, "followed")
        self.assertIn("for the program", done.stderr)
        self.assertEqual(self.machine(), before)

    def test_how_it_ends_says_whose_fault_it_is(self) -> None:
        self.following()
        _, old = self.newer()
        before = self.machine()

        def ends(status: int) -> None:
            done = self.by_itself()
            self.assertEqual(done.returncode, status, done.stdout + done.stderr)
            self.whole(ONE, old)
            self.assertEqual(self.machine(), before)

        self.tell(walls=False)
        ends(follow_ends("walls"))
        for said in ("walls_untried", "walls_slow"):  # Nothing was found open.
            self.tell(walls=said)
            ends(follow_ends("failed"))
        self.tell(walls=True, fail="otool -L")
        ends(1)
        for updater, status in (
            ("1", follow_ends("failed")),
            ("3", follow_ends("failed")),
            ("75", 1),
        ):
            (self.top / "updater").write_text(updater)
            ends(status)
        (self.top / "updater").unlink()
        parts = self.top / "tree/video/places/own/parts.txt"
        parts.write_text(parts.read_text().replace("ffmpeg 1", "ffmpeg 2"))
        ends_with = parts.read_text()
        self.tell(outside=True)
        ends(follow_ends("failed"))
        self.tell(outside=False)
        parts.write_text(
            ends_with.replace("https://example.invalid/ffmpeg.zip", "https://example.invalid/none")
        )
        ends(1)

    def sleeper(self, program: str, call: str, first: str) -> None:
        """This program does something else first, when it is called so. An update takes it along."""
        path = self.root / "opt/hone/live" / program
        text = path.read_text().removeprefix("#!/bin/sh\n")
        path.write_text(f'#!/bin/sh\ncase "$0 $*" in {call}) {first} ;; esac\n{text}')

    def short(self, *names: str) -> None:
        """The set-up with four seconds in place of these limits."""
        text = SCRIPT.read_text()
        for name in names:
            text, found = re.subn(rf"(?m)^{name}=\d+", f"{name}=4", text)
            self.assertEqual(found, 1, name)
        self.script = self.top / "setup.sh"
        self.script.write_text(text)

    def test_nothing_an_update_starts_runs_without_an_end(self) -> None:
        self.following()
        _, old = self.newer()
        needs = self.top / "tree/video/teach/requirements.txt"
        needs.write_text(needs.read_text() + "# newer\n")
        new, now, failed = "*/new/live/bin/", "*/hone/live/bin/", follow_ends("failed")
        for limit, program, call, status in (
            ("PIP_SECONDS", "python/bin/python3", '*" -m pip "*', 1),
            ("TRY_SECONDS", "python/bin/python3", '*"follow.py try"*', failed),
            ("EXAM_SECONDS", "bin/ffmpeg", f'{new}*" matroska -"', failed),
            ("EXAM_SECONDS", "bin/ffmpeg", f'{new}*" framemd5 -"', failed),
            ("EXAM_SECONDS", "bin/ffprobe", f"{new}*", failed),
            ("EXAM_SECONDS", "bin/ffmpeg", f'{now}*" matroska -"', 1),
            ("EXAM_SECONDS", "bin/ffmpeg", f'{now}*" framemd5 -"', failed),
        ):
            with self.subTest(call=call):
                self.short(limit)
                path = self.root / "opt/hone/live" / program
                healthy = path.read_text()
                self.sleeper(program, call, "sleep 20")  # And does its work after all.
                done = self.by_itself()
                self.assertEqual(done.returncode, status, done.stdout + done.stderr)
                self.whole(ONE, old)
                path.write_text(healthy)

    def test_what_a_killed_set_up_leaves_running_lets_the_lock_go(self) -> None:
        """The one that ends it at its limit is killed with it."""
        self.following()
        _, old = self.newer()
        needs = self.top / "tree/video/teach/requirements.txt"
        needs.write_text(needs.read_text() + "# newer\n")
        self.short("PIP_SECONDS")
        kill = "kill -9 $(ps -o ppid= -p $PPID) $PPID"
        late = self.top / "late"
        self.sleeper(
            "python/bin/python3",
            '*" -m pip "*',
            f"{kill}; exec perl -e 'sleep 20; open my $late, q(>), q({late})'",
        )
        self.assertEqual(self.by_itself().returncode, -9)  # Its answer ends with all it started.
        self.assertFalse(late.exists())
        self.recovers()
        self.whole(ONE, old)

    def test_only_what_changed_is_fetched(self) -> None:
        self.installed()
        self.newer()
        (self.top / "calls").unlink()
        self.done("update", TWO)
        said = "\n".join(self.calls())
        self.assertNotIn("curl", said)
        self.assertNotIn(" pip ", said)

        self.tell(on_main=[ONE, TWO, "3" * 40])
        needs = self.top / "tree/video/teach/requirements.txt"
        needs.write_text(needs.read_text() + "# newer\n")
        (self.top / "calls").unlink()
        self.done("update", "3" * 40)
        said = "\n".join(self.calls())
        self.assertNotIn("curl", said)
        self.assertEqual(said.count(" pip "), 1)
        self.assertIn("--target", said)

    def test_a_silent_server_ends_the_fetch_by_itself(self) -> None:
        # `within` kills git alone: its helper would go on, and could hold the set-up's lock.
        self.done("install", ONE)
        (fetch,) = [call for call in self.calls() if " fetch -q " in call]
        self.assertIn("-c http.lowSpeedLimit=1 -c http.lowSpeedTime=60", fetch)

    def test_one_set_up_at_a_time(self) -> None:
        self.following()
        before = self.machine()
        with (self.root / "opt/hone/lock").open("a") as lock:
            self.assertEqual((self.root / "opt/hone/lock").stat().st_mode & 0o777, 0o600)
            fcntl.flock(lock, fcntl.LOCK_EX)
            for words in (
                ("update", TWO),
                ("install", ONE),
                ("key",),
                ("follow", "on", str(self.pin)),
                ("recover",),
            ):
                self.changed_nothing(before, "Another set-up is under way", *words)
        self.done("update", TWO)

    def test_the_starter_brings_back_what_a_cut_update_left(self) -> None:
        self.following()
        _, old = self.newer()
        self.tell(cut="launchctl bootstrap system")
        self.by_itself()
        self.assertEqual((self.root / "opt/hone/live/commit").read_text(), TWO + "\n")
        self.done("recover")
        self.whole(ONE, old)
        self.assertIn("here.sharpen.hone-courier", self.state()["loaded"])
        self.assertEqual(self.done("recover"), "")

    def test_a_courier_that_could_not_be_started_is_started_by_the_next(self) -> None:
        self.following()
        _, old = self.newer()
        start = f"bootstrap system {self.root}/Library/LaunchDaemons/{self.COURIER}.plist"
        for held, status in ((False, follow_ends("walls")), (True, 1)):
            with self.subTest(held=held):
                self.tell(stuck=start, walls=held)
                self.assertEqual(self.by_itself().returncode, status)
                self.whole(ONE, old)
                for _ in range(2):
                    self.assertIn("could not be started", self.recovers().stderr)
                    self.assertNotIn(self.COURIER, self.state()["loaded"])
                self.tell(stuck=None)
                self.recovers()
                self.assertIn(self.COURIER, self.state()["loaded"])
                self.assertEqual(self.recovers().stdout, "")

    def test_the_starter_starts_a_missing_courier_and_no_other(self) -> None:
        self.done("install", ONE)
        self.recovers()
        self.assertEqual(self.state()["loaded"], [])  # Without a key there is no work for it.
        self.done("key")
        self.done("key", "use")
        record = self.root / "opt/hone/record"
        clean = record.read_text()
        self.tell(loaded=[])
        record.write_text(clean + f"untried:{ONE}\n")
        self.recovers()
        self.assertEqual(self.state()["loaded"], [])
        record.write_text(clean)
        left = self.root / "opt/hone/new"
        (left / "live").mkdir(parents=True)
        self.recovers()
        self.assertEqual(self.state()["loaded"], [self.COURIER])
        self.assertFalse(left.exists())

    def test_a_cut_while_it_puts_back_is_put_back_by_the_next(self) -> None:
        self.installed()
        _, old = self.newer()
        listed = self.top / "tree/video/places/own/requirements.txt"
        before = listed.read_text()
        listed.write_text(before + "# newer\n")
        needs = self.root / "Users/Shared/hone-courier/home/.hone-courier/needs.txt"
        self.tell(cut="trial.plist")
        self.assertLess(self.run_script("update", TWO).returncode, 0)
        self.assertNotEqual(needs.read_text(), before)
        self.tell(cut="needs.txt")
        self.assertNotEqual(self.run_script("recover", user=None).returncode, 0)
        self.recovers()
        self.whole(ONE, old)
        self.assertEqual(needs.read_text(), before)
        self.assertEqual(self.state()["loaded"], [self.COURIER])

    def test_a_rule_that_was_half_copied_never_becomes_the_rule(self) -> None:
        self.installed()
        self.newer()
        (rule,) = (self.root / "etc/sudoers.d").iterdir()
        before = rule.read_text()
        stub = self.top / "stubs/cp"
        stub.write_text(
            '#!/bin/sh\ncase "$*" in *etc/sudoers.d/*) ;; *) exec /bin/cp "$@" ;; esac\n'
            'for to; do :; done\n: >"$to"\nkill -9 $PPID\n'
        )
        stub.chmod(0o755)
        self.assertLess(self.run_script("update", TWO).returncode, 0)
        stub.unlink()
        self.recovers()
        self.assertEqual(rule.read_text(), before)

        # However it came to be empty: no rule at all would pass for a good one.
        self.tell(cut="trial.plist")
        self.assertLess(self.run_script("update", TWO).returncode, 0)
        kept = self.root / "opt/hone/new/sudoers.before"
        kept.chmod(0o600)
        kept.write_text("")
        done = self.run_script("recover", user=None)
        self.assertEqual(done.returncode, 1)
        self.assertIn("could not be put back", done.stderr)
        self.assertEqual(rule.read_text(), before)

    def test_who_follows_the_releases_is_not_set_back_by_hand(self) -> None:
        self.installed()
        self.done("update", TWO)
        self.done("follow", "on", str(self.pin))
        self.changed_nothing(self.machine(), "First: follow off", "update", ONE)
        self.done("follow", "off")
        self.done("update", ONE)

    def test_a_full_disk_never_empties_the_record(self) -> None:
        self.installed()
        record = self.root / "opt/hone/record"
        before = record.read_text()
        (record.parent / "record.new").mkdir()  # What is written there fails.
        self.newer()
        done = self.run_script("update", TWO)
        self.assertNotEqual(done.returncode, 0)
        for line in before.splitlines():
            self.assertIn(line, record.read_text().splitlines())

    def test_a_table_of_crons_is_taken_away(self) -> None:
        self.installed()
        self.newer()
        self.tell(tables=["hone-courier", "somebody"])
        self.done("update", TWO)
        self.assertEqual(self.state()["tables"], ["somebody"])
        self.tell(tables=["hone-film"])
        self.done("remove")
        self.assertEqual(self.state()["tables"], [])

    def test_a_stop_word_that_never_answers_is_a_game_under_way(self) -> None:
        self.installed()
        shared = self.root / "Users/Shared/hone-courier"
        (shared / "locks").mkdir()
        lock = shared / "locks/game"
        with lock.open("w") as held:
            self.assertEqual(self.run_script("idle").returncode, 0)
            fcntl.flock(held, fcntl.LOCK_EX)
            word = self.kept / "stop-app/word"
            word.write_text("none\n")
            self.assertEqual(self.run_script("idle").returncode, 0)
            word.unlink()
            os.mkfifo(word)
            self.assertEqual(self.run_script("idle").returncode, 1)
            self.changed_nothing(self.machine(), "A game is being read", "update", TWO)

    def test_the_mark_is_locked_from_the_question_to_the_end(self) -> None:
        self.installed()
        self.newer()
        stub = self.top / "stubs/visudo"
        stub.unlink()
        stub.write_text(
            f"#!{sys.executable} -IS\nimport fcntl, sys\nmark = open({str(self.kept / 'updating')!r})\n"
            "try:\n    fcntl.flock(mark, fcntl.LOCK_SH | fcntl.LOCK_NB)\n"
            f"except BlockingIOError:\n    open({str(self.top / 'marked')!r}, 'w')\n"
        )
        stub.chmod(0o755)
        self.done("update", TWO)
        self.assertTrue((self.top / "marked").exists())
        self.assertEqual((self.kept / "updating").stat().st_mode & 0o777, 0o644)


if __name__ == "__main__":
    unittest.main()
