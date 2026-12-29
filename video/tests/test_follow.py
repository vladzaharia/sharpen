"""What lets a release onto the machine by itself: real git, real signatures, made-up answers."""

from __future__ import annotations

import fcntl
import io
import json
import os
import re
import shutil
import signal
import stat
import subprocess
import sys
import tempfile
import time
import unittest
from collections.abc import Callable
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch

from places.own import follow

SETUP = Path(follow.__file__).with_name("setup.sh")
FILM = "video/places/film.txt"
DAY = 24 * 3600
NOW = 1_800_000_000
# Answers what the test has laid down for the host, and writes its words down.
CURL = """#!/bin/sh
printf '%s\\n' "$*" >>"$STAND_IN/asked"
for word; do address=$word; done
case $address in
https://sharpen.here/health) cat "$STAND_IN/health" ;;
https://api.github.com/*) cat "$STAND_IN/runs" ;;
*) exit 7 ;;
esac
"""
# The set-up of each release here: it writes its words down, and whether the mark is locked, then
# answers what the test has laid down. An update it lets through is in place at once.
PROGRAM = """#!/bin/sh
held=no
"$STAND_IN/locked" && held=yes
echo "$1${2:+ }${2:-} ${3:-} $held" >>"$STAND_IN/did"
[ ! -f "$STAND_IN/hangs-$1" ] || {
    trap 'echo back >>"$STAND_IN/did"; exit 1' TERM
    [ ! -f "$STAND_IN/deaf" ] || trap '' TERM
    echo ready >"$STAND_IN/ready"
    while :; do sleep 0.05; done
}
ended=$(cat "$STAND_IN/ends-$1" 2>/dev/null || echo 0)
[ "$1$ended" != update0 ] || echo "$2" >"$HONE_ROOT/opt/hone/live/commit"
exit "$ended"
"""
LOCKED = f"""#!{sys.executable} -IS
import fcntl, os, sys
mark = open(os.environ["HONE_ROOT"] + "/opt/hone/kept/updating")
try:
    fcntl.flock(mark, fcntl.LOCK_SH | fcntl.LOCK_NB)
except BlockingIOError:
    sys.exit(0)
sys.exit(1)
"""


class Clock:
    """Time that passes only while the program sleeps."""

    def __init__(self) -> None:
        self.now = float(NOW)
        self.slept: list[Callable[[], None]] = []  # One of them after each sleep.

    def time(self) -> float:
        return self.now

    monotonic = time

    def strftime(self, _form: str) -> str:
        return "now"

    def sleep(self, seconds: float) -> None:
        self.now += seconds
        time.sleep(0.01)
        if self.slept:
            self.slept.pop(0)()


class MadeUpLine(unittest.TestCase):
    """A repository whose `main` has two releases, the first one installed. No tests of its own."""

    def setUp(self) -> None:
        self.top = Path(tempfile.mkdtemp()).resolve()
        self.addCleanup(shutil.rmtree, self.top, True)
        self.root = self.top / "root"
        self.code = self.top / "code"
        for name in ("ours", "other"):
            words = ["ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-f", str(self.top / name)]
            subprocess.run(words, check=True)
        self.when = NOW - 3600
        self.code.mkdir()
        self.git("init", "-q", "-b", "main")
        program = {"video/places/own/setup.sh": PROGRAM}
        self.commit({FILM: "1", "web/page": "1", "both": "a\nb\nc\n", **program}, key=None)
        self.first = self.release({FILM: "2"})
        self.second = self.release({FILM: "3"})
        self.lay()

    def lay(self) -> None:
        """The machine: the first release installed, the key pinned, the second one live."""
        own = self.root / "opt/hone/kept/follow"
        own.mkdir(parents=True)
        (own / "signers").write_text(self.signer("ours"))
        (self.root / "opt/hone/live").mkdir()
        (self.root / "opt/hone/record").write_text("programs\nlive\nfollow\n")
        stubs = self.top / "stubs"
        stubs.mkdir()
        self.program(stubs / "curl", CURL)
        self.program(stubs / "xcode-select", "#!/bin/sh\n")
        env = {
            "PATH": f"{stubs}:/usr/bin:/bin",
            "HONE_ROOT": str(self.root),
            "HONE_REPO": str(self.code),
            "STAND_IN": str(self.top),
            "HOME": str(self.top / "home"),
        }
        self.clock = Clock()
        for held in (
            patch.dict(os.environ, env),
            patch.object(follow, "ROOT", str(self.root)),
            patch.object(follow, "time", self.clock),
        ):
            held.start()
            self.addCleanup(held.stop)
        self.install(self.first)
        self.live(self.second)

    def program(self, path: Path, text: str) -> None:
        path.write_text(text)
        path.chmod(0o755)

    def signer(self, name: str) -> str:
        return f'hone namespaces="git" {(self.top / f"{name}.pub").read_text()}'

    def git(self, *words: str, given: str | None = None) -> str:
        env = {
            "PATH": "/usr/bin:/bin",
            "HOME": str(self.top),
            "GIT_CONFIG_NOSYSTEM": "1",
            "GIT_CONFIG_GLOBAL": "/dev/null",
            "GIT_AUTHOR_DATE": f"{self.when} +0000",
            "GIT_COMMITTER_DATE": f"{self.when} +0000",
        }
        who = ("-c", "user.name=Somebody", "-c", "user.email=somebody@example.invalid")
        done = subprocess.run(
            ["git", "-C", str(self.code), *who, *words],
            env=env,
            input=given,
            capture_output=True,
            text=True,
            check=True,
        )
        return done.stdout.strip()

    def head(self) -> str:
        return self.git("rev-parse", "HEAD")

    def sign(self, key: str | None) -> tuple[str, ...]:
        if not key:
            return ("--no-gpg-sign",)
        return ("--gpg-sign",)

    def with_key(self, key: str | None) -> tuple[str, ...]:
        return ("-c", "gpg.format=ssh", "-c", f"user.signingkey={self.top / (key or 'ours')}")

    def commit(self, files: dict[str, str], key: str | None = "ours") -> str:
        for name, text in files.items():
            path = self.code / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(text)
        self.git("add", "-A")
        self.git(*self.with_key(key), "commit", "-q", "-m", "work", *self.sign(key))
        return self.head()

    def merge(self, branch: str, key: str | None = None) -> str:
        """As GitHub does it for a request: a merge of two, without a signature of ours."""
        self.git(
            *self.with_key(key), "merge", "-q", "--no-ff", "-m", "merge", branch, *self.sign(key)
        )
        return self.head()

    def release(self, files: dict[str, str], key: str | None = "ours") -> str:
        self.when += 60
        self.git("checkout", "-q", "-B", "work", "main")
        self.commit(files, key)
        self.git("checkout", "-q", "main")
        return self.merge("work")

    def made(self, tree: str, *parents: str) -> str:
        """A commit without a signature on `main`, with whatever tree."""
        words = [word for parent in parents for word in ("-p", parent)]
        commit = self.git("commit-tree", tree, *words, "-m", "made")
        self.git("update-ref", "refs/heads/main", commit)
        self.git("checkout", "-q", "-f", "main")
        return commit

    def install(self, commit: str) -> None:
        (self.root / "opt/hone/live/commit").write_text(commit + "\n")

    def health(self, text: str) -> None:
        (self.top / "health").write_text(text)

    def run_of(self, commit: str, **changes: object) -> dict[str, object]:
        return {
            "path": ".github/workflows/deploy.yml",
            "event": "push",
            "head_branch": "main",
            "head_sha": commit,
            "status": "completed",
            "conclusion": "success",
        } | changes

    def runs(self, *runs: dict[str, object]) -> None:
        said = {"total_count": len(runs), "workflow_runs": runs}
        (self.top / "runs").write_text(json.dumps(said))

    def live(self, commit: str) -> None:
        self.health(json.dumps({"status": "ok", "commit": commit}))
        self.runs(self.run_of(commit))

    def refused(self, why: str) -> None:
        with self.assertRaisesRegex(follow.Later, why):
            follow.judge()

    def not_ours(self, commit: str) -> None:
        with self.assertRaises(follow.NotOurs) as found:
            follow.judge()
        self.assertEqual(str(found.exception), commit)

    def asked(self) -> str:
        path = self.top / "asked"
        return path.read_text() if path.exists() else ""


@unittest.skipUnless(sys.platform == "darwin" and os.getuid() != 0, "A Mac's script, not as root")
class JudgeTests(MadeUpLine):
    def test_a_release_that_holds_is_named(self) -> None:
        self.assertEqual(follow.judge(), self.second)
        health, runs = self.asked().splitlines()
        self.assertTrue(health.endswith(" https://sharpen.here/health"))
        self.assertIn(f"event=push&branch=main&head_sha={self.second}", runs)
        for words in (health, runs):
            self.assertIn("-q --silent --fail --proto =https --max-redirs 0 --max-time ", words)

    def test_several_releases_at_once_and_a_branch_that_took_main_in(self) -> None:
        self.git("checkout", "-q", "-b", "long", self.first)
        self.commit({"video/teach/new": "1"})
        self.merge("main", key="ours")
        self.git("checkout", "-q", "main")
        third = self.merge("long")
        self.live(third)
        self.assertEqual(follow.judge(), third)

    def test_nothing_to_do_asks_no_one_else(self) -> None:
        self.live(self.first)
        self.assertIsNone(follow.judge())
        self.assertNotIn("api.github.com", self.asked())
        self.assertFalse((self.root / "opt/hone/kept/follow/repo").exists())

    def test_a_release_of_the_web_alone_is_nothing_to_do(self) -> None:
        self.install(self.second)
        self.live(self.release({"web/page": "2"}))
        self.assertIsNone(follow.judge())
        self.assertNotIn("api.github.com", self.asked())

    def test_an_answer_that_is_not_one_commit(self) -> None:
        good = json.dumps({"commit": self.second})
        for said in (
            "",
            "<html>",
            "[]",
            "{}",
            json.dumps({"commit": None}),
            json.dumps({"commit": self.second[:39]}),
            json.dumps({"commit": self.second + "\n"}),
            json.dumps({"commit": self.second.upper()}),
            json.dumps({"commit": "--upload-pack=/bin/sh"}),
            good + " " * 4096,
        ):
            with self.subTest(said=said[:60]):
                self.health(said)
                with self.assertRaises(follow.Rubbish):
                    follow.judge()

    def test_an_endless_answer_is_read_no_further(self) -> None:
        self.program(self.top / "stubs/curl", "#!/bin/sh\nexec yes\n")
        self.refused("too long")

    def test_no_answer(self) -> None:
        self.program(self.top / "stubs/curl", "#!/bin/sh\nexit 28\n")
        self.refused("no answer")

    def test_a_commit_beside_main(self) -> None:
        self.git("checkout", "-q", "-b", "beside", "main")
        beside = self.commit({FILM: "beside"})
        self.git("checkout", "-q", "main")
        self.live(beside)
        self.refused("not on main")
        # Once merged it is an ancestor of `main`, and still never was `main` itself.
        self.merge("beside")
        self.live(beside)
        self.refused("not on main")

    def test_an_older_commit(self) -> None:
        self.install(self.second)
        self.live(self.first)
        self.refused("not newer")

    def test_what_is_installed_has_to_have_been_main_itself(self) -> None:
        self.install(self.git("rev-parse", f"{self.second}^2"))
        self.live(self.release({FILM: "4"}))
        self.refused("not newer")

    def test_a_commit_without_a_signature_or_by_another_key(self) -> None:
        for key in (None, "other"):
            with self.subTest(key=key):
                merged = self.release({FILM: f"by {key}"}, key)
                self.live(merged)
                self.not_ours(self.git("rev-parse", f"{merged}^2"))
                self.install(merged)

    def test_a_commit_of_nobodys_below_a_signed_merge(self) -> None:
        """Unsigned code on `main` that one of us took in, with `main` set back afterwards."""
        self.git("checkout", "-q", "main")
        planted = self.commit({"video/teach/planted": "1"}, key=None)
        self.git("checkout", "-q", "-b", "taken", self.second)
        self.commit({"web/page": "3"})
        self.merge(planted, key="ours")
        self.git("checkout", "-q", "main")
        self.git("reset", "-q", "--hard", self.second)
        self.live(self.merge("taken"))
        self.not_ours(planted)

    def test_a_tree_that_is_not_the_merges(self) -> None:
        self.git("checkout", "-q", "-b", "side", "main")
        side = self.commit({"web/page": "4"})
        self.git("checkout", "-q", "main")
        (self.code / FILM).write_text("planted")
        self.git("add", "-A")
        made = self.made(self.git("write-tree"), self.second, side)
        self.live(made)
        self.not_ours(made)

    def conflict(self) -> tuple[str, str, str]:
        """Two signed ones that change one line, and the tree git prints for them all the same."""
        self.git("checkout", "-q", "-b", "side", "main")
        side = self.commit({"both": "a\nside\nc\n", FILM: "side"})
        self.git("checkout", "-q", "main")
        top = self.commit({"both": "a\nmain\nc\n"})
        with self.assertRaises(subprocess.CalledProcessError) as found:
            self.git("merge-tree", "--write-tree", top, side)
        self.assertEqual(found.exception.returncode, 1)
        return top, side, found.exception.stdout.split("\n")[0]

    def test_the_tree_of_a_conflict(self) -> None:
        top, side, tree = self.conflict()
        made = self.made(tree, top, side)
        self.live(made)
        self.not_ours(made)

    def test_no_setting_from_elsewhere_makes_a_conflict_clean(self) -> None:
        top, side, _ = self.conflict()
        self.git("-c", "core.attributesFile=/dev/null", "checkout", "-q", "main")
        (self.top / "attributes").write_text("* merge=union\n")
        words = ("-c", f"core.attributesFile={self.top / 'attributes'}")
        tree = self.git(*words, "merge-tree", "--write-tree", top, side).split("\n")[0]
        made = self.made(tree, top, side)
        self.live(made)
        for place in ("home/.config/git", "config/git"):
            (self.top / place).mkdir(parents=True)
            shutil.copy(self.top / "attributes", self.top / place / "attributes")
        env = {
            "XDG_CONFIG_HOME": str(self.top / "config"),
            "GIT_CONFIG_COUNT": "1",
            "GIT_CONFIG_KEY_0": "merge.default",
            "GIT_CONFIG_VALUE_0": "union",
        }
        with patch.dict(os.environ, env):
            self.not_ours(made)

    def test_another_kind_of_signature_asks_no_program(self) -> None:
        self.program(
            self.top / "stubs/gpg",
            '#!/bin/sh\ntouch "$STAND_IN/gpg-asked"\n'
            'echo "[GNUPG:] GOODSIG 1 Somebody"\necho "[GNUPG:] VALIDSIG 1"\n'
            'echo "[GNUPG:] TRUST_ULTIMATE"\n',
        )
        plain = self.git("cat-file", "commit", self.commit({FILM: "4"}, key=None))
        head, text = plain.split("\n\n", 1)
        header = "gpgsig -----BEGIN PGP SIGNATURE-----\n \n abcd\n -----END PGP SIGNATURE-----"
        given = f"{head}\n{header}\n\n{text}\n"
        made = self.git("hash-object", "-t", "commit", "-w", "--stdin", given=given)
        self.git("reset", "-q", "--hard", self.second)
        live = self.merge(made)
        self.live(live)
        self.not_ours(made)
        self.assertFalse((self.top / "gpg-asked").exists())

    def test_a_signed_one_we_gave_up_long_ago(self) -> None:
        self.git("checkout", "-q", "-b", "given-up", self.first)
        now = self.when
        self.when = NOW - 31 * DAY
        old = self.commit({FILM: "given up"})
        self.when = now
        self.git("checkout", "-q", "main")
        self.git("merge", "-q", "--no-ff", "-X", "theirs", "-m", "merge", "given-up")
        self.git("reset", "-q", "--hard", self.second)
        self.commit({FILM: "2"})  # So that the old one goes in cleanly.
        self.live(self.merge("given-up"))
        self.not_ours(old)

    def test_the_date_of_a_merge_moves_no_limit(self) -> None:
        """Whoever made a merge without a signature wrote its date too."""
        for far in (NOW - 10_000 * DAY, NOW + 10_000 * DAY):
            with self.subTest(far):
                self.git("checkout", "-q", "-B", "work", "main")
                self.commit({FILM: f"good {far}"})
                self.git("checkout", "-q", "main")
                now, self.when = self.when, far
                merged = self.merge("work")
                self.install(merged)
                self.when = NOW - 200 * DAY
                self.git("checkout", "-q", "-B", "given-up", merged)
                old = self.commit({FILM: f"given up {far}"})
                self.git("checkout", "-q", "main")
                self.when = now
                self.live(self.merge("given-up"))
                self.not_ours(old)
                self.git("reset", "-q", "--hard", merged)
                fresh = self.release({FILM: f"fresh {far}"})
                self.live(fresh)
                self.assertEqual(follow.judge(), fresh)

    def test_merges_with_old_dates_hide_no_newer_commit(self) -> None:
        """Git walks by date: it comes to what lies under such a merge last."""
        now, long_ago = self.when, NOW - 200 * DAY
        self.git("checkout", "-q", "-b", "long-ago", self.first)
        self.when = long_ago
        old = self.commit({"web/old": "1"})
        self.git("checkout", "-q", "main")
        self.when = now
        known = self.merge("long-ago")
        self.when = NOW - 10_000 * DAY
        tree = self.git("rev-parse", f"{known}^{{tree}}")
        hiding = self.made(tree, self.made(tree, known, old), old)
        self.install(hiding)
        self.when = long_ago
        self.git("checkout", "-q", "-B", "given-up", hiding)
        given_up = self.commit({FILM: "given up"})
        self.git("checkout", "-q", "main")
        self.when = now
        self.live(self.merge("given-up"))
        self.not_ours(given_up)

    def test_the_limit_counts_from_the_newest_commit_that_is_no_merge(self) -> None:
        newest = self.when
        self.when = newest + 20 * DAY
        installed = self.made(f"{self.second}^{{tree}}", self.second, self.first)
        self.install(installed)
        for days, taken in ((29, True), (31, False)):
            with self.subTest(days):
                self.git("checkout", "-q", "-B", "given-up", installed)
                self.when = newest - days * DAY
                old = self.commit({FILM: f"{days} days"})
                self.git("checkout", "-q", "main")
                self.git("reset", "-q", "--hard", installed)
                self.when = newest + 20 * DAY
                live = self.merge("given-up")
                self.live(live)
                if taken:
                    self.assertEqual(follow.judge(), live)
                else:
                    self.not_ours(old)

    def test_one_of_ours_with_a_date_ahead_refuses_no_later_one(self) -> None:
        now, self.when = self.when, NOW + 400 * DAY
        ahead = self.release({FILM: "a wrong clock"})
        self.live(ahead)
        self.assertEqual(follow.judge(), ahead)
        self.install(ahead)
        self.when = now
        fresh = self.release({FILM: "fresh"})
        self.live(fresh)
        # Also on a machine that was off for long.
        for days in (0, 60):
            with self.subTest(days):
                self.clock.now = NOW + days * DAY
                self.assertEqual(follow.judge(), fresh)
        self.install(fresh)
        self.git("checkout", "-q", "-B", "given-up", fresh)
        self.when = NOW - 31 * DAY
        old = self.commit({FILM: "given up"})
        self.git("checkout", "-q", "main")
        self.live(self.merge("given-up"))
        self.not_ours(old)

    def test_a_wrong_clock_of_the_machine_refuses_no_release(self) -> None:
        for days in (-3, 10_000):
            with self.subTest(days):
                self.git("checkout", "-q", "main")
                self.when = NOW - 5 * DAY
                self.install(self.release({FILM: f"installed {days}"}))
                self.when = NOW
                live = self.release({FILM: f"live {days}"})
                self.live(live)
                self.clock.now = NOW + days * DAY
                self.assertEqual(follow.judge(), live)

    def test_a_clock_behind_all_there_is_gives_no_answer(self) -> None:
        self.clock.now = 0.0
        self.refused("clock")

    def test_the_checks_have_to_have_passed(self) -> None:
        red = {"conclusion": "failure"}
        for name, runs in (
            ("red", [self.run_of(self.second, **red)]),
            ("cancelled", [self.run_of(self.second, conclusion="cancelled")]),
            ("running", [self.run_of(self.second, status="in_progress", conclusion=None)]),
            ("missing", []),
        ):
            with self.subTest(name):
                self.runs(*runs)
                self.refused("its checks have not passed")

    def test_a_green_run_of_something_else(self) -> None:
        for change in (
            {"event": "workflow_dispatch"},  # A rollback by hand, over a red run of a push.
            {"path": ".github/workflows/check.yml"},
            {"head_branch": "other"},
            {"head_sha": self.first},
        ):
            with self.subTest(change):
                self.runs(self.run_of(self.second, **change))
                self.refused("other runs")

    def test_rubbish_from_github(self) -> None:
        for said in ("", "[]", "{}", '{"workflow_runs": {}}', '{"workflow_runs": [1]}'):
            with self.subTest(said):
                (self.top / "runs").write_text(said)
                with self.assertRaises(follow.Rubbish):
                    follow.judge()

    def test_an_untried_one_judges_nothing(self) -> None:
        (self.root / "opt/hone/record").write_text(f"untried:{self.first}\n")
        self.refused("not passed its trial")
        self.assertEqual(self.asked(), "")

    def test_a_broken_repository_is_made_anew(self) -> None:
        self.assertEqual(follow.judge(), self.second)
        shutil.rmtree(self.root / "opt/hone/kept/follow/repo/objects")
        self.refused("git")
        self.assertEqual(follow.judge(), self.second)

    def test_a_repository_that_has_grown_too_large_is_made_anew(self) -> None:
        follow.fetch()
        old = self.root / "opt/hone/kept/follow/repo/old"
        old.write_text("x")
        follow.fetch()
        self.assertTrue(old.exists())
        with patch.object(follow, "REPO_ROOM", 1000):
            follow.fetch()
        self.assertFalse(old.exists())
        self.assertEqual(follow.judge(), self.second)

    def test_a_silent_server_ends_the_fetch_by_itself(self) -> None:
        with patch.object(follow.subprocess, "run", wraps=follow.subprocess.run) as ran:
            follow.fetch()
        (words,) = [call.args[0] for call in ran.call_args_list if "fetch" in call.args[0]]
        self.assertIn("-c http.lowSpeedLimit=1 -c http.lowSpeedTime=60", " ".join(words))

    def test_the_folders_are_the_ones_the_set_up_packs(self) -> None:
        packs = re.search(r'source\.tar" "\$1" (.*?)\n    tar ', SETUP.read_text(), re.DOTALL)
        assert packs
        self.assertEqual(packs[1].replace("\\\n", " ").split(), list(follow.PACKED))

    def test_a_made_up_root_is_refused_for_root(self) -> None:
        code = (
            "import os, runpy, sys\nos.getuid = lambda: 0\n"
            f"runpy.run_path({follow.__file__!r}, run_name='follow')\n"
        )
        env = {"HONE_ROOT": str(self.root)}
        done = subprocess.run(
            [sys.executable, "-I", "-c", code], env=env, capture_output=True, text=True, check=False
        )
        self.assertEqual(done.returncode, 1)
        self.assertIn("refused for root", done.stderr)


@unittest.skipUnless(sys.platform == "darwin" and os.getuid() != 0, "A Mac's script, not as root")
class PinTests(MadeUpLine):
    def said(self, *words: str) -> tuple[int, str]:
        with redirect_stdout(io.StringIO()) as out:
            status = follow.main(list(words))
        return status, out.getvalue().strip()

    def test_a_pin_holds_for_what_is_installed_or_is_refused(self) -> None:
        new = self.root / "opt/hone/kept/follow/signers.new"
        new.write_text(self.signer("ours"))
        self.assertEqual(self.said("holds"), (0, ""))
        new.write_text(self.signer("other"))
        self.assertEqual(self.said("holds")[0], follow.NOT_OURS)

    def test_a_merge_that_brings_no_commit_proves_no_key(self) -> None:
        tree = self.git("rev-parse", f"{self.second}^{{tree}}")
        empty = self.made(tree, self.second, self.first)
        self.install(empty)
        new = self.root / "opt/hone/kept/follow/signers.new"
        for name in ("other", "ours"):
            new.write_text(self.signer(name))
            status, said = self.said("holds")
            self.assertEqual(status, follow.LATER)
            self.assertIn("no signed commit", said)
        # The trial of a new updater goes back to one that brought some.
        self.live(empty)
        self.assertEqual(self.said("try"), (0, "nothing to do"))
        with patch.object(follow, "signed", return_value=True):
            self.assertEqual(self.said("try")[0], 1)

    def test_a_program_that_never_ends_is_no_fault_of_the_updater(self) -> None:
        follow.fetch()  # What does end has its usual time for it.
        with patch.object(follow, "ASK_LIMIT", 0.3):
            self.program(self.top / "stubs/ssh-keygen", "#!/bin/sh\nexec sleep 100\n")
            self.assertEqual(self.said("try")[0], follow.LATER)
            shutil.rmtree(self.root / "opt/hone/kept/follow/repo")
            self.program(self.top / "stubs/xcode-select", "#!/bin/sh\nexec sleep 100\n")
            self.assertEqual(self.said("try")[0], follow.LATER)

    def test_a_new_updater_names_what_it_would_do(self) -> None:
        for words in (("try",), ("try", "followed")):
            self.assertEqual(self.said(*words), (0, f"would install {self.second}"))
        # The run that has just put it live may not be over.
        self.runs(self.run_of(self.second, status="in_progress", conclusion=None))
        self.assertEqual(self.said("try", "followed")[0], 0)

    def test_a_new_updater_that_takes_another_key_is_refused(self) -> None:
        with patch.object(follow, "signed", return_value=True):
            self.assertEqual(self.said("try")[0], 1)

    def test_a_new_updater_that_knows_no_key_is_refused(self) -> None:
        with patch.object(follow, "signed", return_value=False):
            self.assertEqual(self.said("try")[0], 1)
            self.assertEqual(self.said("try", "followed")[0], follow.NOT_OURS)

    def test_a_new_updater_that_does_not_understand_the_app_is_refused(self) -> None:
        self.health("{}")
        self.assertEqual(self.said("try")[0], 1)
        self.program(self.top / "stubs/curl", "#!/bin/sh\nexit 28\n")
        self.assertEqual(self.said("try")[0], follow.LATER)

    def test_a_person_may_install_what_is_not_ours(self) -> None:
        merged = self.release({FILM: "4"}, key=None)
        self.live(merged)
        self.assertEqual(self.said("try", "followed")[0], follow.NOT_OURS)
        status, said = self.said("try")
        self.assertEqual(status, 0)
        self.assertIn("not ours", said)


@unittest.skipUnless(sys.platform == "darwin" and os.getuid() != 0, "A Mac's script, not as root")
class RunTests(MadeUpLine):
    def setUp(self) -> None:
        super().setUp()
        kept = self.root / "opt/hone/kept"
        (kept / "stop-here").mkdir()
        (kept / "follow/programs").mkdir()
        (kept / "follow/programs/setup.sh").write_text(PROGRAM)
        self.said = kept / "follow/said"
        self.clear = kept / "follow/clear"
        self.stop = kept / "stop-here/word"
        self.program(self.top / "locked", LOCKED)
        held = patch.object(follow.signal, "signal")
        held.start()
        self.addCleanup(held.stop)

    def follows(self, status: int = 0) -> str:
        with redirect_stdout(io.StringIO()) as out:
            self.assertEqual(follow.main([]), status, out.getvalue())
        return out.getvalue()

    def did(self) -> list[str]:
        path = self.top / "did"
        done = path.read_text().splitlines() if path.exists() else []
        path.unlink(missing_ok=True)
        return done

    def ends(self, word: str, status: int) -> None:
        (self.top / f"ends-{word}").write_text(str(status))

    def says(self, word: str, commit: str, tries: int, fault: str = "none") -> None:
        if word in (*follow.FAULTS.values(), follow.FOREIGN):
            fault = word
        said = self.said.read_text()
        self.assertRegex(said, rf"^{word} {commit} [0-9]+ {tries} {fault}\n$")

    def cleared(self) -> int | None:
        """When all was well the last time, by what the courier reads."""
        return int(self.clear.read_text()) if self.clear.exists() else None

    def nothing(self) -> None:
        self.follows()
        self.assertEqual([line for line in self.did() if line.startswith("update")], [])

    def test_the_release_is_installed_while_nothing_new_is_taken(self) -> None:
        self.follows()
        self.assertEqual(self.did(), ["idle  yes", f"update {self.second} followed yes"])
        self.assertFalse(self.locked())
        self.says("updated", self.second, 0)
        self.assertEqual(self.said.stat().st_mode & 0o777, 0o644)
        self.clock.now += 2 * 3600
        self.assertEqual(self.follows(), "")

    def test_many_merges_together_take_no_longer_than_one_limit(self) -> None:
        git, looked = follow.git, []

        def slow(*words: str, **how: object) -> tuple[int, bytes]:
            if words[0] == "merge-tree":
                looked.append(how.get("limit", follow.GIT_LIMIT))
                self.clock.now += 100
            return git(*words, **how)

        # The last thing it would come to is a commit that nobody signed.
        self.git("checkout", "-q", "-B", "work", self.second)
        self.commit({FILM: "nobody's"}, key=None)
        self.git("checkout", "-q", "main")
        tip = self.merge("work")
        tree = f"{tip}^{{tree}}"
        for _ in range(12):
            tip = self.made(tree, tip, self.first)
        self.live(tip)
        with patch.object(follow, "git", slow):
            self.assertIn("took too long", self.follows(follow.LATER))
        self.assertEqual(looked, [600, 500, 400, 300, 200, 100])
        self.assertFalse(self.said.exists())
        self.assertIsNone(self.cleared())
        self.assertEqual(self.did(), [])

    def locked(self) -> bool:
        with (self.root / "opt/hone/kept/updating").open() as mark:
            try:
                fcntl.flock(mark, fcntl.LOCK_SH | fcntl.LOCK_NB)
            except BlockingIOError:
                return True
        return False

    def test_a_release_of_the_web_alone_does_nothing_and_says_nothing(self) -> None:
        self.install(self.second)
        self.live(self.release({"web/page": "2"}))
        self.assertEqual(self.follows(), "")
        self.assertEqual(self.did(), [])
        self.assertFalse(self.said.exists())

    def test_no_clear_yes_says_so_and_keeps_what_was_said(self) -> None:
        self.said.write_text(f"walls {self.first} {NOW - DAY} 1 walls\n")
        self.runs()
        self.assertIn("its checks have not passed", self.follows(follow.LATER))
        self.says("walls", self.first, 1)
        self.assertEqual(self.did(), [])

    def test_a_film_is_read_to_its_end_and_the_newest_release_is_taken(self) -> None:
        self.ends("idle", 1)
        third = self.release({FILM: "4"})
        self.clock.slept = [lambda: self.live(third), lambda: self.ends("idle", 0)]
        self.follows()
        self.assertEqual(self.did(), ["idle  yes"] * 3 + [f"update {third} followed yes"])

    def test_a_film_that_never_ends_and_a_mark_that_is_never_free_hold_it_twelve_hours(
        self,
    ) -> None:
        with (self.root / "opt/hone/kept/updating").open("a") as taken:
            fcntl.flock(taken, fcntl.LOCK_SH)
            self.follows()
        self.assertEqual(self.did(), [f"update {self.second} followed no"])
        self.assertAlmostEqual(self.clock.now - NOW, 12 * 3600, delta=120)

        self.live(self.release({FILM: "4"}))
        self.ends("idle", 1)
        self.clock.now = NOW + 14 * 3600
        with patch.object(follow, "MINUTE", 3600):  # Fewer questions.
            self.follows()
        self.assertEqual(self.did()[-1].split()[0], "update")

    def test_a_question_without_an_answer_is_a_film_under_way(self) -> None:
        (self.top / "hangs-idle").touch()
        with patch.object(follow, "MINUTE", 0.5):
            self.assertTrue(follow.under_way())

    def test_stop_hone_holds_it(self) -> None:
        for text in ("none\n", "", "something\n"):
            with self.subTest(text):
                self.stop.write_text(text)
                self.nothing()
        self.stop.unlink()
        self.stop.symlink_to(self.root / "opt/hone/live/commit")
        self.nothing()
        self.stop.unlink()
        os.mkfifo(self.stop)
        self.nothing()
        self.stop.unlink()
        self.assertFalse(self.said.exists())
        self.stop.write_text("games\n")
        self.follows()
        self.says("updated", self.second, 0)

    def test_stop_hone_while_it_waits(self) -> None:
        self.ends("idle", 1)
        self.clock.slept = [lambda: None, lambda: self.stop.write_text("none\n") and None]
        self.nothing()
        self.assertLess(self.clock.now - NOW, 600)
        self.assertFalse(self.said.exists())
        self.assertFalse(self.locked())

    def broken_off(self, by: Callable[[], None]) -> None:
        (self.top / "hangs-update").touch()

        def ready() -> None:
            if (self.top / "ready").exists():
                by()
            else:
                self.clock.slept = [ready]

        self.clock.slept = [ready]

    def test_stop_hone_and_too_long_a_time_break_an_update_off(self) -> None:
        def later() -> None:
            self.clock.now += follow.UPDATE_LIMIT

        stop = lambda: self.stop.write_text("none\n") and None
        for by, longest, word, tries in (
            (stop, 600, "waits", 0),
            (later, follow.UPDATE_LIMIT + 600, "failed", 1),
        ):
            began = self.clock.now
            self.broken_off(by)
            self.follows()
            self.assertLess(self.clock.now - began, longest)
            self.assertEqual(self.did()[-1], "back")
            self.says(word, self.second, tries)
            self.stop.unlink(missing_ok=True)
            (self.top / "ready").unlink()
            self.clock.now += 2 * 3600

    def test_an_update_that_does_not_end_is_killed(self) -> None:
        (self.top / "deaf").touch()
        self.broken_off(lambda: self.stop.write_text("none\n") and None)
        with patch.object(follow, "BACK_LIMIT", 0.3):
            self.follows()
        self.assertNotIn("back", self.did())
        self.says("waits", self.second, 0)

    def test_the_end_of_the_updater_ends_its_update_first(self) -> None:
        def ended() -> None:
            told, does = follow.signal.signal.call_args_list[0].args
            self.assertEqual(told, signal.SIGTERM)
            self.says("begun", self.second, 0)
            does()

        self.broken_off(ended)
        with redirect_stdout(io.StringIO()), self.assertRaises(SystemExit):
            follow.main([])
        self.assertEqual(self.did()[-1], "back")
        self.says("begun", self.second, 0)

    def test_a_release_whose_walls_do_not_hold_is_tried_once_more_and_then_left(self) -> None:
        for status, word in follow.FAULTS.items():
            with self.subTest(word):
                self.ends("update", status)
                self.follows()
                self.says(word, self.second, 1)
                self.clock.now += 3500
                self.did()
                self.nothing()
                self.clock.now += 200
                self.follows()
                self.says(word, self.second, 2)
                self.did()
                self.clock.now += 30 * DAY
                self.nothing()
                self.said.unlink()

    def test_only_a_release_that_changes_something_here_is_a_new_try(self) -> None:
        self.said.write_text(f"walls {self.second} {NOW - DAY} 2 walls\n")
        self.live(self.release({"web/page": "2"}))
        self.nothing()
        self.says("walls", self.second, 2)
        third = self.release({FILM: "4"})
        self.live(third)
        self.follows()
        self.says("updated", third, 0)

    def test_another_end_is_tried_each_hour_and_keeps_the_count(self) -> None:
        self.said.write_text(f"walls {self.second} {NOW - DAY} 1 walls\n")
        self.ends("update", 1)
        for _ in range(4):
            self.did()
            self.follows()
            self.assertIn("update", self.did()[-1])
            self.says("waits", self.second, 1, "walls")
            self.nothing()
            self.clock.now += 3700
        self.ends("update", 110)
        self.follows()
        self.says("walls", self.second, 2)

    def test_a_failed_safety_check_stays_said_behind_another_end(self) -> None:
        for status, word in ((1, "waits"), (follow.FAILED, "failed")):
            with self.subTest(word):
                self.said.write_text(f"walls {self.second} {NOW - DAY} 1 walls\n")
                self.ends("update", status)
                self.follows()
                self.assertRegex(self.said.read_text(), rf"^{word} .* walls\n$")
        # The next release starts without it.
        third = self.release({FILM: "4"})
        self.live(third)
        self.ends("update", 1)
        self.clock.now += 2 * 3600
        self.follows()
        self.says("waits", third, 0)

    def test_only_a_clear_end_is_written_down(self) -> None:
        self.runs()
        self.follows(follow.LATER)
        self.assertIsNone(self.cleared())
        self.live(self.second)
        for status in (1, *follow.FAULTS):
            self.ends("update", status)
            self.follows()
            self.assertIsNone(self.cleared())
            self.clock.now += 2 * 3600
            self.said.unlink()
        self.ends("update", 0)
        self.follows()
        self.assertEqual(self.cleared(), self.clock.now)
        self.assertEqual(self.clear.stat().st_mode & 0o777, 0o644)
        # Nothing to do is one too, and what cannot be told is none.
        began = self.clock.now
        self.clock.now += DAY
        self.follows()
        self.assertEqual(self.cleared(), began + DAY)
        self.clock.now += DAY
        self.health("{}")
        self.follows(1)
        self.live(self.release({FILM: "4"}, key=None))
        self.follows()
        self.assertEqual(self.cleared(), began + DAY)

    def test_the_log_keeps_its_last_part(self) -> None:
        log = self.root / "var/log/hone-courier/follow.log"
        self.follows()
        self.assertFalse(log.exists())
        log.parent.mkdir(parents=True)
        log.write_text("short\n")
        with patch.multiple(follow, LOG_ROOM=100, LOG_KEPT=30), log.open("a") as launchd:
            self.follows()
            self.assertEqual(log.read_text(), "short\n")
            launchd.write("".join(f"line {n}\n" for n in range(100)))
            launchd.flush()
            self.follows()
            self.assertEqual(log.read_text(), "line 97\nline 98\nline 99\n")
            launchd.write("the next\n")
        self.assertTrue(log.read_text().endswith("line 99\nthe next\n"))

    def test_a_try_that_was_never_closed_has_failed(self) -> None:
        self.said.write_text(f"begun {self.second} {NOW - DAY} 0 none\n")
        self.nothing()
        self.says("failed", self.second, 1)
        self.clock.now += 3500
        self.nothing()
        self.clock.now += 200
        self.follows()
        self.says("updated", self.second, 0)

    def test_a_release_that_takes_the_machine_down_twice_is_left_alone(self) -> None:
        start = subprocess.Popen

        def power_cut(words: list[str], **how: object) -> object:
            if "update" not in words:
                return start(words, **how)
            self.says("begun", self.second, tries, "failed" if tries else "none")
            raise KeyboardInterrupt

        for tries in range(2):
            with (
                patch.object(follow.subprocess, "Popen", power_cut),
                redirect_stdout(io.StringIO()),
                self.assertRaises(KeyboardInterrupt),
            ):
                follow.main([])
            self.nothing()
            self.says("failed", self.second, tries + 1)
            self.clock.now += 3700
        self.clock.now += 30 * DAY
        self.nothing()
        self.says("failed", self.second, 2)

    def test_a_try_that_was_never_closed_counts_without_an_answer_and_while_stopped(self) -> None:
        self.runs()
        self.stop.write_text("none\n")
        self.said.write_text(f"begun {self.second} {NOW - DAY} 1 failed\n")
        self.follows(follow.LATER)
        self.says("failed", self.second, 2)

    def test_a_try_whose_last_word_alone_is_missing_has_succeeded(self) -> None:
        self.said.write_text(f"begun {self.second} {NOW - DAY} 1 failed\n")
        self.install(self.second)
        self.assertIn("updated", self.follows())
        self.says("updated", self.second, 0)

    def test_a_try_is_on_the_disk_before_it_begins(self) -> None:
        order: list[str] = []
        write, start = follow.fcntl.fcntl, subprocess.Popen

        def flushed(file: int, does: int, *more: int) -> object:
            if does == fcntl.F_FULLFSYNC:
                kind = "folder" if stat.S_ISDIR(os.fstat(file).st_mode) else "line"
                order.append(kind)
            return write(file, does, *more)

        def begins(words: list[str], **how: object) -> object:
            if "update" in words:
                order.append("update")
            return start(words, **how)

        with (
            patch.object(follow.fcntl, "fcntl", flushed),
            patch.object(follow.subprocess, "Popen", begins),
        ):
            self.follows()
        self.assertEqual(order, ["line", "folder", "update"] + ["line", "folder"] * 2)

    def test_a_try_that_cannot_be_written_down_does_not_begin(self) -> None:
        self.said.with_name("said.new").mkdir()
        with redirect_stdout(io.StringIO()), self.assertRaises(OSError):
            follow.main([])
        self.assertEqual(self.did(), ["idle  yes"])

    def test_an_update_that_cannot_be_read_is_no_try(self) -> None:
        asks = follow.git

        def git(*words: str, **how: object) -> tuple[int, bytes]:
            return (1, b"") if words[-1].endswith("own/setup.sh") else asks(*words, **how)

        with patch.object(follow, "git", git):
            self.assertIn("git show failed", self.follows(follow.LATER))
        self.assertFalse(self.said.exists())

    def test_a_time_ahead_and_rubbish_hold_nothing_up(self) -> None:
        for said in (f"waits {self.second} {NOW + DAY} 0 none\n", "rubbish\n", "x y z 1\n", ""):
            with self.subTest(said):
                self.install(self.first)
                self.said.write_text(said)
                self.follows()
                self.says("updated", self.second, 0)

    def test_what_is_not_ours_is_said_once_and_waits_for_somebody(self) -> None:
        merged = self.release({FILM: "4"}, key=None)
        self.live(merged)
        self.assertIn("foreign", self.follows())
        self.says("foreign", self.git("rev-parse", f"{merged}^2"), 0)
        self.assertEqual(self.follows(), "")
        self.assertEqual(self.did(), [])
        self.install(merged)
        self.follows()
        self.assertFalse(self.said.exists())

    def test_no_other_account_can_hold_the_repository(self) -> None:
        self.follows()
        lock = self.root / "opt/hone/kept/follow/repo.lock"
        self.assertEqual(lock.stat().st_mode & 0o777, 0o600)

    def test_a_repository_that_is_never_free_is_not_waited_for_for_ever(self) -> None:
        with (self.root / "opt/hone/kept/follow/repo.lock").open("a") as taken:
            fcntl.flock(taken, fcntl.LOCK_EX)
            self.assertIn("in use", self.follows(follow.LATER))
        self.assertLess(self.clock.now - NOW, 3600)
        self.assertEqual(self.did(), [])
        with (self.root / "opt/hone/kept/follow/repo.lock").open("a") as taken:
            fcntl.flock(taken, fcntl.LOCK_EX)
            self.clock.slept = [lambda: fcntl.flock(taken, fcntl.LOCK_UN)]
            self.follows()
        self.says("updated", self.second, 0)

    def test_a_disk_that_is_nearly_full(self) -> None:
        full = shutil._ntuple_diskusage(10**12, 10**12, 10**9)
        with patch.object(follow.shutil, "disk_usage", return_value=full):
            self.assertIn("too little free disk", self.follows(follow.LATER))
        self.assertEqual(self.did(), [])
        self.assertFalse((self.root / "opt/hone/kept/follow/repo").exists())

    def test_a_disk_with_room_to_fetch_and_none_to_build(self) -> None:
        full = shutil._ntuple_diskusage(10**12, 10**12, follow.BUILD_ROOM - 1)
        with patch.object(follow.shutil, "disk_usage", return_value=full):
            self.assertIn("too little free disk", self.follows(follow.LATER))
        self.assertEqual(self.did(), ["idle  yes"])
        self.assertFalse(self.said.exists())


if __name__ == "__main__":
    unittest.main()
