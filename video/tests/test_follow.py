"""What lets a release onto the machine by itself: real git, real signatures, made-up answers."""

from __future__ import annotations

import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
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
        self.when = NOW
        self.code.mkdir()
        self.git("init", "-q", "-b", "main")
        self.commit({FILM: "1", "web/page": "1", "both": "a\nb\nc\n"}, key=None)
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
            "HONE_REPO": str(self.code),
            "STAND_IN": str(self.top),
            "HOME": str(self.top / "home"),
        }
        for held in (patch.dict(os.environ, env), patch.object(follow, "ROOT", str(self.root))):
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


if __name__ == "__main__":
    unittest.main()
