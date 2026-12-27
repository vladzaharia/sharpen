"""Write only the approved portions of local rink video into standalone MP4s."""

from __future__ import annotations

import json
import math
import os
import shutil
import tempfile
import time
from bisect import bisect_left
from collections.abc import Callable, Iterable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from pathlib import Path

from reviewer.contract import Record
from vision.media import _FFMPEG, Source, VisionError

from .contract import JobError, require
from .media import _LOCAL, CLIP_BYTES, _local
from .pieces import Piece
from .replay_plan import MAX_PARTS, US, Clock, Part, handed_clock, next_parts, plan

# Of 20 GB (18.6 GiB), half the container's disk: up to 8 GiB of inputs, 2 GiB of candidate
# media and a 256 MiB upgrade cache. 6 GiB leaves 2.3 for the image, maps and muxing, and
# holds 110 minutes of film copied at 7 Mbps. A longer one is encoded to fit, as is every
# film that does not. The space really free bounds it too.
ARCHIVE_BYTES = 6 * 1024**3
_BATCH = 24
# Slices and the parameters they need. Anything else in a stream may hold somebody's text.
_PICTURES = "filter_units=pass_types=1-5|7-8"
_FORMAT = (
    "movflags=+faststart:video_track_timescale=1000000:movie_timescale=1000000:"
    "fflags=+bitexact:empty_hdlr_name=1:write_tmcd=0"
)


class Search:
    """What the search has read of the films, which the check of their copies turns on.

    The search stops at a picture it cannot decode. So a copy of film that it reads whole
    need only be the film's own bytes. Any other is decoded as far as `_decode` goes:
    at once where the search is over, and else by `finish`.
    """

    def __init__(self) -> None:
        self.whole: set[int] = set()  # the inputs read to their end
        self.over = False
        self.later: dict[int, tuple[int, int]] = {}  # a file's number: its input, its limit

    def read(self, index: int) -> None:
        self.whole.add(index)

    def finish(self, folder: Path, by: float | None = None) -> None:
        """Decode the copies in `folder` whose film the search left unread in part.

        `Late`: not all of them could be decoded by `by`, and none was found damaged.
        """
        self.over = True
        # A file of a half hour that failed was never moved in, so nobody has it.
        left = [
            (folder / f"{name}.mp4", limit)
            for name, (source, limit) in sorted(self.later.items())
            if source not in self.whole and (folder / f"{name}.mp4").exists()
        ]
        self.later.clear()

        def check(one: tuple[Path, int]) -> bool:
            path, limit = one
            start = time.monotonic()
            seconds = limit if by is None else min(limit, by - start)
            if seconds <= 0:
                return False
            try:
                _decode(path, seconds)
            except JobError:
                if seconds < limit and time.monotonic() - start >= seconds:
                    return False
                raise
            return True

        # A search that is over has no use for the processors.
        with ThreadPoolExecutor(3) as pool:
            if not all(list(pool.map(check, left))):
                raise Late


class Late(Exception):
    """The time for the check of a copy ran out."""


def _batches(parts: list[Part]) -> list[list[Part]]:
    groups: list[list[Part]] = []
    for i, part in enumerate(parts):
        if (
            not i
            or len(groups[-1]) >= _BATCH
            or parts[i - 1].clock is not part.clock
            or parts[i - 1].copied != part.copied
            or parts[i - 1].stop != part.first
            or parts[i - 1].end != part.start
        ):
            groups.append([])
        groups[-1].append(part)
    return groups


def _encode(folder: Path, index: int, parts: list[Part], rate: int, timeout: int) -> None:
    clock = parts[0].clock
    source = clock.source
    first, stop = parts[0].first, parts[-1].stop
    start_pts = clock.pts[first]
    seek = float(start_pts * source.time_base) - source.container_start - 1
    seek_args = ["-ss", f"{seek:.6f}"] if seek > 0 else []
    # Seek to decode, then trim on the absolute presentation clock. Never
    # stream-copy a keyframe, edit list, hidden track or pre-game preroll.
    graph = (
        f"settb={source.time_base},trim=start_pts={start_pts}:end_pts={clock.pts[stop - 1] + 1},"
        f"setpts=PTS-({clock.pts[0]}),settb=1/{US},setpts=PTS-STARTPTS,"
        "scale='min(iw,3840)':'min(ih,1920)':force_original_aspect_ratio=decrease:"
        "force_divisible_by=2,format=yuv420p"
    )
    cuts = [p.first - first for p in parts[1:]]
    split = ["-segment_time", "86400"]
    keyframes = []
    if cuts:
        split = ["-segment_frames", ",".join(map(str, cuts))]
        keyframes = [
            "-force_key_frames",
            "expr:" + "+".join(f"eq(n,{n})" for n in cuts),
        ]
    # No B-frame reordering. Packet N is exactly displayed frame N.
    duration = _durations(parts, "DURATION")
    # Budget for 4K scene refreshes before they starve jersey detail. The
    # lookahead sees only this trimmed run and keeps the same bitrate ceiling.
    quality = ["-x264-params", "rc-lookahead=30:mbtree=0"] if source.panorama else []
    _write(
        folder,
        index,
        [*seek_args, "-i", str(source.path)],
        [
            "-vf",
            graph,
            "-frames:v",
            str(stop - first),
            "-fps_mode",
            "passthrough",
            "-enc_time_base",
            f"1/{US}",
            "-c:v",
            "libx264",
            "-preset",
            "superfast",
            "-threads:v",
            "2",
            *quality,
            "-crf",
            "19",
            "-maxrate",
            str(rate),
            "-bufsize",
            str(rate),
            "-bf",
            "0",
            "-g",
            str(max(1, round(source.fps * 2))),
            "-forced-idr",
            "1",
            *keyframes,
            "-bsf:v",
            f"{_PICTURES},setts=duration='{duration}'",
        ],
        split,
        source,
        timeout,
    )


def _durations(parts: list[Part], rest: str) -> str:
    """Each file's last exposure, set explicitly even at a fractional authorization edge."""
    first, times = parts[0].first, parts[0].clock.times
    for p in parts:
        rest = f"if(eq(N,{p.stop - first - 1}),{p.end - times[p.stop - 1]},{rest})"
    return rest


def _copy(folder: Path, index: int, parts: list[Part], timeout: int) -> None:
    """The film's own pictures, stamped on the same microsecond clock as encoded ones."""
    until = time.monotonic() + timeout
    clock = parts[0].clock
    source = clock.source
    first, stop = parts[0].first, parts[-1].stop
    start_pts, end_pts = clock.pts[first], clock.pts[stop - 1] + 1
    seek = max(0.0, float(start_pts * source.time_base) - source.container_start - 1)
    length = float(end_pts * source.time_base) - source.container_start - seek + 2
    cuts = [p.first - first for p in parts[1:]]
    split = ["-segment_frames", ",".join(map(str, cuts))] if cuts else ["-segment_time", "86400"]
    zero = clock.times[first] - round(clock.offset)
    with tempfile.TemporaryDirectory(dir=folder.parent) as tmp:
        # FFmpeg versions disagree on a filter that changes the clock. So the run is
        # first written on a microsecond clock, then stamped and split on that one.
        run = Path(tmp) / "run.mp4"
        _local(
            [
                *_FFMPEG,
                *source.local,
                "-v",
                "error",
                "-copyts",
                *(["-ss", f"{seek:.6f}"] if seek else []),
                "-t",
                f"{length:.6f}",
                "-i",
                str(source.path),
                "-map",
                "0:v:0",
                "-c:v",
                "copy",
                "-copypriorss",
                "1",
                # Drop what the seek and the end of the read bring along.
                "-bsf:v",
                (
                    f"noise=drop='lt(pts,{start_pts})+gte(pts,{end_pts})',"
                    f"setts=pts=PTS-({clock.pts[0]}):dts=PTS-({clock.pts[0]})"
                ),
                "-avoid_negative_ts",
                "disabled",
                "-video_track_timescale",
                str(US),
                str(run),
            ],
            timeout,
        )
        _write(
            folder,
            index,
            ["-copyts", "-i", str(run)],
            [
                "-c:v",
                "copy",
                "-tag:v",
                "avc1",
                "-copypriorss",
                "1",
                "-bsf:v",
                (
                    f"{_PICTURES},setts=pts=PTS-({zero}):dts=PTS-({zero})"
                    f":duration='{_durations(parts, 'DURATION')}'"
                ),
            ],
            split,
            source,
            _left(until),
        )


def _left(until: float) -> int:
    seconds = math.floor(until - time.monotonic())
    require(seconds > 0, "time_limit")
    return seconds


def _decode(path: Path, timeout: float) -> None:
    """Fail on a copy that cannot be read: its key pictures, first second and last second.

    Every picture of a long film would take many minutes.
    """
    spans = (["-skip_frame", "nokey"], ["-t", "1"], ["-sseof", "-1"])
    args = ["ffmpeg", "-nostdin", "-v", "error", "-xerror"]
    for span in spans:
        args += [*_LOCAL, "-err_detect", "explode", "-threads", "2", *span, "-i", str(path)]
    for i in range(len(spans)):
        args += ["-map", f"{i}:v:0", "-fps_mode", "passthrough", "-f", "null", "-"]
    _local(args, timeout)


def _decode_first(path: Path, timeout: int) -> None:
    """Fail on a copy whose pictures a reader cannot start on."""
    args = ["ffmpeg", "-nostdin", "-v", "error", "-xerror", *_LOCAL, "-err_detect", "explode"]
    args += ["-threads", "1", "-i", str(path), "-map", "0:v:0", "-frames:v", "1"]
    _local([*args, "-f", "null", "-"], timeout)


def _write(
    folder: Path,
    index: int,
    inputs: list[str],
    codec: list[str],
    split: list[str],
    source: Source,
    timeout: int,
) -> None:
    _local(
        [
            *_FFMPEG,
            *source.local,
            "-v",
            "error",
            *inputs,
            "-map",
            "0:v:0",
            "-an",
            "-sn",
            "-dn",
            "-map_metadata",
            "-1",
            "-map_metadata:s:v",
            "-1",
            "-map_chapters",
            "-1",
            # Older segment muxers replace an empty compressor name with
            # the library name. Keep only the generic codec label.
            "-metadata:s:v",
            "encoder=H.264",
            "-fflags",
            "+bitexact",
            *codec,
            "-f",
            "segment",
            "-segment_format",
            "mp4",
            "-segment_format_options",
            _FORMAT,
            "-reset_timestamps",
            "1",
            "-segment_start_number",
            str(index),
            *split,
            str(folder).replace("%", "%%") + "/%d.mp4",
        ],
        timeout,
    )


def _copies(parts: list[Part], rate: int, available: int, free: int) -> list[Part]:
    """Mark the parts that can be the film's own pictures, if they all fit."""
    marked = []
    total = 0
    for p in parts:
        clock = p.clock
        size = _bytes(p)
        seconds = (p.end - p.start) / US
        lean = bisect_left(clock.leans, p.first)
        copied = (
            p.first in clock.joins
            and (lean == len(clock.leans) or clock.leans[lean] >= p.stop)
            and size + 65536 <= CLIP_BYTES
            and size * 8 <= rate * seconds
        )
        marked.append(replace(p, copied=copied))
        total += size if copied else int(rate * seconds / 8)
    # A run of copies is on the disk twice while it is split.
    run = max(
        (sum(_bytes(p) for p in g) for g in _batches(marked) if g[0].copied),
        default=0,
    )
    return marked if total <= available * 0.9 and total + run <= free * 0.9 else parts


def _bytes(part: Part) -> int:
    return sum(part.clock.sizes[part.first : part.stop])


def _verify(path: Path, part: Part) -> tuple[int, Record, list[Record]]:
    """The size of a part's file, its stream and its packets, once they are what was planned."""
    size = path.stat().st_size
    require(0 < size <= CLIP_BYTES, "output_limit")
    with path.open("rb") as movie:
        header = movie.read(8)
        movie.seek(int.from_bytes(header[:4], "big"))
        require(header[4:] == b"ftyp" and movie.read(8)[4:] == b"moov", "invalid_video")
    # Check the muxed packets, including hidden samples. Summary duration
    # alone would miss a seek to the wrong keyframe or an extra boundary frame.
    data = json.loads(
        _local(
            [
                "ffprobe",
                "-v",
                "error",
                *_LOCAL,
                "-show_data",
                "-show_entries",
                (
                    "stream=codec_type,codec_name,width,height,pix_fmt,time_base,duration_ts,"
                    "extradata:packet=pts,duration,flags,pos,size:packet_side_data="
                ),
                "-of",
                "json",
                str(path),
            ],
            20,
        )
    )
    stream, packets = data["streams"][0], data["packets"]
    require(
        len(data["streams"]) == 1
        and stream["codec_type"] == "video"
        and stream["codec_name"] == "h264"
        # A rink camera uses the full range of levels. Its recording keeps it, and says so.
        and stream["pix_fmt"] in ("yuv420p", "yuvj420p")
        and 0 < stream["width"] <= 3840
        and 0 < stream["height"] <= 1920
        and stream["time_base"] == f"1/{US}"
        and stream["duration_ts"] == part.end - part.start
        and len(packets) == part.stop - part.first
        and "K" in packets[0]["flags"],
        "invalid_video",
    )
    times = part.clock.times
    for i, packet in enumerate(packets, part.first):
        end = times[i + 1] if i + 1 < part.stop else part.end
        require(
            packet["pts"] == times[i] - part.start
            and packet["duration"] == end - times[i]
            and "D" not in packet["flags"]
            and "C" not in packet["flags"],
            "invalid_video",
        )
    return size, stream, packets


def _settings(stream: Record) -> tuple[bytes, ...]:
    """The picture settings of a stream, from the hex dump of its `avcC`.

    Empty where its units are not led by four bytes of length, which `_units` reads.
    """
    dump = stream.get("extradata", "").splitlines()
    box = bytes.fromhex("".join(x.partition(": ")[2].partition("  ")[0] for x in dump))
    if len(box) < 7 or box[0] != 1 or box[4] & 3 != 3:
        return ()
    found, at = [], 5
    for mask in (31, 255):  # sequence settings, then picture settings
        count, at = box[at] & mask, at + 1
        for _ in range(count):
            end = at + 2 + int.from_bytes(box[at : at + 2], "big")
            found.append(box[at + 2 : end])
            at = end
        found.append(b"")  # What a writer adds after them says nothing new.
    return tuple(found)


def _units(data: bytes) -> bytes:
    """A packet as `_PICTURES` leaves it."""
    kept, at = [], 0
    while at + 4 < len(data):
        end = at + 4 + int.from_bytes(data[at : at + 4], "big")
        if end > at + 4 and data[at + 4] & 31 in (1, 2, 3, 4, 5, 7, 8):
            kept.append(data[at:end])
        at = end
    require(at == len(data), "invalid_video")
    return b"".join(kept)


def _same(path: Path, part: Part, stream: Record, packets: list[Record]) -> bool:
    """Fail unless each picture of a copied part is the film's own, byte for byte.

    False where the film's form does not let them be compared.
    """
    clock = part.clock
    source = clock.source
    if clock.settings is None:
        data = _local(
            [
                *("ffprobe", "-v", "error", *source.local, "-select_streams", "v:0"),
                *("-show_data", "-show_entries", "stream=extradata", "-of", "json"),
                str(source.path),
            ],
            20,
        )
        clock.settings = _settings(json.loads(data)["streams"][0])
    if not clock.settings or min(clock.places[part.first : part.stop]) < 0:
        return False
    require(_settings(stream) == clock.settings, "invalid_video")
    with source.path.open("rb") as film, path.open("rb") as copy:
        for i, packet in enumerate(packets, part.first):
            film.seek(clock.places[i])
            own = film.read(clock.sizes[i])
            size = int(packet["size"])
            copy.seek(int(packet["pos"]))
            made = copy.read(size)
            require(
                len(own) == clock.sizes[i] and len(made) == size and _units(own) == made,
                "invalid_video",
            )
    return True


def _archive(
    parts: list[Part],
    folder: Path,
    until: float | None,
    share: tuple[int, int] | None = None,
    search: Search | None = None,
    first: int = 0,
) -> int:
    """Make the files of `parts` and return their bytes. `share` is the rate and the room
    of one half hour, where the others are not here to count. `first` is the number
    that the first of them will have among the job's files."""
    groups = _batches(parts)
    seconds = sum(p.end - p.start for p in parts) / US
    # Beside the search an encode has no speed of its own to count on: only
    # the job's deadline ends it.
    deadline = time.monotonic() + min(6 * 3600, 120 + 2 * seconds) if until is None else until
    free = shutil.disk_usage(folder).free - 512 * 1024**2
    if share is None:
        available = min(ARCHIVE_BYTES, free)
        rate = _rate(available, seconds + len(groups))
    else:
        rate, available = share
    require(rate >= 1_000_000, "output_limit")
    room = available
    groups = _batches(_copies(parts, rate, available, free))
    index = 0

    def make(group: list[Part]) -> int:
        remaining = _left(deadline)
        if until is None:
            length = (group[-1].end - group[0].start) / US
            remaining = min(remaining, 60 + math.ceil(2 * length))
        end = time.monotonic() + remaining
        if group[0].copied:
            _copy(folder, index, group, remaining)
        else:
            _encode(folder, index, group, rate, remaining)
        size = 0
        later = {}
        for i, p in enumerate(group, index):
            require(time.monotonic() < deadline, "time_limit")
            path = folder / f"{i}.mp4"
            written, stream, packets = _verify(path, p)
            size += written
            if not p.copied:
                continue
            source = p.clock.source.index
            unread = search is None or (search.over and source not in search.whole)
            if unread or not _same(path, p, stream, packets):
                _decode(path, _left(end))
                continue
            _decode_first(path, _left(end))
            if search is not None and source not in search.whole:
                later[first + i] = source, 60 + math.ceil(2 * (p.end - p.start) / US)
        if search is not None:
            search.later.update(later)
        return size

    for group in groups:
        try:
            size = make(group)
        except (JobError, ValueError, IndexError, TypeError, KeyError):
            if not group[0].copied:
                raise
            # Film that does not copy cleanly is encoded, as any other.
            for path in folder.iterdir():
                if int(path.stem) >= index:
                    path.unlink()
            size = make([replace(p, copied=False) for p in group])
        available -= size
        require(available >= 0, "output_limit")
        index += len(group)
    require(len(list(folder.iterdir())) == len(parts), "invalid_video")
    return room - available


def _rate(available: int, seconds: float) -> int:
    # One second of VBV per invocation, plus ten percent for mux overhead.
    return min(12_000_000, int(available * 0.9 * 8 / seconds))


def grow_replay(
    records: Iterable[Record],
    halves: int,
    job: Record,
    dest: Path,
    *,
    sources: list[int],
    deadline: float | None = None,
    published: Callable[[Record], None],
    handed: Callable[[int], list[tuple[Path, Piece]]] = lambda _: [],
    search: Search | None = None,
) -> Record | None:
    """`build_replay` for a team's own recording, whose half hours arrive one by one.

    Every half hour's files are in `dest` before `published` is told of the index so far,
    which says `more` until the last. Files and entries that were published never change.
    A half hour that was `handed` over as such files keeps them: nothing is made for it.
    """
    try:
        seconds = job["endsAt"] - job["startsAt"]
        dest = dest.absolute()
        require(
            not dest.is_symlink() and (not dest.exists() or not any(dest.iterdir())),
            "invalid_input",
        )
        dest.mkdir(mode=0o700, parents=True, exist_ok=True)
        room = min(ARCHIVE_BYTES, shutil.disk_usage(dest).free - 512 * 1024**2)
        # Every half hour may start some runs of parts, each with a second of its own.
        rate = _rate(room, seconds + 4 * halves)
        inputs: list[Record] = []
        clocks: list[Clock] = []
        manifest: list[Record] = []
        for record in records:
            inputs.append(record)
            if kept := handed(len(inputs) - 1):
                rows = [{"start": part.at, "seconds": part.seconds} for _, part in kept]
                clocks.append(handed_clock(inputs, job, rows))
                for path, _ in kept:
                    room -= path.stat().st_size
                    os.link(path, dest / f"{len(manifest)}.mp4")
                    sources.append(len(inputs) - 1)
                    manifest.append(rows.pop(0))
                require(room >= 0 and len(manifest) <= MAX_PARTS, "output_limit")
                parts: list[Part] = []
            else:
                clock, parts = next_parts(inputs, job, clocks, len(manifest))
                clocks.append(clock)
            if parts:
                with tempfile.TemporaryDirectory(dir=dest.parent, prefix=".replay-") as stage:
                    folder = Path(stage)
                    length = sum(p.end - p.start for p in parts) / US
                    share = int(rate * (length + len(_batches(parts))) / 8 / 0.9)
                    room -= _archive(
                        parts, folder, deadline, (rate, share), search, len(manifest)
                    )
                    require(room >= 0, "output_limit")
                    for i in range(len(parts)):
                        (folder / f"{i}.mp4").replace(dest / f"{len(manifest) + i}.mp4")
                sources.extend(p.clock.source.index for p in parts)
                manifest += [p.manifest() for p in parts]
            if manifest:
                more = {"more": True} if len(inputs) < halves else {}
                published(
                    {"version": 1, "seconds": seconds, "parts": list(manifest), **more}
                )
        require(len(inputs) == halves, "incomplete")
        return {"version": 1, "seconds": seconds, "parts": manifest} if manifest else None
    except VisionError as error:
        raise JobError(error.code) from None
    except (OSError, ValueError, IndexError, TypeError, KeyError, ArithmeticError):
        raise JobError("invalid_video") from None


def build_replay(
    inputs: list[Record],
    job: Record,
    clips: list[Record],
    dest: Path,
    frames: object = None,
    *,
    sources: list[int] | None = None,
    deadline: float | None = None,
    search: Search | None = None,
) -> Record | None:
    """Return the manifest only after every file passes. Caller adds verified maps.

    Use an absent or empty destination and the published clips, never proposals.
    Source crops, tags and filenames confer no calibration or viewer access.
    On success, sources receives the original input index for each part in order.
    """
    try:
        seconds, parts = plan(inputs, job, clips)
        if not parts:
            return None
        dest = dest.absolute()
        require(
            not dest.is_symlink() and (not dest.exists() or not any(dest.iterdir())),
            "invalid_input",
        )
        dest.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=dest.parent, prefix=".replay-") as stage:
            folder = Path(stage)
            _archive(parts, folder, deadline, search=search)
            folder.replace(dest)
        if sources is not None:
            sources[:] = [p.clock.source.index for p in parts]
        return {
            "version": 1,
            "seconds": seconds,
            "parts": [p.manifest() for p in parts],
        }
    except VisionError as error:
        raise JobError(error.code) from None
    except (OSError, ValueError, IndexError, TypeError, KeyError, ArithmeticError):
        raise JobError("invalid_video") from None
