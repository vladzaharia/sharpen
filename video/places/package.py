"""The film program's packages: fetched by hash, checked, unpacked, two kept."""

from __future__ import annotations

import hashlib
import re
import shutil
import tarfile
import tempfile
from collections.abc import Callable
from pathlib import Path

from . import settings
from .link import Gone, Link, Refused

HASH = re.compile(r"[0-9a-f]{64}")
# What a package needs installed beside Python. The set-up writes its own copy into HOME.
NEEDS = "needs.txt"


def digest(path: Path) -> str:
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def unpack(archive: Path, folder: Path) -> None:
    """Into an empty folder, after the sizes are known. Only files and folders."""
    total = 0
    with tarfile.open(archive, "r:gz") as tar:
        members = []
        for member in tar:
            total += member.size
            members.append(member)
            if total > settings.MAX_UNPACKED or len(members) > settings.MAX_MEMBERS:
                raise Refused
            if not (member.isreg() or member.isdir()):
                raise Refused
        tar.extractall(folder, members=members, filter="data")


class Packages:
    """`trial` tries the walls around a package's folder."""

    def __init__(self, home: Path, link: Link, trial: Callable[[Path], bool]):
        self.home = home
        self.folder = home / "packages"
        self.link = link
        self.trial = trial
        self.tried: set[str] = set()
        self.failed: set[str] = set()
        self.folder.mkdir(mode=0o755, parents=True, exist_ok=True)

    def current(self) -> str | None:
        try:
            name = (self.home / "current").read_text().strip()
        except OSError:
            return None
        return name if HASH.fullmatch(name) and (self.folder / name).is_dir() else None

    def _installed(self, name: str) -> bool:
        wanted = self.folder / name / NEEDS
        if not wanted.exists():
            return True
        have = self.home / NEEDS
        return have.is_file() and have.read_bytes() == wanted.read_bytes()

    def reported(self) -> str | None:
        """The package to name when asking for work: whole, installed and inside walls."""
        name = self.current()
        if not name or not self._installed(name):
            return None
        if name not in self.tried:
            if not self.trial(self.folder / name):
                return None
            self.tried.add(name)
        return name

    def fetch(self, name: str) -> bool:
        """Makes `name` the current package. The one before stays beside it."""
        if not HASH.fullmatch(name) or name in self.failed or name == self.current():
            return False
        before = self.current()
        if not (self.folder / name).is_dir() and not self._download(name):
            return False
        if self._installed(name):
            if not self.trial(self.folder / name):
                self.failed.add(name)
                shutil.rmtree(self.folder / name, ignore_errors=True)
                return False
            self.tried.add(name)
        (self.home / "current.new").write_text(name)
        (self.home / "current.new").replace(self.home / "current")
        self._prune([name, before])
        return True

    def _download(self, name: str) -> bool:
        with tempfile.TemporaryDirectory(dir=self.home) as scratch:
            archive = Path(scratch) / "package"
            unpacked = Path(scratch) / "unpacked"
            unpacked.mkdir(mode=0o755)
            try:
                reply = self.link.send(
                    "GET",
                    f"/film/{name}.tar.gz",
                    {},
                    give_up=lambda tries: tries >= 4,
                    limit=settings.MAX_PACKAGE,
                    sink=archive,
                )
                if reply.status != 200 or digest(archive) != name:
                    return False
                unpack(archive, unpacked)
            except (Gone, Refused, OSError, tarfile.TarError, EOFError):
                return False
            unpacked.replace(self.folder / name)
        return True

    def _prune(self, keep: list[str | None]) -> None:
        kept = [name for name in keep if name][: settings.PACKAGES_KEPT]
        for folder in self.folder.iterdir():
            if folder.name not in kept:
                shutil.rmtree(folder, ignore_errors=True)
