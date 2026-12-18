"""Bound local footage before acquisition. Only silent, short H.264 cuts leave the job."""

from __future__ import annotations

import json
import os
import subprocess
from dataclasses import dataclass
from pathlib import Path
from typing import Protocol

from livebarn import Block, LiveBarn, LiveBarnError, Quote, Recording, plan_blocks
from livebarn.signin import sign_in
from reviewer.contract import Record, integer
from vision.media import MAX_BYTES, MAX_PIXELS, probe

from .contract import JobError, require

CLIP_BYTES = 64 * 1024**2
_LOCAL = [
    "-protocol_whitelist",
    "file",
    "-f",
    "mov",
    "-enable_drefs",
    "0",
    "-use_absolute_path",
    "0",
]


class RecordingGate(Protocol):
    def request_recording(self, quote: Quote) -> bool: ...

    def downloaded(self, downloads: int) -> None: ...


@dataclass(slots=True)
class Usage:
    downloads: int = 0
    openai: int = 0
    anthropic: int = 0
    committed: bool = False
    uncertain: bool = False

    def counters(self) -> Record:
        return {
            "downloads": self.downloads,
            "openaiMicros": self.openai,
            "anthropicMicros": self.anthropic,
        }

    def debited(self, minutes: int, limit: int, uncertain: bool = False) -> None:
        # Never round a partial or unconfirmed debit down and release its hold.
        self.committed = type(minutes) is int and minutes > 0
        require(integer(minutes, limit * 30) and minutes % 30 == 0, "charge_unconfirmed")
        self.downloads = minutes // 30
        self.uncertain = uncertain

    def metered(self, job: Record, first: int, second: int, uncertain: bool = False) -> None:
        require(
            integer(first, job["openaiMicros"]) and integer(second, job["anthropicMicros"]),
            "usage_exceeded",
        )
        self.openai, self.anthropic = first, second
        self.committed |= bool(first or second)
        self.uncertain = uncertain


def _local(args: list[str], timeout: int) -> bytes:
    try:
        return subprocess.run(
            args,
            env={"PATH": os.environ.get("PATH", os.defpath)},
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


def _trim(item: Recording, path: Path, start_ms: int, available: int) -> Record:
    block = item.block
    length = block.trim_end_ms - block.trim_start_ms
    offset = (block.start_ms + block.trim_start_ms - start_ms) / 1000
    source = probe(0, {"path": str(item.path), "angle": "rink", "offset": 0})
    # A fractional frame rate (e.g. 30000/1001) can put the tail of the last
    # frame outside the reservation even when its presentation timestamp fits.
    last = length / 1000 - 1 / source.fps + 1e-6
    # Accurate input seeking decodes from the preceding keyframe and discards
    # the prefix. Stream-copy could expose frames from a different game.
    _local(
        [
            "ffmpeg",
            "-nostdin",
            "-v",
            "error",
            "-xerror",
            *_LOCAL,
            "-max_alloc",
            str(128 * 1024**2),
            "-max_pixels",
            str(MAX_PIXELS),
            "-threads",
            "2",
            "-ss",
            str(block.trim_start_ms / 1000),
            "-t",
            str(length / 1000),
            "-i",
            str(item.path),
            "-t",
            str(length / 1000),
            "-vf",
            f"select='lte(t,{last:.9f})'",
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
            "-fps_mode",
            "vfr",
            "-c:v",
            "libx264",
            "-preset",
            "veryfast",
            "-crf",
            "18",
            "-threads:v",
            "2",
            "-pix_fmt",
            "yuv420p",
            "-fs",
            str(available),
            str(path),
        ],
        60 + length // 500,
    )
    item.path.unlink()
    result = {"path": str(path), "angle": "rink", "offset": offset}
    actual = probe(0, result)
    require(
        path.stat().st_size <= available
        and length - 2000 / source.fps - 1 <= actual.duration_ms <= length,
        "incomplete",
    )
    return result


def _validate_blocks(blocks: tuple[Block, ...], start: int, end: int) -> None:
    cursor = start
    for block in blocks:
        # The adapter debits ceil(minutes). Only whole billing units are representable.
        size = block.end_ms - block.start_ms
        require(
            29 * 60_000 < size <= 30 * 60_000
            and 0 <= block.trim_start_ms < block.trim_end_ms <= size
            and block.start_ms + block.trim_start_ms == cursor,
            "incomplete",
        )
        cursor = block.start_ms + block.trim_end_ms
    require(cursor == end, "incomplete")


def _download(
    job: Record, raw: Path, available: int, usage: Usage, gate: RecordingGate | None
) -> tuple[Recording, ...]:
    recording = job["recording"]
    start, end = job["startsAt"] * 1000, job["endsAt"] * 1000
    limit = job["downloads"]
    require(available > 0, "input_limit")
    require(len(plan_blocks(start, end)) <= limit, "insufficient_allowance")
    token = job.get("livebarnToken")
    if not token:
        email, password = job.get("livebarnEmail"), job.get("livebarnPassword")
        if not isinstance(email, str) or not isinstance(password, str) or not email or not password:
            raise JobError("unauthorized")
        token = sign_in(email, password)
    require(isinstance(token, str) and token, "unauthorized")
    client = LiveBarn(token)
    quote = client.quote(
        recording["venue"], recording["surface"], start, end, view=recording["view"]
    )
    require(quote.affordable and quote.required_minutes <= limit * 30, "insufficient_allowance")
    require((quote.game_start_ms, quote.game_end_ms) == (start, end), "invalid_interval")
    require(quote.view == recording["view"], "invalid_location")
    _validate_blocks(quote.blocks, start, end)
    if gate is None or gate.request_recording(quote) is not True:
        raise JobError("recording_conflict")
    usage.uncertain = True
    try:
        files = client.download(quote, raw, max_minutes=limit * 30, max_bytes=available)
    except LiveBarnError as error:
        usage.debited(error.charged_minutes, limit, error.uncertain)
        raise
    usage.debited(sum(f.charged_minutes for f in files), limit)
    require(
        tuple(f.block for f in files) == quote.blocks
        and all(f.charged_minutes == 30 for f in files)
        and sum(f.path.stat().st_size for f in files) <= available,
        "incomplete",
    )
    gate.downloaded(usage.downloads)
    return files


def acquire(job: Record, raw: Path, usage: Usage, gate: RecordingGate | None) -> list[Record]:
    """ffprobe each local upload before requesting even a recording quote."""
    feeds = job["feeds"]
    require(set(raw.iterdir()) == {raw / str(i) for i in range(len(feeds))}, "invalid_input")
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
    if job.get("recording"):
        files = _download(job, raw, available, usage, gate)
        for i, item in enumerate(files):
            target = raw / f"rink-{i}.mp4"
            inputs.append(_trim(item, target, job["startsAt"] * 1000, available))
            available -= target.stat().st_size
    usage.committed = True
    return inputs
