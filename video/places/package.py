"""The film program's packages: fetched by hash, checked, unpacked, two kept."""

from __future__ import annotations

import gzip
import hashlib
import io
import re
import shutil
import tarfile
import tempfile
import time
from collections.abc import Callable
from pathlib import Path

from . import settings
from .link import Link, Refused

HASH = re.compile(r"[0-9a-f]{64}")
# What a package needs installed beside Python. The set-up writes its own copy into HOME.
NEEDS = "needs.txt"


def digest(path: Path) -> str:
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


class _Capped(io.RawIOBase):
    """The unpacked bytes, headers included, up to the limit."""

    def __init__(self, source: gzip.GzipFile):
        self.source = source
        self.total = 0

    def read(self, size: int = -1) -> bytes:
        data = self.source.read(size)
        self.total += len(data)
        if self.total > settings.MAX_UNPACKED:
            raise Refused
        return data


class _Member(tarfile.TarInfo):
    """`tarfile` reads a long name or a pax header whole into memory, so its size comes first."""

    def _proc_member(self, tar: tarfile.TarFile) -> tarfile.TarInfo:
        extended = (
            tarfile.XHDTYPE,
            tarfile.XGLTYPE,
            tarfile.SOLARIS_XHDTYPE,
            tarfile.GNUTYPE_LONGNAME,
            tarfile.GNUTYPE_LONGLINK,
        )
        if self.type == tarfile.GNUTYPE_SPARSE or (
            self.type in extended and self.size > settings.MAX_HEADER
        ):
            raise Refused
        return super()._proc_member(tar)  # type: ignore[misc]


def unpack(archive: Path, folder: Path) -> None:
    """Into an empty folder, as it streams. Only files and folders."""
    with (
        gzip.open(archive) as source,
        tarfile.open(fileobj=_Capped(source), mode="r|", tarinfo=_Member) as tar,
    ):
        for count, member in enumerate(tar):
            plain = (member.isreg() or member.isdir()) and not member.issparse()
            if count >= settings.MAX_MEMBERS or not plain:
                raise Refused
            tar.extract(member, folder, filter="data")


class Packages:
    """`trial` tries the walls around a package's folder."""

    def __init__(
        self,
        home: Path,
        shared: Path,
        link: Link,
        trial: Callable[[Path], bool],
        now: Callable[[], float] = time.time,
    ):
        self.home = home
        self.shared = shared
        self.folder = shared / "packages"
        self.link = link
        self.trial = trial
        self.now = now
        self.tried: set[str] = set()
        self.failed: dict[str, float] = {}
        self.folder.mkdir(exist_ok=True)
        self.folder.chmod(0o755)
        # What a courier stopped in a download or a deletion left.
        for left in shared.glob("scratch-*"):
            shutil.rmtree(left, ignore_errors=True)

    def _remove(self, folder: Path) -> None:
        """Out of its name first, so that half a package is never taken for one."""
        aside = Path(tempfile.mkdtemp(prefix="scratch-", dir=self.shared))
        folder.replace(aside / "gone")
        shutil.rmtree(aside, ignore_errors=True)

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
        barred = self.now() < self.failed.get(name, 0)
        if not HASH.fullmatch(name) or barred or name == self.current():
            return False
        before = self.current()
        if not (self.folder / name).is_dir() and not self._download(name):
            return False
        if self._installed(name):
            if not self.trial(self.folder / name):
                self.failed[name] = self.now() + settings.TRY_AGAIN
                self._remove(self.folder / name)
                return False
            self.tried.add(name)
        (self.home / "current.new").write_text(name)
        (self.home / "current.new").replace(self.home / "current")
        self._prune([name, before])
        return True

    def _download(self, name: str) -> bool:
        with tempfile.TemporaryDirectory(prefix="scratch-", dir=self.shared) as scratch:
            archive = Path(scratch) / "package"
            unpacked = Path(scratch) / "unpacked"
            unpacked.mkdir()
            unpacked.chmod(0o755)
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
            except Exception:  # noqa: BLE001 - nested headers recurse: refused, whatever it is
                return False
            unpacked.replace(self.folder / name)
        return True

    def _prune(self, keep: list[str | None]) -> None:
        kept = [name for name in keep if name][: settings.PACKAGES_KEPT]
        for folder in self.folder.iterdir():
            if folder.name not in kept:
                self._remove(folder)
