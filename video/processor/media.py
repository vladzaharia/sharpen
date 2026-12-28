"""Bound local footage before acquisition. Only silent, short H.264 cuts leave the job."""

from __future__ import annotations

import json
import subprocess
import sys
import tempfile
from bisect import bisect_left, bisect_right
from collections.abc import Iterator, Sequence
from dataclasses import dataclass, field
from fractions import Fraction
from itertools import repeat
from math import ceil, floor
from pathlib import Path
from queue import Empty, Queue
from threading import Event, Thread
from typing import BinaryIO, Protocol

from livebarn import Block, Limits, LiveBarn, LiveBarnError, Quote, Recording, plan_blocks
from livebarn.client import MAX_SHORTFALL_MS
from livebarn.planning import HALF_HOUR, OVERRUN, filmed
from livebarn.signin import sign_in
from livebarn.transport import Session, Transport
from reviewer.contract import Record, integer
from reviewer.passes import Passes
from vision import times
from vision.confine import CODECS, confined
from vision.media import MAX_BYTES, Source, VisionError, media_env, probe
from vision.shape import MAX_PIXELS

from . import again
from .contract import JobError, require
from .pieces import HALF_WAIT, Arrivals, Film, Piece
from .pieces import Block as Half
from .saving import LIMITS as SAVERS

CLIP_BYTES = 64 * 1024**2
# Seconds of the job's window for each second of film that must be shrunk. An estimate for
# the slowest chip seen, on eight processors: 2.4 to encode it and 2.3 to search it at the
# slower pace beside the recording, which was 3.4 on four. 75 minutes, the longest that may
# be ordered, then fit six hours, or the search ends a few minutes before the film does.
# Longer film is refused.
_SHRINK_SECONDS = 4.7
# How far a half hour that was handed over may be from the recording's: its film can be a
# little shorter at either end.
_HANDED_APART = 2.0
# A head encoded anew carries its parameter sets under this id, apart from a camera's.
_HEAD_SETS = 7
# The profiles of a film a newly encoded head can be written in.
_PROFILES = {"Constrained Baseline": "baseline", "Main": "main", "High": "high"}
_LOCAL = [
    "-protocol_whitelist",
    "file",
    "-f",
    "mov",
    "-enable_drefs",
    "0",
    "-use_absolute_path",
    "0",
    "-codec_whitelist",
    CODECS,
]
_LIMITS = [
    "-max_alloc",
    str(128 * 1024**2),
    "-threads",
    "2",
]


def _limits(source: Source) -> list[str]:
    return [*_LIMITS, "-max_pixels", str(source.max_pixels)]


class RecordingGate(Protocol):
    def request_recording(self, quote: Quote) -> bool: ...

    def buying(self, **said: object) -> None: ...
    def downloaded(self, downloads: int) -> None: ...


@dataclass(slots=True)
class Usage:
    downloads: int = 0
    handed: int = 0  # Of them, those that were brought here and cost nothing.
    openai: int = 0
    committed: bool = False
    # Film is bought beside the questions, so each has its own doubt.
    buying: bool = False
    asking: bool = False
    passes: Passes = field(default_factory=Passes)

    @property
    def uncertain(self) -> bool:
        return self.buying or self.asking

    def counters(self) -> Record:
        return {
            "downloads": self.downloads,
            "openaiMicros": self.openai,
        }

    def debited(
        self, minutes: int, limit: int, uncertain: bool = False, parted: tuple[int, int] = (0, 0)
    ) -> None:
        # Never round a partial or unconfirmed debit down and release its hold.
        paid = type(minutes) is int and minutes > 0
        if paid:
            self.committed = True
        # LiveBarn may round a half hour to 29 or 31 minutes.
        # One in parts is counted as itself: the client confirmed each part's own rounding.
        halves, theirs = parted
        single = minutes - theirs if paid else minutes
        files = (single + 15) // 30 if paid else 0
        limit -= self.handed
        require(
            integer(minutes, limit * 31)
            and files + halves <= limit
            and abs(single - files * 30) <= files,
            "charge_unconfirmed",
        )
        self.downloads = self.handed + files + halves
        self.buying = uncertain

    def add_models(self, job: Record, amount: int, uncertain: bool = False) -> None:
        # A failed later stage cannot erase any earlier provider receipts.
        require(integer(amount, job["openaiMicros"] - self.openai), "usage_exceeded")
        self.openai += amount
        if amount:  # Set, never read: film can be bought at the same moment.
            self.committed = True
        self.asking = uncertain


def _local(args: list[str], timeout: int) -> bytes:
    try:
        return subprocess.run(
            confined(args),
            env=media_env(),
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            check=True,
            timeout=timeout,
        ).stdout
    except (OSError, subprocess.SubprocessError):
        raise JobError("invalid_video") from None


def check_clip(path: Path, length: float) -> None:
    require(0 < path.stat().st_size <= CLIP_BYTES, "output_limit")
    data = json.loads(
        _local(
            [
                "ffprobe",
                "-v",
                "error",
                *_LOCAL,
                "-show_entries",
                "stream=codec_type,codec_name,duration,width,height",
                "-of",
                "json",
                str(path),
            ],
            20,
        )
    )
    streams = data["streams"]
    require(len(streams) == 1, "invalid_clip")
    stream = streams[0]
    require(
        stream["codec_type"] == "video"
        and stream["codec_name"] == "h264"
        and 0 < float(stream["duration"]) <= 60
        and abs(float(stream["duration"]) - length) <= 0.5
        and 0 < min(stream["width"], stream["height"]) <= 720
        and max(stream["width"], stream["height"]) <= 1280,
        "invalid_clip",
    )


def source_path(root: Path, relative: str) -> Path:
    path = root / relative
    require(
        not Path(relative).is_absolute()
        and ".." not in Path(relative).parts
        and path.resolve(strict=True) == path
        and path.is_file(),
        "invalid_clip",
    )
    return path


@dataclass(slots=True)
class _Video:
    pts: list[int]  # presentation order, including the original nonzero video epoch
    packets: list[int]  # presentation stamps in decoder input order
    dts: list[int]  # decode timestamps for a possible B-frame boundary
    places: list[tuple[int, int, bool]]  # byte position, size and key flag, as packets
    duration: int  # native ticks
    pixels: int
    clean: bool

    def prefix(self, pts: list[int], first: int = 0) -> int:
        # Unique PTS make the running maximum an exact test. The first N
        # packets contain precisely the first N pictures iff their largest
        # timestamp is that of picture N. Never copy a future reference. From a
        # later packet, no picture after it may be shown before it, nor one before it after.
        stored = self.packets[first:]
        if not self.clean or len(pts) > len(stored) or pts[0] != min(stored):
            return 0
        count = 0
        latest = pts[0]
        for i, (stamp, packet) in enumerate(zip(pts, stored, strict=False)):
            latest = max(latest, packet)
            if latest == stamp:
                count = i + 1
        return count


def _video(source: Source) -> _Video:
    # Inspect only the selected track's timing table. A block is at most 30 min
    # plus one second of provider tolerance. Bound packet counts even on bad input.
    limit = min(source.duration_ms, 1_801_000) * 120 // 1000 + 120
    data = _local(
        [
            "ffprobe",
            "-v",
            "error",
            *_LOCAL,
            *_limits(source),
            "-select_streams",
            "v:0",
            "-read_intervals",
            f"%+#{limit + 1}",
            "-show_entries",
            (
                "packet=pts,dts,duration,size,pos,flags:packet_side_data=:"
                "stream=index,codec_name,width,height,pix_fmt,duration_ts,nb_frames:stream_side_data="
            ),
            "-of",
            "csv=p=1",
            str(source.path),
        ],
        60,
    )
    pts: list[int] = []
    dts: list[int] = []
    places: list[tuple[int, int, bool]] = []
    count = duration = pixels = 0
    clean = True
    last = None
    try:
        for line in data.splitlines():
            row = line.split(b",")
            if row[0] == b"packet":
                count += 1
                require(count <= limit, "input_limit")
                require(b"C" not in row[6], "invalid_video")
                if b"D" in row[6]:  # edit-list preroll is not a displayed frame
                    clean = False
                    continue
                p = int(row[1])
                if not pts:
                    clean &= b"K" in row[6]
                pts.append(p)
                places.append((int(row[5]), int(row[4]), b"K" in row[6]))
                if row[2] != b"N/A":
                    dts.append(int(row[2]))
                if last is None or p > last[0]:
                    last = (p, int(row[3]) if row[3] != b"N/A" else 0)
            elif row[0] == b"stream":
                pixels = int(row[3]) * int(row[4])
                duration = int(row[6])
                clean &= row[2] == b"h264" and row[7] == str(count).encode()
                # A separate edge encode can join only the first track, in
                # its original pixel format and on a known decode clock.
                # FFmpeg calls film with the full range of levels yuvj420p.
                known = row[5] in (b"yuv420p", b"yuvj420p")
                if row[1] != b"0" or not known or len(dts) != count:
                    dts.clear()
    except (ValueError, IndexError):
        raise JobError("invalid_video") from None
    if last is None:
        raise JobError("invalid_video")
    packets = pts
    pts = sorted(packets)
    tail = last[0] - pts[0] + last[1]
    # A camera that stores pictures out of order adds up their lengths in that order. A pause
    # just before the last one leaves it too little of the stated length, or nothing.
    if 0 < tail - duration < 1.5 * source.frame_ticks:
        duration = tail
    require(
        0 < pixels <= source.max_pixels
        and len(set(pts)) == len(pts)
        and pts[-1] - pts[0] < duration
        and source.time_base.numerator == 1,
        "invalid_video",
    )
    # An edit list can declare more time than the last presented packet.
    # Never stretch that packet to make the recording appear complete.
    clean &= tail == duration
    if last[1] > 0:
        duration = min(duration, tail)
    return _Video(pts, packets, dts, places, duration, pixels, clean)


def _shrinks(source: Source) -> bool:
    return bool(source.panorama and source.panorama.size != source.panorama.native)


def _encode_cut(
    source: Source,
    pts: list[int],
    stop: int,
    pixels: int,
    available: int,
    *,
    edge: bool = False,
    lead: int | None = None,
) -> list[str]:
    # Shrink a panorama above the common limit once, here, so that the scan, the
    # archive and the clips never read it at full size. Measured on two
    # processors with 7552x3776 film: 1.8 s for each second here, then 0.9 s for
    # the archive, which took 2.5 s at full size and would outlast its limit. A
    # slower preset would outlast this cut's own limit.
    scale, preset = "", "veryfast"
    if source.panorama and _shrinks(source):
        w, h = source.panorama.size
        pixels = w * h
        scale, preset = f",scale={w}:{h}:flags=area", "ultrafast"
    # A short cut can fit even as lossless H.264. For long Pano cuts constrain
    # CRF by this block's byte budget, including a VBV burst and mux space.
    # A piece joined to copied pictures has their `lead`: how many frames their
    # decode clock runs ahead of the presentation clock.
    if lead is not None:
        quality = ["-bf", "0", "-x264-params", f"repeat-headers=1:sps-id={_HEAD_SETS}"]
    if edge:
        # QP 0 switches x264 to High 4:4:4 Predictive. Switching to that
        # lossless profile midway through a 4:2:0 stream breaks some decoders.
        quality = ["-qp", "1", "-bf", "0", "-x264-params", "repeat-headers=1"]
    elif lead is None and len(pts) * pixels * 3 + 65536 <= available:
        quality = ["-qp", "0"]
    else:
        seconds = float((stop - pts[0]) * source.time_base)
        burst = min(1, max(1 / source.fps, seconds / 16))
        rate = min(100_000_000, int(available * 0.95 * 8 / (seconds + burst)))
        require(rate >= 1000, "input_limit")
        capped = ["-crf", "14", "-maxrate", str(rate), "-bufsize", str(int(rate * burst))]
        quality = capped if lead is None else [*capped, *quality]
    # Use a frame-sized encoder tick for steady cuts. With a much finer
    # container tick, FFmpeg 5 can report N/A durations on reordered packets,
    # including a newly encoded tail. The muxer still uses the original clock.
    steady = _steady(pts, stop, source.frame_ticks)
    encoder_tick = source.time_base * (source.frame_ticks if steady else 1)
    # setpts clears frame durations in FFmpeg 7, so give the last packet one.
    step = source.time_base * source.frame_ticks
    dts = f"DTS-{lead}" if lead else "DTS"
    timing = [
        "-bsf:v",
        f"setts=pts=PTS:dts={dts}:duration='if(DURATION,DURATION,{step}/TB)'",
    ]
    # Keep variable timestamps in presentation order so the last packet
    # can retain its exact duration.
    if not steady:
        timing = [
            "-bf",
            "0",
            "-bsf:v",
            f"setts=duration='if(eq(N,{len(pts) - 1}),{stop - pts[-1]},DURATION)'",
        ]
    return [
        "-vf",
        (
            f"settb={source.time_base},trim=start_pts={pts[0]}:end_pts={stop},"
            f"setpts=PTS-STARTPTS{scale}"
        ),
        "-fps_mode",
        "passthrough",
        "-enc_time_base",
        str(encoder_tick),
        "-c:v",
        "libx264",
        "-preset",
        preset,
        *quality,
        "-threads:v",
        "2",
        *timing,
    ]


def _steady(pts: list[int], stop: int, step: int) -> bool:
    return stop - pts[0] == len(pts) * step and all(
        p == pts[0] + i * step for i, p in enumerate(pts)
    )


def _input(source: Source, first: int | None = None) -> list[str]:
    seek = float(first * source.time_base) - source.container_start - 1 if first else 0
    seek_args = ["-ss", f"{seek:.6f}"] if seek > 0 else []
    return [*_LOCAL, *_limits(source), *seek_args, "-i", str(source.path)]


def _mux(
    source: Source,
    path: Path,
    pts: list[int],
    stop: int,
    available: int,
    inputs: list[str],
    codec: list[str],
) -> Source:
    _local(
        [
            "ffmpeg",
            "-nostdin",
            "-v",
            "error",
            "-xerror",
            "-copyts",
            "-filter_threads",
            "1",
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
            "-write_tmcd",
            "0",
            *codec,
            "-frames:v",
            str(len(pts)),
            "-video_track_timescale",
            str(source.time_base.denominator),
            "-movie_timescale",
            str(source.time_base.denominator),
            "-fs",
            str(available),
            str(path),
        ],
        60 + ceil((5 if _shrinks(source) else 4) * (stop - pts[0]) * source.time_base),
    )
    require(0 < path.stat().st_size <= available, "input_limit")
    actual = probe(
        0, {"path": str(path), "angle": "rink", "offset": 0}, ordered=source.ordered
    )
    output = _video(actual)
    require(
        output.clean
        and actual.time_base == source.time_base
        and output.duration == stop - pts[0]
        and len(output.pts) == len(pts)
        and all(p - pts[0] == q - output.pts[0] for p, q in zip(pts, output.pts, strict=True)),
        "incomplete",
    )
    actual.origin = output.pts[0]
    return actual


def _edge_pixels(source: Source, offset: int, count: int) -> list[bytes]:
    # Verify that the in-band H.264 parameters took effect. A splice can
    # have perfect packet timing yet decode differently after the switch.
    first = source.origin + offset
    data = _local(
        [
            "ffmpeg",
            "-nostdin",
            "-v",
            "error",
            "-xerror",
            "-copyts",
            *_input(source, first),
            "-map",
            "0:v:0",
            "-vf",
            f"settb={source.time_base},trim=start_pts={first}",
            "-fps_mode",
            "passthrough",
            "-frames:v",
            str(count),
            "-threads:v",
            "1",
            "-f",
            "framehash",
            "pipe:1",
        ],
        60,
    )
    hashes = [
        line.rsplit(b",", 1)[-1] for line in data.splitlines() if not line.startswith(b"#")
    ]
    require(len(hashes) == count, "incomplete")
    return hashes


def _concat(
    source: Source,
    manifest: Path,
    path: Path,
    pts: list[int],
    stop: int,
    available: int,
    *,
    annexb: bool = False,
) -> Source:
    # `annexb` puts each file's own parameter sets before its key pictures.
    inputs = [
        *_limits(source),
        "-protocol_whitelist",
        "file",
        "-format_whitelist",
        "concat,mov,mp4,m4a,3gp,3g2,mj2",
        "-codec_whitelist",
        CODECS,
        "-f",
        "concat",
        "-safe",
        "1",
        "-auto_convert",
        "1" if annexb else "0",
        "-i",
        str(manifest),
    ]
    codec = ["-c:v", "copy", "-bsf:v", "setts=pts=PTS-STARTPTS:dts=DTS-STARTPTS"]
    return _mux(source, path, pts, stop, available, inputs, codec)


def _starts_anew(film: BinaryIO, at: int, size: int) -> bool:
    """Whether the packet here is a picture that needs none before it (IDR, type 5)."""
    end = at + size
    while at + 5 <= end:
        film.seek(at)
        unit = film.read(5)
        if len(unit) < 5:
            break
        if 1 <= unit[4] & 0x1F <= 5:
            return unit[4] & 0x1F == 5
        length = int.from_bytes(unit[:4], "big")
        if not length:
            break
        at += 4 + length
    return False


def _key_after(source: Source, video: _Video, first: int, last: int) -> int | None:
    """The packet of the first key picture shown from `first` to `last`, if a copy can start.

    It and every later one there must need no earlier picture, so that a reader
    may also start at any of them.
    """
    found = None
    with source.path.open("rb") as film:
        for i, (stamp, (at, size, key)) in enumerate(
            zip(video.packets, video.places, strict=True)
        ):
            if key and first <= stamp <= last:
                if not _starts_anew(film, at, size):
                    return None
                if found is None:
                    found = i
    return found


def _coding(source: Source, path: Path) -> Record:
    """What two parts of one H.264 track must share."""
    data = _local(
        [
            "ffprobe",
            "-v",
            "error",
            *_LOCAL,
            *_limits(source),
            "-select_streams",
            "v:0",
            "-show_entries",
            (
                "stream=codec_name,profile,level,width,height,pix_fmt,sample_aspect_ratio,"
                "field_order,color_range,color_space,color_transfer,color_primaries,"
                "chroma_location:stream_side_data="
            ),
            "-of",
            "json",
            str(path),
        ],
        20,
    )
    streams = json.loads(data).get("streams")
    require(isinstance(streams, list) and len(streams) == 1, "invalid_video")
    # H.264 film that names no chroma position has it on the left.
    return {k: v for k, v in streams[0].items() if (k, v) != ("chroma_location", "left")}


def _join_plan(
    source: Source, video: _Video, pts: list[int], stop: int
) -> tuple[int, int, int, int, Record] | None:
    """How a cut that starts inside the film can copy most of it, or None.

    The packet of its first key picture, how many pictures come before that one, how
    many are copied from it, how many ticks their decode clock runs ahead, and the
    film's coding. None too where more than half would be encoded anew: a join that
    then failed its check would cost that work twice. Steps must be exactly alike:
    where a clock rounds them, FFmpeg 7.1 can end the joined film a tick short.
    """
    frame = source.frame_ticks
    if (
        _shrinks(source)
        or not video.clean
        or not video.dts
        or source.time_base.denominator > 1_000_000
        or not pts
        or not _steady(pts, stop, frame)
    ):
        return None
    try:
        key = _key_after(source, video, pts[0], pts[-1])
        if key is None:
            return None
        head = bisect_left(pts, video.packets[key])
        copied = video.prefix(pts[head:], key)
        rest = len(pts) - head - copied
        ahead = video.packets[key] - video.dts[key]
        if not copied or rest > 16 or 2 * (head + rest) > len(pts):
            return None
        if ahead < 0 or ahead % frame:
            return None
        coding = _coding(source, source.path)
    except (OSError, ValueError, JobError, VisionError):
        return None
    if (
        coding.get("codec_name") != "h264"
        or coding.get("profile") not in _PROFILES
        or not isinstance(coding.get("level"), int)
    ):
        return None
    return key, head, copied, ahead, coding


def _join_head(
    source: Source,
    video: _Video,
    path: Path,
    pts: list[int],
    stop: int,
    available: int,
) -> bool:
    """A cut that starts inside the film: encode up to its next key picture, copy the rest.

    The pieces are those new pictures, the copied ones, and, where the cut ends inside
    a run of B frames, its last few pictures encoded anew. False leaves no output, and
    the whole cut is then encoded.
    """
    plan = _join_plan(source, video, pts, stop)
    if plan is None:
        return False
    key, head, copied, ahead, coding = plan
    tick = source.time_base
    tail = pts[head:]
    rest = tail[copied:]
    try:
        # What the copied pictures take is not there for the new ones.
        spare = available - sum(size for _, size, _ in video.places[key : key + copied])
        with tempfile.TemporaryDirectory(dir=path.parent) as tmp:
            folder = Path(tmp)
            (folder / "original.mp4").hardlink_to(source.path)

            def encode(name: str, piece: list[int], end: int, budget: int) -> Source:
                codec = _encode_cut(
                    source, piece, end, video.pixels, budget, lead=ahead // source.frame_ticks
                )
                codec += ["-profile:v", _PROFILES[coding["profile"]]]
                codec += ["-level", str(coding["level"] / 10)]
                made = _mux(
                    source,
                    folder / name,
                    piece,
                    end,
                    budget,
                    _input(source, piece[0]),
                    codec,
                )
                require(_coding(source, made.path) == coding, "incomplete")
                return made

            lines = ["ffconcat version 1.0"]
            new = end = None
            if head:
                new = encode("head.mp4", pts[:head], tail[0], spare)
                spare -= new.path.stat().st_size
                lines += ["file head.mp4", f"duration {float((tail[0] - pts[0]) * tick):.6f}"]
            # Up, so that the seek finds this key picture and not the one before.
            lines += ["file original.mp4", f"inpoint {ceil(tail[0] * tick * 1_000_000)}us"]
            if key + copied < len(video.dts):
                lines.append(f"outpoint {floor(video.dts[key + copied] * tick * 1_000_000)}us")
            if rest:
                end = encode("end.mp4", rest, stop, spare)
                lines += [f"duration {float((rest[0] - tail[0]) * tick):.6f}", "file end.mp4"]
            manifest = folder / "join.ffconcat"
            manifest.write_text("\n".join(lines) + "\n", encoding="ascii")
            joined = folder / "joined.mp4"
            output = _concat(source, manifest, joined, pts, stop, available, annexb=True)
            # The last new pictures and the first copied ones decode as their own.
            # A decoder that orders them wrongly does so just after the splice.
            near = max(0, head - 4)
            copies = min(copied, 32)
            expected = _edge_pixels(new, pts[near] - pts[0], head - near) if new else []
            expected += _edge_pixels(source, tail[0], copies)
            require(
                _edge_pixels(output, pts[near] - pts[0], head - near + copies) == expected,
                "incomplete",
            )
            if end:
                require(
                    _edge_pixels(end, 0, len(rest))
                    == _edge_pixels(output, rest[0] - pts[0], len(rest)),
                    "incomplete",
                )
            joined.rename(path)
            return True
    except (OSError, ValueError, JobError, VisionError):
        return False


def _join_edge(
    source: Source,
    video: _Video,
    path: Path,
    pts: list[int],
    stop: int,
    available: int,
    prefix: int,
) -> bool:
    # A cut inside a run of B frames can need an excluded reference.
    # Decode that reference privately. Replace only the dependent pictures
    # with a self-contained IDR sequence on the same presentation clock.
    tail = pts[prefix:]
    tick = source.time_base
    spare = available - source.path.stat().st_size
    if (
        not video.dts
        or not 1 <= len(tail) <= 16
        or (tail[0] - pts[0]) * tick < 1
        or spare < len(tail) * video.pixels * 3 + 65536
        or tick.denominator > 1_000_000
    ):
        return False
    try:
        with tempfile.TemporaryDirectory(dir=path.parent) as tmp:
            folder = Path(tmp)
            # Fixed local names only. A hard link avoids another full-size
            # recording while the output and original coexist.
            (folder / "original.mp4").hardlink_to(source.path)
            edge = _mux(
                source,
                folder / "edge.mp4",
                tail,
                stop,
                spare,
                _input(source, tail[0]),
                _encode_cut(source, tail, stop, video.pixels, spare, edge=True),
            )
            # concat cuts on absolute DTS, but places the second file at
            # a relative PTS. Audio can start before the first video frame.
            cut = floor(video.dts[prefix] * tick * 1_000_000)
            elapsed = float(tail[0] * tick) - source.container_start
            manifest = folder / "join.ffconcat"
            manifest.write_text(
                "ffconcat version 1.0\nfile original.mp4\n"
                f"outpoint {cut}us\nduration {elapsed:.6f}\nfile edge.mp4\n",
                encoding="ascii",
            )
            joined = folder / "joined.mp4"
            output = _concat(source, manifest, joined, pts, stop, available)
            require(
                _edge_pixels(edge, 0, len(tail))
                == _edge_pixels(output, tail[0] - pts[0], len(tail)),
                "incomplete",
            )
            joined.rename(path)
            return True
    except (OSError, JobError, VisionError):
        # Unusual interleaving or an incompatible muxer must never leave
        # an unchecked splice. The original is still available locally.
        return False


def _cut_pictures(source: Source, video: _Video, block: Block) -> tuple[list[int], int, Fraction]:
    """The pictures of a block's cut, the stamp at which they end, and the end asked for."""
    # The quote is relative to the first video exposure. Audio may precede
    # that exposure. Neither the container epoch nor average FPS defines a cut.
    origin = video.pts[0]
    tick = source.time_base * 1000
    requested_end = min(video.duration * tick, Fraction(block.trim_end_ms))
    first = bisect_left(video.pts, origin + ceil(block.trim_start_ms / tick))
    end = origin + floor(requested_end / tick)
    # Keep only complete exposure intervals. Never round an NTSC tail up.
    stop = (
        origin + video.duration
        if end == origin + video.duration
        else video.pts[bisect_right(video.pts, end) - 1]
    )
    return video.pts[first : bisect_left(video.pts, stop)], stop, requested_end


def _trim(
    item: Recording,
    path: Path,
    start_ms: int,
    available: int,
    *,
    pano: bool = False,
    shrink: bool = True,
) -> Record:
    block = item.filmed(item.block)
    require(available > 0, "input_limit")
    source = probe(0, {"path": str(item.path), "angle": "rink", "offset": 0}, ordered=pano)
    # The directory can be wrong about a rink. Stop before hours of work and the review.
    require(shrink or not _shrinks(source), "too_long")
    video = _video(source)
    origin = video.pts[0]
    tick = source.time_base * 1000
    pts, stop, requested_end = _cut_pictures(source, video, block)
    require(
        requested_end > block.trim_start_ms
        and requested_end + MAX_SHORTFALL_MS >= block.trim_end_ms,
        "incomplete",
    )
    covered = requested_end - block.trim_start_ms
    # Use the replay clock's pause threshold. A long held final picture
    # can make a truncated recording advertise the full requested duration.
    require(
        pts
        and covered - 2000 / source.fps - 1 <= (stop - pts[0]) * tick <= covered
        and (stop - pts[-1]) * source.time_base <= max(0.375, 1.8 / source.fps),
        "incomplete",
    )
    offset = Fraction(block.start_ms - start_ms, 1000) + (pts[0] - origin) * source.time_base
    # Keep complete variable-rate streams intact. Truncating their decode
    # timeline can shorten the muxed track across a pause even when every
    # requested PTS is present, so explicitly encode those partial cuts.
    entire = len(pts) == len(video.pts)
    copied = not _shrinks(source) and (entire or _steady(pts, stop, source.frame_ticks))
    prefix = video.prefix(pts) if copied else 0
    if prefix == len(pts):
        _mux(source, path, pts, stop, available, _input(source), ["-c:v", "copy"])
    elif not (
        _join_edge(source, video, path, pts, stop, available, prefix)
        if prefix
        else _join_head(source, video, path, pts, stop, available)
    ):
        times.low("joined", 0)
        codec = _encode_cut(source, pts, stop, video.pixels, available)
        _mux(source, path, pts, stop, available, _input(source, pts[0]), codec)
    else:
        times.low("joined", 1)
    item.path.unlink()
    return {"path": str(path), "angle": "rink", "offset": float(offset)}


def _validate_blocks(blocks: tuple[Block, ...], start: int, end: int) -> None:
    # The film may begin or end a moment inside the game, where a recording does.
    late = (
        bool(blocks) and not blocks[0].trim_start_ms and 0 < blocks[0].start_ms - start <= OVERRUN
    )
    cursor = blocks[0].start_ms if late else start
    for block in blocks:
        # One file for each half hour LiveBarn charges.
        size = block.end_ms - block.start_ms
        require(
            29 * 60_000 < size <= HALF_HOUR + OVERRUN
            and 0 <= block.trim_start_ms < block.trim_end_ms <= size
            and block.start_ms + block.trim_start_ms == cursor,
            "incomplete",
        )
        cursor = block.start_ms + block.trim_end_ms
    early = (
        bool(blocks)
        and blocks[-1].start_ms + blocks[-1].trim_end_ms == blocks[-1].end_ms
        and 0 < end - cursor <= OVERRUN
    )
    require(cursor == end or early, "incomplete")


def _encoded_ms(item: Recording, pano: bool) -> int:
    """How much of this recording may be encoded. A whole one is copied unless it shrinks.

    One that starts later is encoded only up to its next key picture, where it can be.
    """
    block = item.filmed(item.block)
    length = block.trim_end_ms - block.trim_start_ms
    if pano or block.trim_start_ms:
        raw = {"path": str(item.path), "angle": "rink", "offset": 0}
        source = probe(0, raw, ordered=pano)
        if pano and _shrinks(source):
            return length
        if block.trim_start_ms:
            video = _video(source)
            pts, stop, _ = _cut_pictures(source, video, block)
            plan = _join_plan(source, video, pts, stop)
            if plan:
                head = plan[1]
                return min(length, ceil((pts[head] - pts[0]) * source.time_base * 1000))
    return length if length < block.end_ms - block.start_ms else 0


def _time_to_shrink(job: Record) -> bool:
    length = job["endsAt"] - job["startsAt"]
    return "windowSeconds" not in job or length * _SHRINK_SECONDS <= job["windowSeconds"]


def _rows(value: object) -> list[Record]:
    return [row for row in value if isinstance(row, dict)] if isinstance(value, list) else []


def _listed_large(session: Session, surface_id: int) -> bool:
    """Whether the public directory lists this rink with film that must be shrunk.

    An answer that fails or makes no sense says no. The film itself is checked again.
    """
    try:
        venues = Transport(session).api("/staticdata/venues")
    except LiveBarnError:
        return False
    sizes = [
        (size.get("width"), size.get("height"))
        for venue in _rows(venues)
        for surface in _rows(venue.get("surfaces"))
        if surface.get("id") == surface_id
        for size in _rows(surface.get("renditions"))
    ]
    return any(type(w) is int and type(h) is int and w * h > MAX_PIXELS for w, h in sizes)


def _placed(quote: Quote, start: int) -> list[Record]:
    """Where the film of each half hour lies in the game, which starts at `start`."""
    blocks = map(filmed, quote.blocks, quote.holes or repeat(()))
    return [
        {
            "angle": "rink",
            "offset": (b.start_ms + b.trim_start_ms - start) / 1000,
            "seconds": (b.trim_end_ms - b.trim_start_ms) / 1000,
        }
        for b in blocks
    ]


def _authorize(
    job: Record,
    available: int,
    gate: RecordingGate | None,
    handed: Sequence[Half] = (),
) -> tuple[LiveBarn, Quote]:
    """Sign in, ask what the recording costs and have the caller allow it.

    The half hours that were `handed` over are the recording's first and are not paid.
    """
    recording = job["recording"]
    start, end = job["startsAt"] * 1000, job["endsAt"] * 1000
    limit = job["downloads"]
    require(available > 0, "input_limit")
    require(len(plan_blocks(start, end)) <= limit, "insufficient_allowance")
    email, password = job.get("livebarnEmail"), job.get("livebarnPassword")
    if not isinstance(email, str) or not isinstance(password, str) or not email or not password:
        raise JobError("unauthorized")
    try:
        session = sign_in(email, password)
        # A connection lost between the parts of a half hour must not waste the paid ones.
        limits = Limits(waits=SAVERS.waits, paid_seconds=SAVERS.paid_seconds)
        client = LiveBarn(session, limits=limits)
        quote = client.quote(
            recording["venue"], recording["surface"], start, end, view=recording["view"]
        )
        large = (
            quote.view == "pano"
            and not _time_to_shrink(job)
            and _listed_large(session, quote.surface_id)
        )
    except LiveBarnError as error:
        if error.step:
            print(f"livebarn_refused_{error.step}", file=sys.stderr)
        raise
    require(not large, "too_long")
    require(
        quote.remaining_minutes >= (len(quote.blocks) - len(handed)) * 30
        and quote.required_minutes <= limit * 30,
        "insufficient_allowance",
    )
    require((quote.game_start_ms, quote.game_end_ms) == (start, end), "invalid_interval")
    require(quote.view == recording["view"], "invalid_location")
    _validate_blocks(quote.blocks, start, end)
    # What was handed over must be this recording's film, not another's.
    placed = _placed(quote, start)[: len(handed)]
    require(
        len(placed) == len(handed)
        and all(
            abs(half.offset - row["offset"]) <= _HANDED_APART
            and abs(half.offset + half.seconds - row["offset"] - row["seconds"])
            <= _HANDED_APART
            for half, row in zip(handed, placed, strict=True)
        ),
        "invalid_interval",
    )
    if gate is None or gate.request_recording(quote) is not True:
        raise JobError("recording_conflict")
    return client, quote


def _parted(files: Sequence[Recording]) -> tuple[int, int]:
    """The half hours that were bought in parts, and what those cost."""
    theirs = [f.charged_minutes for f in files if f.holes]
    return len(theirs), sum(theirs)


def _download(
    job: Record, raw: Path, available: int, usage: Usage, gate: RecordingGate | None
) -> tuple[Recording, ...]:
    limit = job["downloads"]
    client, quote = _authorize(job, available, gate)
    assert gate is not None
    usage.buying = True
    try:
        with times.span("download"):
            files = client.download(quote, raw, max_minutes=limit * 30, max_bytes=available)
    except LiveBarnError as error:
        usage.debited(error.charged_minutes, limit, error.uncertain, error.parted)
        raise
    usage.debited(sum(f.charged_minutes for f in files), limit, parted=_parted(files))
    require(
        tuple(f.block for f in files) == quote.blocks
        and len(files) == usage.downloads
        and sum(f.path.stat().st_size for f in files) <= available,
        "incomplete",
    )
    gate.downloaded(usage.downloads)
    return files


def _shown_shape(source: Source, pano: bool) -> tuple[tuple[int, int] | None, float] | None:
    """Which picture of the whole rink a film shows. A panorama must show one."""
    shape = source.panorama if pano else None
    require(not pano or shape, "invalid_video")
    # The span alone is not enough: every shape without one has none.
    return (shape.span, round(shape.native[0] / shape.native[1], 2)) if shape else None


class Halves:
    """The half hours of a recording with no upload beside it, handed on one by one.

    They are bought and cut here, or `film` brings them from where that was done: all, or
    the first of them and the rest is bought. `order`
    stays None for a job that waits for all of its files.
    """

    def __init__(self, film: Film | None = None, *, fetch: bool = False) -> None:
        self.film = film
        # Download, cut and stand by.
        self.fetch = fetch
        self.order: Arrivals | None = None
        self.held = 0  # Handed over or bought.
        self.fetching = False
        self._blocks: list[Record] = []
        self._listed: list[int] = []
        self._shown: tuple[object, ...] | None = None  # The shape of all of them.
        self._threads: list[Thread] = []
        self._error: BaseException | None = None
        self._unwanted = Event()

    def records(self, inputs: list[Record], until: float | None = None) -> Iterator[Record]:
        """Each input as a file, in order, waiting for the ones not yet here."""
        assert self.order is not None
        for i in range(self.order.count):
            yield {**inputs[i], **self.order.wait(i, until)}

    def stop(self, error: BaseException) -> None:
        """Nobody wants the rest: no more is bought, and whoever waits gets `error`."""
        self._unwanted.set()
        if self.order is not None:
            self.order.fail(error)

    def listed(self, parts: int) -> None:
        """The replay now holds `parts` files, the next half hour's included."""
        self._listed.append(parts)

    def handed(self, i: int) -> list[tuple[Path, Piece]]:
        """The replay's parts of a half hour that came as such. None for a bought one."""
        return self.film.handed(i) if self.film else []

    def told(self) -> bool:
        """Whether the replay is past what was handed over: the caller knows all that."""
        return len(self._listed) >= (len(self.film.halves) if self.film else 0)

    def said(self) -> Record:
        """What the status says of the half hours beside the replay's index.

        `halves` are the times of all of them, as `/run` takes them in `film`.
        """
        halves = [{k: b[k] for k in ("offset", "seconds")} for b in self._blocks]
        return {"fetching": self.fetching, "fetched": list(self._listed), "halves": halves}

    def close(self) -> bool:
        """Wait for the download and the cuts to end. False if one of them did not."""
        for thread in self._threads:
            thread.join(HALF_WAIT)
        return not any(thread.is_alive() for thread in self._threads)

    def check(self) -> None:
        """Raise what went wrong after the last half hour was handed on."""
        require(self.close(), "time_limit")
        if self._error:
            raise self._error

    def examine(self, job: Record) -> None:
        """Wait for all that is handed over and look at it, before anything is paid."""
        pano = job["recording"]["view"] == "pano"
        for i, half in enumerate(self.film.halves if self.film else []):
            assert self.film is not None
            record = {"angle": "rink", **self.film.wait(i)}
            source = probe(i, record, panorama=pano, ordered=pano)
            short = abs(source.duration_ms / 1000 - half.seconds) > _HANDED_APART
            shown = _shown_shape(source, pano)
            require(not short and (i == 0 or shown == self._shown), "invalid_video")
            self._shown = shown

    def arrived(self, job: Record) -> list[Record]:
        """The inputs of a film that is brought here, once its first half hour is."""
        assert self.film is not None
        self.order = self.film
        self._blocks = [
            {"angle": "rink", "offset": b.offset, "seconds": b.seconds}
            for b in self.film.halves
        ]
        self.held = len(self._blocks)
        return self._first()

    def buy(
        self,
        job: Record,
        raw: Path,
        available: int,
        usage: Usage,
        gate: RecordingGate,
        client: LiveBarn,
        quote: Quote,
    ) -> list[Record]:
        """Buy and cut beside whatever follows. Returns once the first half hour is there.

        Those the film brings are not bought.
        """
        start = job["startsAt"] * 1000
        count = len(quote.blocks)
        self.order = order = self.film or Arrivals(count)
        order.count = count
        self.held = here = len(self.film.halves) if self.film else 0
        if self._unwanted.is_set():
            order.fail(VisionError("incomplete"))
        self._blocks = _placed(quote, start)
        self.fetching = here < count
        # Before any count of downloads: the caller must know that half hours are to come.
        gate.buying(**self.said())
        if here == count:
            gate.downloaded(here)
            return self._first()
        pano = job["recording"]["view"] == "pano"
        shrink = _time_to_shrink(job)
        limit = job["downloads"]
        bought: Queue[Recording | BaseException] = Queue()

        def each(item: Recording) -> None:
            self.held += 1
            bought.put(item)

        def download() -> None:
            usage.buying = True
            try:
                try:
                    with times.span("download"):
                        files = client.download(
                            quote,
                            raw,
                            max_minutes=(limit - here) * 30,
                            max_bytes=available,
                            each=each,
                            wanted=lambda: not self._unwanted.is_set(),
                            skip=here,
                        )
                except LiveBarnError as error:
                    usage.debited(error.charged_minutes, limit, error.uncertain, error.parted)
                    raise
                usage.debited(sum(f.charged_minutes for f in files), limit, parted=_parted(files))
                require(
                    tuple(f.block for f in files) == quote.blocks[here:]
                    and here + len(files) == usage.downloads,
                    "incomplete",
                )
                # A download that told of none of its files hands them on here.
                for item in files[self.held - here :]:
                    each(item)
                self.fetching = False
                gate.downloaded(usage.downloads)
            except BaseException as error:  # noqa: BLE001 - whoever waits must hear of it
                self._error = self._error or error
                bought.put(error)
            finally:
                self.fetching = False

        def cut() -> None:
            left = available
            # Each file has its own room, which no later file changes.
            share = available // count
            try:
                for i in range(here, count):
                    item = bought.get(timeout=HALF_WAIT)
                    if isinstance(item, BaseException):
                        raise item
                    size = item.path.stat().st_size
                    target = raw / f"rink-{i}.mp4"
                    with times.span("cut"):
                        record = _trim(
                            item,
                            target,
                            start,
                            max(share, size + size // 8),
                            pano=pano,
                            shrink=shrink,
                        )
                    left -= target.stat().st_size
                    require(left >= 0, "input_limit")
                    # What the search was told of the first camera must hold for all.
                    if pano:
                        shown = _shown_shape(probe(0, record, panorama=True, ordered=True), pano)
                        require(i == 0 or shown == self._shown, "invalid_video")
                        self._shown = shown
                    order.give(i, record)
            except Empty:
                self._error = self._error or JobError("time_limit")
                self.stop(self._error)
            except BaseException as error:  # noqa: BLE001 - whoever waits must hear of it
                self._unwanted.set()
                self._error = self._error or error
                order.fail(error)

        self._threads = [Thread(target=download), Thread(target=cut)]
        for thread in self._threads:
            thread.start()
        return self._first()

    def _first(self) -> list[Record]:
        assert self.order is not None
        return [{"angle": "rink", **self.order.wait(0)}, *map(dict, self._blocks[1:])]


def _saved(job: Record, raw: Path) -> tuple[Recording, ...]:
    """The store's pieces of this recording, each cut to the job's own time and up to the next."""
    start, end = job["startsAt"] * 1000, job["endsAt"] * 1000
    films = []
    for i, piece in enumerate(job["saved"], len(job["feeds"])):
        path = raw / str(i)
        source = probe(0, {"path": str(path), "angle": "rink", "offset": 0}, ordered=True)
        require(abs(source.duration_ms - piece["seconds"] * 1000) <= 1000, "incomplete")
        # The last whole millisecond is rounded: one more keeps the last picture.
        films.append((start + round(piece["offset"] * 1000), source.duration_ms + 1, path))
    films.sort(key=lambda film: film[0])
    files = []
    cursor = start
    for i, (at, length, path) in enumerate(films):
        until = min(at + length, end, *(film[0] for film in films[i + 1 : i + 2]))
        if until <= max(at, cursor):
            path.unlink()
            continue
        block = Block(at, at + length, max(at, cursor) - at, until - at)
        files.append(Recording(path, block, path.stat().st_size, "", 0))
        cursor = until
    return tuple(files)


def acquire(
    job: Record,
    raw: Path,
    usage: Usage,
    gate: RecordingGate | None,
    halves: Halves | None = None,
) -> list[Record]:
    """ffprobe each local upload before requesting even a recording quote.

    With `halves`, a recording with no upload beside it is handed on half hour by half
    hour: every input after the first may still be without a `path`.
    """
    if "again" in job:
        inputs = again.joined(job, raw, lambda: getattr(gate, "closing", False))
        usage.committed = True
        return inputs
    feeds = job["feeds"]
    staged = len(feeds) + len(job.get("saved", []))
    require(set(raw.iterdir()) == {raw / str(i) for i in range(staged)}, "invalid_input")
    inputs: list[Record] = []
    available = MAX_BYTES
    seconds = job["endsAt"] - job["startsAt"]
    duration = seconds * 1000 if job.get("recording") else 0
    for i, feed in enumerate(feeds):
        path = raw / str(i)
        source = {"path": str(path), "angle": feed["angle"], "offset": feed["offset"]}
        info = probe(i, source)
        require(info.duration_ms <= feed["seconds"] * 1000, "input_limit")
        duration += info.duration_ms
        available -= path.stat().st_size
        inputs.append(source)
    require(available >= 0 and duration <= job["footageMinutes"] * 60_000, "input_limit")
    if job.get("recording") and halves is not None and staged == 0:
        brought = halves.film.halves if halves.film else []
        # Held, though not bought here: nothing is committed for them.
        usage.downloads = usage.handed = len(brought)
        if len(brought) == job["downloads"]:
            inputs = halves.arrived(job)
        else:
            halves.examine(job)
            client, quote = _authorize(job, available, gate, brought)
            assert gate is not None
            inputs = halves.buy(job, raw, available, usage, gate, client, quote)
        usage.committed = True
        return inputs
    if job.get("recording"):
        pano = job["recording"]["view"] == "pano"
        if job.get("saved"):
            files = _saved(job, raw)
            require(files, "incomplete")
        else:
            files = _download(job, raw, available, usage, gate)
        shrink = _time_to_shrink(job)
        # Reserve the later originals before sizing each output. Share spare
        # bytes between encoded cuts so the first cannot starve the last.
        pending = sum(f.path.stat().st_size for f in files)
        lengths = [_encoded_ms(f, pano) for f in files]
        encoded = sum(lengths)
        for i, (item, length) in enumerate(zip(files, lengths, strict=True)):
            target = raw / f"rink-{i}.mp4"
            size = item.path.stat().st_size
            spare = available - pending
            if length:
                spare = spare * length // encoded
                encoded -= length
            with times.span("cut"):
                start = job["startsAt"] * 1000
                inputs.append(
                    _trim(item, target, start, size + spare, pano=pano, shrink=shrink)
                )
            pending -= size
            available -= target.stat().st_size
    usage.committed = True
    return inputs
