"""One silent film of exactly the game or session, out of the half hours it was recorded in."""

from __future__ import annotations

import json
import math
import shutil
import subprocess
from pathlib import Path
from typing import NamedTuple

from livebarn import Block
from vision.confine import CODECS, confined

# The picture starts at the first whole picture inside the game, never before it.
MAX_WAIT_SECONDS = 20
# Pictures are stored a little out of order, so a copy stops this much before the game's end.
END_SECONDS = 0.25
# A recording may run out a little early: its last picture is at most this long before the game's end.
SHORT_SECONDS = 2
# The film program knows the same three (processor/cut.py), which is not packed with this one.
FILM = "film.mp4"
_LOCAL = ["-protocol_whitelist", "file", "-codec_whitelist", CODECS, "-max_alloc", str(128 * 1024**2)]
_FILM = [*_LOCAL, "-f", "mov", "-enable_drefs", "0", "-use_absolute_path", "0"]


class CutError(Exception):
    """A half hour could not be cut to the game."""


def _run(tool: str, arguments: list[str], seconds: int) -> bytes:
    path = shutil.which(tool)
    if not path:
        raise CutError(f"{tool} is missing.")
    try:
        return subprocess.run(
            confined([path, "-v", "error", *arguments]),
            env={},
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            timeout=seconds,
            check=True,
        ).stdout
    except (OSError, subprocess.SubprocessError):
        raise CutError("The recording could not be cut.") from None


class Picture(NamedTuple):
    """One picture in the order in which a file stores them, which is not quite the order in which they show."""

    shown: float
    place: float
    whole: bool
    hash: str


def _pictures(path: Path, *how: str) -> tuple[list[str], list[Picture]]:
    """The kinds of streams in a file, and every picture stored in it."""
    facts = json.loads(
        _run(
            "ffprobe",
            [*how, *_FILM, "-show_data_hash", "MD5", "-show_entries",
             "packet=pts_time,dts_time,flags,data_hash:stream=codec_type:format=start_time", "-of", "json", str(path)],
            600,
        )
    )  # fmt: skip
    # A file need not count from zero; everything here does.
    zero = float(facts["format"].get("start_time", 0))
    return [stream["codec_type"] for stream in facts["streams"]], [
        Picture(
            float(packet["pts_time"]) - zero,
            float(packet["dts_time"]) - zero,
            "K" in packet["flags"],
            packet["data_hash"],
        )
        for packet in facts["packets"]
    ]


def _first_picture(stored: list[Picture], start: float) -> int:
    """The first picture at or after `start` that needs no earlier one, and that no earlier one is stored behind.

    A copy keeps such a picture: a player skips it, but it is in the file."""
    first = None
    behind = math.inf
    for number in range(len(stored) - 1, -1, -1):
        if stored[number].whole and start <= stored[number].shown < behind:
            first = number
        behind = min(behind, stored[number].shown)
    if first is None or stored[first].shown > start + MAX_WAIT_SECONDS:
        raise CutError("The recording has no picture to start from.")
    return first


def cut(recording: Path, block: Block, piece: Path) -> None:
    """Copies the pictures between the block's two trims without changing them, and reads the copy back."""
    _, stored = _pictures(recording, "-select_streams", "v:0")
    end = block.trim_end_ms / 1000
    first = _first_picture(stored, block.trim_start_ms / 1000)
    length = end - stored[first].shown
    ends_here = block.trim_end_ms < block.end_ms - block.start_ms
    if ends_here:
        length -= END_SECONDS
    # Placed after the input, -ss drops all that is stored before that place. Before the input it
    # steps back to an earlier picture, from before the game.
    _run(
        "ffmpeg",
        ["-y", *_FILM, "-i", str(recording), "-ss", f"{stored[first].place - 0.001:.6f}", "-t", f"{length:.6f}",
         "-map", "0:v:0", "-c", "copy", "-an", "-sn", "-dn", "-map_metadata", "-1", "-map_chapters", "-1",
         str(piece)],
        900,
    )  # fmt: skip
    # What is in the file counts, not what a player would show.
    streams, kept = _pictures(piece, "-ignore_editlist", "1")
    wanted = stored[first : first + len(kept)]
    last = max((picture.shown for picture in wanted), default=-math.inf)
    if (
        streams != ["video"]
        or [picture.hash for picture in kept] != [picture.hash for picture in wanted]
        or last < end - SHORT_SECONDS
        or (ends_here and last >= end)
    ):
        raise CutError("The cut film is not the game.")


def join(pieces: list[Path], film: Path) -> None:
    """One film out of the pieces, with every picture of theirs and no other."""
    names = film.with_name("pieces.ffconcat")
    names.write_text("ffconcat version 1.0\n" + "".join(f"file {piece.name}\n" for piece in pieces))
    _run(
        "ffmpeg",
        ["-y", *_LOCAL, "-format_whitelist", "concat,mov,mp4,m4a,3gp,3g2,mj2", "-f", "concat", "-safe", "1",
         "-i", str(names), "-map", "0:v:0", "-c", "copy", "-map_metadata", "-1",
         "-movflags", "+faststart", str(film)],
        900,
    )  # fmt: skip
    streams, kept = _pictures(film, "-ignore_editlist", "1")
    wanted = [picture for piece in pieces for picture in _pictures(piece, "-ignore_editlist", "1")[1]]
    # Joining writes the settings of its half hour into each whole picture, so those differ.
    if streams != ["video"] or [p.whole or p.hash for p in kept] != [p.whole or p.hash for p in wanted]:
        raise CutError("The joined film is not the game.")
