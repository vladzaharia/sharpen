"""One silent film of exactly the game, out of the half hours it was recorded in."""

from __future__ import annotations

import json
import shutil
import subprocess
from pathlib import Path

from livebarn import Recording
from vision.confine import CODECS, confined

# The picture starts at the first whole picture inside the game, never before it.
MAX_WAIT_SECONDS = 20
# Pictures are stored a little out of order, so a copy stops this much before the game's end.
END_SECONDS = 0.25
FILM = "film.mp4"
_LOCAL = ["-protocol_whitelist", "file", "-codec_whitelist", CODECS, "-max_alloc", str(128 * 1024**2)]
_FILM = [*_LOCAL, "-f", "mov", "-enable_drefs", "0", "-use_absolute_path", "0"]


class CutError(Exception):
    """The half hours could not be cut to the game."""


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


def _first_picture(path: Path, start: float) -> tuple[float, float]:
    """The first picture at or after `start` that needs no earlier one: when it shows, and its place."""
    facts = json.loads(
        _run(
            "ffprobe",
            [*_FILM, "-select_streams", "v:0", "-read_intervals", f"{start}%+{MAX_WAIT_SECONDS}",
             "-show_entries", "packet=pts_time,dts_time,flags:format=start_time", "-of", "json", str(path)],
            120,
        )
    )
    # A file need not count from zero; everything here does.
    zero = float(facts["format"].get("start_time", 0))
    for packet in facts["packets"]:
        shown = float(packet["pts_time"]) - zero
        if "K" in packet["flags"] and shown >= start:
            return shown, float(packet["dts_time"]) - zero
    raise CutError("The recording has no picture to start from.")


def cut(recordings: tuple[Recording, ...], folder: Path) -> Path:
    """Copies pictures without changing them. The half hours are deleted last, so it can be done again."""
    pieces: list[Path] = []
    expected = 0.0
    for number, recording in enumerate(recordings):
        block = recording.block
        start, place = _first_picture(recording.path, block.trim_start_ms / 1000)
        length = block.trim_end_ms / 1000 - start
        if block.trim_end_ms < block.end_ms - block.start_ms:
            length -= END_SECONDS
        piece = folder / f"piece-{number}.mp4"
        # Placed after the input, -ss drops all that is stored before that place. Before the input it
        # steps back to an earlier picture, from before the game.
        _run(
            "ffmpeg",
            ["-y", *_FILM, "-i", str(recording.path), "-ss", f"{place - 0.001:.6f}", "-t", f"{length:.6f}",
             "-map", "0:v:0", "-c", "copy", "-an", "-sn", "-dn", "-map_metadata", "-1", "-map_chapters", "-1",
             str(piece)],
            900,
        )
        pieces.append(piece)
        expected += length
    names = folder / "pieces.ffconcat"
    names.write_text("ffconcat version 1.0\n" + "".join(f"file {piece.name}\n" for piece in pieces))
    film = folder / "film.new.mp4"
    _run(
        "ffmpeg",
        ["-y", *_LOCAL, "-format_whitelist", "concat,mov,mp4,m4a,3gp,3g2,mj2", "-f", "concat", "-safe", "1",
         "-i", str(names), "-map", "0:v:0", "-c", "copy", "-map_metadata", "-1",
         "-movflags", "+faststart", str(film)],
        900,
    )
    facts = json.loads(
        _run("ffprobe", [*_FILM, "-show_entries", "stream=codec_type:format=duration", "-of", "json", str(film)], 120)
    )
    streams = [stream["codec_type"] for stream in facts["streams"]]
    if streams != ["video"] or abs(float(facts["format"]["duration"]) - expected) > 2:
        raise CutError("The cut film is not the game.")
    whole = film.replace(folder / FILM)
    for path in (*pieces, *(recording.path for recording in recordings)):
        path.unlink()
    return whole
