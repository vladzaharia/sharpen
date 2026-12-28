"""One Medium-to-Deep packet restricted to retained scout replay."""

from __future__ import annotations

import hashlib
import json
import re
import shutil
import stat
import struct
from collections import Counter
from fractions import Fraction
from pathlib import Path
from zipfile import ZIP_STORED, BadZipFile, ZipFile

from reviewer import ReviewError
from reviewer.contract import Record, Scope, integer
from reviewer.evidence import repeated, tracks
from reviewer.frames import eligible, frames, numeric
from vision import MAX_INPUTS
from vision.selection import SCOUT_CONTEXT_SECONDS
from vision.shape import SPANS

from .contract import EXTRA, NAME, JobError, decode, require
from .media import _LOCAL, CLIP_BYTES, _local, check_clip, source_path
from .replay_plan import MAX_PART, MAX_PARTS, US
from .report import CLIP_FIELDS, coverage, within

CACHE_BYTES = 256 * 1024**2
_MANIFEST_BYTES = 1024**2
_FRAME_BYTES = 2 * 1024**2
_DIRECTORY = struct.Struct("<4s4H2LH")
_CONTEXT = SCOUT_CONTEXT_SECONDS * US
_Span = tuple[int, int, int]  # input index, first microsecond, exclusive end


def _micros(value: object) -> int:
    # Both clocks fit exactly at this resolution. Never round an unknown gap away.
    if not isinstance(value, (float, int)) or not numeric(value, -1800, 16200):
        raise JobError("invalid_clip")
    stamp = round(value * US)
    require(stamp / US == value)
    return stamp


def _retained(replay: Record, sources: list[int]) -> tuple[int, list[_Span]]:
    parts = replay["parts"]
    stop = _micros(replay["seconds"])
    require(
        replay.keys() <= {"version", "seconds", "lens", "view", "parts"}
        and type(replay["version"]) is int
        and replay["version"] == 1
        and 1000 <= stop <= 14400 * US
        and isinstance(parts, list)
        and 1 <= len(parts) == len(sources) <= MAX_PARTS
    )
    if "view" in replay:
        require("lens" in replay and replay["view"] in [list(s) for s in SPANS.values()])
    if "lens" in replay:
        lens = replay["lens"]
        require(
            isinstance(lens, list)
            and len(lens) == 3
            and numeric(lens[0], -180, 180)
            and numeric(lens[1], -90, 90)
            and numeric(lens[2], -180, 180)
        )
    spans: list[_Span] = []
    end = 0
    for part, source in zip(parts, sources, strict=True):
        require(
            isinstance(part, dict)
            and (
                set(part) == {"start", "seconds"}
                or (
                    "lens" in replay
                    and set(part) == {"start", "seconds", "plain"}
                    and part["plain"] is True
                )
            )
            and integer(source, MAX_INPUTS - 1)
        )
        start, length = _micros(part["start"]), _micros(part["seconds"])
        require(start >= end and 1000 <= length <= MAX_PART and start + length <= stop)
        # Parts can join only at an exact cut on the same input. A second
        # camera covering a missing interval cannot authorize the original.
        end = start + length
        if spans and spans[-1][0] == source and spans[-1][2] == start:
            start = spans.pop()[1]
        spans.append((source, start, end))
    return stop, spans


def _cut(row: Record) -> tuple[int, int, int]:
    require(isinstance(row, dict) and row["angle"] == "rink" and NAME.fullmatch(row["id"]))
    start, at, end = _micros(row["start"]), _micros(row["at"]), _micros(row["end"])
    require(start <= at < end and US // 10 <= end - start <= 60 * US)
    return start, at, end


def _exposures(row: Record, start: int, at: int, end: int) -> None:
    stills = row["frames"]
    require(
        isinstance(stills, list)
        and 3 <= len(stills) <= 8
        and all(isinstance(f, dict) and f.keys() <= {"at", "pts", "path"} for f in stills)
    )
    if "path" in row or any("path" in f for f in stills):
        # A timestamp on this proposal cannot grant access to a sibling's file.
        movie = Path(row["path"])
        require(
            not movie.is_absolute()
            and ".." not in movie.parts
            and movie.parent.name == row["id"]
            and movie.name == "clip.mp4"
            and all(
                f["path"] == str(movie.with_name(f"frame-{i}.jpg"))
                for i, f in enumerate(stills, 1)
            )
        )
    times = [_micros(frame["at"]) for frame in stills]
    require(
        start <= times[0]
        and times[-1] < end
        and times == sorted(set(times))
        and at in times[1:-1]
    )
    if "timeBase" in row or any("pts" in f for f in stills):
        # Vision trims the movie on the first selected PTS. Compare relative
        # timestamps, since the source PTS origin need not be game zero.
        base = row["timeBase"]
        require(isinstance(base, str) and re.fullmatch(r"[1-9]\d{0,9}(/[1-9]\d{0,9})?", base))
        tick = Fraction(base) * US
        pts = [frame["pts"] for frame in stills]
        require(
            times[0] == start and all(type(p) is int for p in pts) and pts == sorted(set(pts))
        )
        for p, t in zip(pts, times, strict=True):
            native = start + (p - pts[0]) * tick
            # Subtracting two millisecond-rounded stamps costs at most 1ms.
            require(start <= native < end and abs(native - t) <= 1000)


def retained_candidates(
    pending: list[Record],
    published: list[Record],
    offered: list[Record],
    replay: Record | None,
    *,
    sources: list[int] | None = None,
) -> list[Record]:
    """Filter a fresh Medium suffix before packing. No input mapping leaves the job."""
    if (
        not isinstance(replay, dict)
        or not isinstance(sources, list)
        or not all(isinstance(rows, list) and rows for rows in (pending, offered, published))
    ):
        return []
    try:
        stop, spans = _retained(replay, sources)
        originals = {c["id"]: c for c in offered}
        if len(originals) != len(offered) or len({c["id"] for c in published}) != len(
            published
        ):
            return []
        contexts: list[_Span] = []
        for clip in published:
            start, at, end = _cut(clip)
            original = originals[clip["id"]]
            source = original["inputIndex"]
            require(
                integer(source, MAX_INPUTS - 1)
                and _cut(original) == (start, at, end)
                and (
                    "inputIndex" not in clip
                    or (
                        integer(clip["inputIndex"], MAX_INPUTS - 1)
                        and clip["inputIndex"] == source
                    )
                )
                and ("reads" not in clip or (isinstance(clip["reads"], list) and clip["reads"]))
            )
            if 0 <= at < stop:
                contexts.append((source, max(0, start - _CONTEXT), min(stop, end + _CONTEXT)))
    except (JobError, KeyError, TypeError):
        return []

    ids = Counter(
        c["id"] for c in pending if isinstance(c, dict) and isinstance(c.get("id"), str)
    )
    result = []
    for candidate in pending:
        try:
            start, at, end = _cut(candidate)
            source = candidate["inputIndex"]
            require(
                integer(source, MAX_INPUTS - 1)
                and candidate["id"] not in originals
                and ids[candidate["id"]] == 1
                and end - start <= 10 * US
            )
            _exposures(candidate, start, at, end)
        except (JobError, KeyError, TypeError, ValueError):
            continue
        # Keep grants separate even when replay deduplicated their overlap.
        if any(i == source and a <= start and end <= b for i, a, b in contexts) and any(
            i == source and a <= start and end <= b for i, a, b in spans
        ):
            result.append(candidate)
    return result


def _binding(job: Record, scope: Scope) -> str:
    # Legacy suffixes were packed before replay permissions were known.
    fields = [
        "retained-v1",
        job["startsAt"],
        job["endsAt"],
        scope.kind,
        scope.side,
        scope.colors,
    ]
    return hashlib.sha256(json.dumps(fields, sort_keys=True).encode()).hexdigest()


def _check_movie(path: Path, row: Record) -> None:
    # check_clip allows ordinary muxer variation. Never spend that tolerance
    # on a cached exposure outside the cut, including hidden edit-list samples.
    length = _micros(row["end"]) - _micros(row["start"])
    require(0 < length <= 10 * US)
    check_clip(path, length / US)
    data = decode(
        _local(
            [
                "ffprobe",
                "-v",
                "error",
                *_LOCAL,
                "-read_intervals",
                "%+#1201",  # at most ten seconds at 120 Hz plus one to detect overflow
                "-show_entries",
                "stream=time_base,start_pts,duration_ts:packet=pts,duration,flags:packet_side_data=",
                "-of",
                "json",
                str(path),
            ],
            20,
        )
    )
    stream, packets = data["streams"][0], data["packets"]
    tick = Fraction(stream["time_base"]) * US
    require(
        stream["start_pts"] == 0
        and 0 < tick * stream["duration_ts"] <= length
        and 0 < len(packets) <= 1200
    )
    for packet in packets:
        require(
            "D" not in packet["flags"]
            and "C" not in packet["flags"]
            and packet["pts"] >= 0
            and packet["duration"] > 0
            and (packet["pts"] + packet["duration"]) * tick <= length
        )


def pack(
    target: Path,
    root: Path,
    job: Record,
    scope: Scope,
    report: Record,
    extra: list[Record],
) -> int:
    """Return the count actually written after eligibility and byte limits."""
    # The reviewer considers only repeated kit sightings for scouting. Preserve
    # those exact timestamps, without track IDs, digit readings or coordinates.
    if not scope.colors or set(scope.colors["home"]) == set(scope.colors["away"]):
        return 0
    rows: list[Record] = []
    files: dict[str, Path] = {}
    room = CACHE_BYTES - _MANIFEST_BYTES - 65536
    for clip in extra[:EXTRA]:
        if clip["angle"] != "rink" or not eligible(clip) or not within(clip, report):
            continue
        times = [f["at"] for f in clip["frames"]]
        kits = [sorted(t.kit) for t in tracks(clip, scope) if repeated(t.kit)]
        if not kits or any(t not in times for kit in kits for t in kit):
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
            _check_movie(video, clip)
        except (
            ReviewError,
            JobError,
            KeyError,
            IndexError,
            TypeError,
            ValueError,
            ArithmeticError,
        ):
            continue
        row = {k: clip[k] for k in CLIP_FIELDS}
        row.update(quality=clip["quality"], times=times, kits=kits)
        # Only nominate an existing, validated still. Never cache a screening clock or vote.
        screen = clip.get("screenAt")
        if (
            clip.get("route") == "ranked"
            and numeric(screen, times[0], times[-1])
            and screen in times
        ):
            row["rankedFrame"] = times.index(screen)
        rows.append(row)
        files.update(parts)
        room -= size
    if not rows:
        return 0
    manifest = {"binding": _binding(job, scope), "coverage": report, "clips": rows}
    with ZipFile(target, "x", compression=ZIP_STORED) as archive:
        archive.writestr("manifest", json.dumps(manifest, allow_nan=False))
        for name, path in files.items():
            archive.write(path, name)
    require(target.stat().st_size <= CACHE_BYTES, "output_limit")
    return len(rows)


def _directory(path: Path) -> int:
    # Bound the central directory before ZipFile would allocate one object per
    # attacker-controlled member. This format never needs comments or ZIP64.
    size = path.stat().st_size
    require(_DIRECTORY.size + 20 <= size <= CACHE_BYTES)
    with path.open("rb") as stream:
        stream.seek(-_DIRECTORY.size - 20, 2)
        require(not stream.read(20).startswith(b"PK\x06\x07"))
        tag, disk, start, count, total, length, offset, comment = _DIRECTORY.unpack(
            stream.read()
        )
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
                and all(numeric(t, row["start"], row["end"]) and t < row["end"] for t in times)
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
            _check_movie(folder / "clip.mp4", row)
            stills = frames(clip, root)
            index = row.get("rankedFrame")
            if integer(index, len(stills) - 1):
                clip.update(route="ranked", screenAt=stills[index].at)
            clips.append(clip)
        require(not names)
        return report, clips


def unpack(path: Path, root: Path, job: Record, scope: Scope) -> tuple[Record, list[Record]]:
    try:
        return _unpack(path, root, job, scope)
    except (
        KeyError,
        IndexError,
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
