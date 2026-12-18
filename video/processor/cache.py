"""One Medium-to-Deep packet. Never include a source, roster or paid review."""

from __future__ import annotations

import hashlib
import json
import shutil
import stat
import struct
from pathlib import Path
from zipfile import ZIP_STORED, BadZipFile, ZipFile

from reviewer import ReviewError
from reviewer.contract import Record, Scope
from reviewer.evidence import repeated, tracks
from reviewer.frames import eligible, frames, numeric

from .contract import NAME, JobError, decode, require
from .media import CLIP_BYTES, check_clip, source_path
from .report import CLIP_FIELDS, coverage, within

EXTRA = 20
CACHE_BYTES = 256 * 1024**2
_MANIFEST_BYTES = 1024**2
_FRAME_BYTES = 2 * 1024**2
_DIRECTORY = struct.Struct("<4s4H2LH")


def _binding(job: Record, scope: Scope) -> str:
    fields = [job["startsAt"], job["endsAt"], scope.kind, scope.side, scope.colors]
    return hashlib.sha256(json.dumps(fields, sort_keys=True).encode()).hexdigest()


def pack(
    target: Path,
    root: Path,
    job: Record,
    scope: Scope,
    report: Record,
    extra: list[Record],
) -> bool:
    # The reviewer considers only repeated kit sightings for scouting. Preserve
    # those exact timestamps, without track IDs, digit readings or coordinates.
    if not scope.colors or set(scope.colors["home"]) == set(scope.colors["away"]):
        return False
    rows: list[Record] = []
    files: dict[str, Path] = {}
    room = CACHE_BYTES - _MANIFEST_BYTES - 65536
    for clip in extra[:EXTRA]:
        if clip["angle"] != "rink" or not eligible(clip) or not within(clip, report):
            continue
        times = [f["at"] for f in clip["frames"]]
        kits = [sorted(t.kit) for t in tracks(clip, scope) if repeated(t.kit)]
        if not kits:
            continue
        index = len(rows)
        video = source_path(root, clip["path"])
        parts = {f"clip-{index}": video}
        for n, frame in enumerate(clip["frames"]):
            parts[f"frame-{index}-{n}"] = source_path(root, frame["path"])
        size = sum(p.stat().st_size for p in parts.values())
        if size > room or video.stat().st_size > CLIP_BYTES:
            continue
        try:
            frames(clip, root)
            check_clip(video, clip["end"] - clip["start"])
        except (ReviewError, JobError):
            continue
        row = {k: clip[k] for k in CLIP_FIELDS}
        row.update(quality=clip["quality"], times=times, kits=kits)
        rows.append(row)
        files.update(parts)
        room -= size
    if not rows:
        return False
    manifest = {"binding": _binding(job, scope), "coverage": report, "clips": rows}
    with ZipFile(target, "x", compression=ZIP_STORED) as archive:
        archive.writestr("manifest", json.dumps(manifest, allow_nan=False))
        for name, path in files.items():
            archive.write(path, name)
    require(target.stat().st_size <= CACHE_BYTES, "output_limit")
    return True


def _directory(path: Path) -> int:
    # Bound the central directory before ZipFile would allocate one object per
    # attacker-controlled member. This format never needs comments or ZIP64.
    size = path.stat().st_size
    require(_DIRECTORY.size + 20 <= size <= CACHE_BYTES)
    with path.open("rb") as stream:
        stream.seek(-_DIRECTORY.size - 20, 2)
        require(not stream.read(20).startswith(b"PK\x06\x07"))
        tag, disk, start, count, total, length, offset, comment = _DIRECTORY.unpack(stream.read())
    require(
        tag == b"PK\x05\x06"
        and disk == start == comment == 0
        and 1 <= count == total <= EXTRA * 9 + 1
        and length <= 32768
        and offset + length + _DIRECTORY.size == size
    )
    return int(total)


def _unpack(path: Path, root: Path, job: Record, scope: Scope) -> tuple[Record, list[Record]]:
    total = _directory(path)
    with ZipFile(path) as archive:
        require(len(archive.infolist()) == total)
        require(sum(member.file_size for member in archive.infolist()) <= CACHE_BYTES)
        names = set()
        for info in archive.infolist():
            name = info.filename
            maximum = (
                _MANIFEST_BYTES
                if name == "manifest"
                else (_FRAME_BYTES if name.startswith("frame-") else CLIP_BYTES)
            )
            require(
                NAME.fullmatch(name)
                and name == info.orig_filename
                and name not in names
                and info.compress_type == ZIP_STORED
                and info.flag_bits == 0
                and stat.S_IFMT(info.external_attr >> 16) in (0, stat.S_IFREG)
                and 0 < info.file_size == info.compress_size <= maximum
            )
            names.add(name)
        names.remove("manifest")
        data = decode(archive.read("manifest"))
        require(data["binding"] == _binding(job, scope) and scope.colors)
        report = coverage(data["coverage"], job)
        rows = data["clips"]
        require(isinstance(rows, list) and 1 <= len(rows) <= EXTRA)
        clips = []

        def copy(name: str, dest: Path) -> str:
            names.remove(name)
            with archive.open(name) as src, dest.open("xb") as dst:
                shutil.copyfileobj(src, dst, 256 * 1024)
            require(dest.stat().st_size == archive.getinfo(name).file_size)
            return str(dest.relative_to(root))

        for i, row in enumerate(rows):
            require(
                eligible(row)
                and row["angle"] == "rink"
                and within(row, report)
                and row["end"] - row["start"] <= 10
            )
            times, kits = row["times"], row["kits"]
            require(
                isinstance(times, list)
                and 3 <= len(times) <= 8
                and all(numeric(t, row["start"], row["end"]) for t in times)
                and isinstance(kits, list)
                and 1 <= len(kits) <= 16
            )
            clip = {k: row[k] for k in CLIP_FIELDS}
            require(NAME.fullmatch(clip["id"]))
            folder = root / clip["id"]
            folder.mkdir()
            clip["quality"] = row["quality"]
            clip["path"] = copy(f"clip-{i}", folder / "clip.mp4")
            clip["frames"] = [
                {"at": t, "path": copy(f"frame-{i}-{n}", folder / f"frame-{n}.jpg")}
                for n, t in enumerate(times)
            ]
            clip["tracks"] = []
            for kit in kits:
                require(
                    isinstance(kit, list)
                    and 2 <= len(kit) <= len(times)
                    and all(numeric(t, row["start"], row["end"]) and t in times for t in kit)
                    and repeated(set(kit))
                )
                clip["tracks"].append(
                    {
                        "side": scope.side,
                        "sideEvidence": kit,
                        "observations": [{"at": t} for t in kit],
                    }
                )
            check_clip(folder / "clip.mp4", row["end"] - row["start"])
            frames(clip, root)
            clips.append(clip)
        require(not names)
        return report, clips


def unpack(path: Path, root: Path, job: Record, scope: Scope) -> tuple[Record, list[Record]]:
    try:
        return _unpack(path, root, job, scope)
    except (
        KeyError,
        BadZipFile,
        OSError,
        EOFError,
        RuntimeError,
        ValueError,
        TypeError,
        ArithmeticError,
        struct.error,
        JobError,
        ReviewError,
    ):
        raise JobError("invalid_cache") from None
