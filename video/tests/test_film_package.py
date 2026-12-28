"""The film program's package, and the release that carries it."""

from __future__ import annotations

import hashlib
import json
import os
import shutil
import subprocess
import sys
import tarfile
import tempfile
import textwrap
import unittest
from pathlib import Path
from unittest import mock

VIDEO = Path(__file__).parents[1]
ROOT = VIDEO.parent
SCRIPT = ROOT / "scripts/ci/film-package.sh"
sys.path.insert(0, str(VIDEO))
sys.path.insert(0, str(VIDEO / "lab" / "weights"))

from places import package


def committed(name: str) -> bytes:
    return subprocess.run(
        ["git", "show", f"HEAD:{name}"], cwd=ROOT, check=True, capture_output=True
    ).stdout


# The film image holds neither the script nor a checkout.
@unittest.skipUnless(SCRIPT.is_file() and (ROOT / ".git").exists(), "Needs the repository")
class Package(unittest.TestCase):
    def setUp(self) -> None:
        self.folder = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.folder)

    def build(self, into: str) -> Path:
        out = self.folder / into
        name = subprocess.run(
            ["bash", str(SCRIPT), str(out)], check=True, capture_output=True, text=True
        ).stdout.strip()
        archive = out / f"{name}.tar.gz"
        self.assertEqual(package.digest(archive), name)
        return archive

    def test_same_code_gives_the_same_bytes_and_only_one_stays(self) -> None:
        first = self.build("one")
        old = first.with_name("0" * 64 + ".tar.gz")
        old.write_bytes(b"old")
        self.assertEqual(self.build("one").name, first.name)
        self.assertEqual(self.build("two").read_bytes(), first.read_bytes())
        self.assertFalse(old.exists())

    def test_holds_what_the_image_holds_and_needs(self) -> None:
        with tarfile.open(self.build("one")) as tar:
            members = tar.getmembers()
        folders = [f"video/{name}" for name in ("livebarn", "vision", "reviewer", "processor")]
        # Teaching is no part of the image: only a machine of our own runs it, and its walls go
        # with it so that they can be tried there.
        walls = [f"video/places/{name}" for name in ("__init__.py", "film.py", "teach.sb")]
        wanted = subprocess.run(
            ["git", "ls-tree", "-r", "--name-only", "HEAD", "--", *folders, "video/teach",
             *walls, "video/weights.json",
             "video/record-versions.json", "src/team/coaching/topics.json"],
            cwd=ROOT,
            check=True,
            capture_output=True,
            text=True,
        ).stdout.splitlines()
        # A file more or less, or a folder the image newly takes, is seen here.
        self.assertEqual([m.name for m in members], sorted([*wanted, "needs.txt"]))
        # As the commit holds them, whatever lies in the working tree.
        with tarfile.open(self.build("one")) as tar:
            for name in wanted[:3]:
                self.assertEqual(tar.extractfile(name).read(), committed(name))
        image = committed("video/Dockerfile").decode()
        copied = {
            line.split()[1]
            for line in image.splitlines()
            if line.startswith("COPY video/") or line.startswith("COPY src/")
        }
        self.assertEqual(
            {c for c in copied if not c.startswith("video/browser/") and not c.endswith(".txt")},
            {*folders, "video/weights.json", "video/record-versions.json",
             "src/team/coaching/topics.json"},
        )
        self.assertEqual({(m.uid, m.gid, m.mtime, m.mode) for m in members}, {(0, 0, 0, 0o644)})

    def test_courier_refuses_other_needs(self) -> None:
        archive = self.build("one")
        name = archive.name.removesuffix(".tar.gz")
        home, shared = self.folder / "home", self.folder / "shared"
        home.mkdir()
        shared.mkdir()
        packages = package.Packages(home, shared, mock.Mock(), lambda _: True)
        (packages.folder / name).mkdir()
        package.unpack(archive, packages.folder / name)
        (home / "current").write_text(name)
        needs = committed("video/places/own/requirements.txt")
        (home / "needs.txt").write_bytes(needs)
        self.assertEqual(packages.reported(), name)
        (home / "needs.txt").write_bytes(needs + b"\n")
        self.assertIsNone(packages.reported())

    def test_a_release_packs_before_it_builds_and_looks_before_it_uploads(self) -> None:
        def order(file: str, *texts: str) -> None:
            found = (ROOT / file).read_text()
            at = [found.index(text) for text in texts]
            self.assertEqual(at, sorted(at), file)

        build = json.loads((ROOT / "package.json").read_text())["scripts"]["build"]
        self.assertRegex(build, r"film-package\.sh public/film\) .*export HONE_PACKAGE && cf build$")
        order("scripts/deploy.mjs", "scripts/ci/film-package.sh", 'run("cf", ["build"], env)')
        order(
            ".github/workflows/deploy.yml",
            "assets/film/$package.tar.gz",
            "Upload the prebuilt Worker",
        )


@unittest.skipUnless((ROOT / "package.json").is_file(), "Needs the repository")
class AFault(unittest.TestCase):
    """A fault in the package never stops the app's release."""

    def setUp(self) -> None:
        self.folder = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.folder)

    def file(self, name: str, text: str) -> Path:
        path = self.folder / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)
        path.chmod(0o755)
        return path

    def shell(self, script: str) -> str:
        env = {"PATH": f"{self.folder / 'bin'}:{os.environ['PATH']}", "RUNNER_TEMP": str(self.folder)}
        return subprocess.run(
            ["bash", "-euo", "pipefail", "-c", script],
            cwd=self.folder, env=env, check=True, capture_output=True, text=True,
        ).stdout

    def test_the_build_goes_on_and_names_no_package(self) -> None:
        build = json.loads((ROOT / "package.json").read_text())["scripts"]["build"]
        self.file("scripts/ci/film-package.sh", "echo half; exit 1\n")
        self.file("bin/cf", '#!/bin/sh\necho "built [$HONE_PACKAGE]"\n')
        said = self.shell(build)
        self.assertIn("::warning::", said)
        self.assertIn("built []", said)

    def test_the_release_blanks_a_name_without_its_file_and_accepts_none(self) -> None:
        workflow = (ROOT / ".github/workflows/deploy.yml").read_text()
        step = workflow[workflow.index("# A Worker never goes out naming") :]
        step = textwrap.dedent("          " + step[: step.index('          PATH="$PWD')])
        worker = ".cloudflare/output/v1/workers/default"
        data = b"package"
        name = hashlib.sha256(data).hexdigest()
        self.file(f"{worker}/assets/film/{name}.tar.gz", data.decode())
        for given, kept, warned in ((name, name, False), ("", "", False), ("0" * 64, "", True)):
            config = self.file(
                f"{worker}/worker.config.json",
                json.dumps({"env": {"HONE_PACKAGE": {"type": "text", "value": given}}}),
            )
            self.assertEqual("::warning::" in self.shell(step), warned)
            self.assertEqual(json.loads(config.read_text())["env"]["HONE_PACKAGE"]["value"], kept)


class Forms(unittest.TestCase):
    def test_upload_takes_a_listed_form_and_never_overwrites(self) -> None:
        import upload

        folder = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, folder)
        data = b"a compiled network, zipped"
        digest = hashlib.sha256(data).hexdigest()
        form = folder / f"{digest}.coreml"
        form.write_bytes(data)
        listed = {"part": {"versions": {"a": {"chip": {"sha256": digest, "bytes": len(data)}}}}}
        manifest = folder / "weights.json"
        manifest.write_text(json.dumps(listed))
        held: dict[str, bytes] = {}
        puts: list[str] = []

        def cf(verb: str, *words: str) -> bytes:
            if verb == "list":
                return json.dumps([{"key": key} for key in held]).encode()
            if verb == "put":
                puts.append(words[0])
                held[words[0]] = Path(words[2]).read_bytes()
            return held.get(words[0], b"")

        with mock.patch.object(upload, "MANIFEST", manifest), mock.patch.object(upload, "cf", cf):
            with mock.patch("builtins.print"):
                self.assertEqual(upload.main([str(form), "--check"]), 0)
                self.assertEqual(puts, [])
                self.assertEqual(upload.main([str(form), "--put"]), 0)
                self.assertEqual(upload.main([str(form), "--put"]), 0)
                self.assertEqual(puts, [digest])
                held[digest] = b"other"
                self.assertEqual(upload.main([str(form), "--put"]), 1)
                manifest.write_text("{}")
                self.assertEqual(upload.main([str(form), "--check"]), 1)


if __name__ == "__main__":
    unittest.main()
