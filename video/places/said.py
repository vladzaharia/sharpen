"""What the film program says as it works, for the courier's own log.

Anything can stand in the program's log once somebody else's film has broken it. So a line gets
through only if the whole of it is one of these. The rest is dropped, and nobody is told of it.
"""

from __future__ import annotations

import os
import select
import subprocess
import sys
import threading
import time
from contextlib import suppress
from typing import IO

# `tests/test_film_log.py` holds the program to these and to the lines that stay behind.
WORDS = frozenset(
    {
        "record_no_rink flat",
        "record_no_rink pictures",
        "record_no_rink paint",
        "replay_no_lens span",
        "again_refused long",
        "again_refused flat",
        "again_refused scouting",
        "again_refused missing",
        "again_refused broken",
        "again_refused shape",
        "again_refused anew",
        "again_refused disk",
        "again_no_bodies",
        "record_no_clock",
        "record_no_tally",
        "record_no_scoreboard",
        "record_no_puck",
        "record_no_puck_figure",
        "record_no_answers",
        "record_no_plays",
        "record_shifts_hurried",
        "record_no_time",
        "record_sides_uneven",
        "record_no_sides short",
        "record_no_sides short mixed",
        "record_no_sides mixed",
        "record_no_sides mixed mixed",
        "record_no_sides uneven",
        "record_no_sides uneven mixed",
        "record_no_sides open",
        "record_no_sides open mixed",
        "record_no_sides unsure",
        "record_no_sides unsure mixed",
        "record_no_sides close",
        "record_no_sides close mixed",
        "record_out_of_time tally",
        "record_out_of_time tally puck",
        "record_out_of_time tally answers",
        "record_out_of_time clock tally",
        "record_out_of_time clock tally puck",
        "record_out_of_time clock tally answers",
        "record_out_of_time puck",
        "record_out_of_time answers",
        "record_out_of_time scoreboard",
        "record_out_of_time scoreboard puck",
        "record_out_of_time scoreboard answers",
        "record_out_of_time tally scoreboard",
        "record_out_of_time tally scoreboard puck",
        "record_out_of_time tally scoreboard answers",
        "record_out_of_time clock tally scoreboard",
        "record_out_of_time clock tally scoreboard puck",
        "record_out_of_time clock tally scoreboard answers",
        "record_failed",
        "puck_finders_failed",
        "finder_on_chip finder",
        "finder_on_chip finder-wide",
        "finder_on_processors finder",
        "finder_on_processors finder-wide",
        "finder_not_opened finder",
        "finder_not_opened finder-wide",
        "finder_failed finder",
        "finder_failed finder-wide",
        "finder_not_needed",
        "numbers_not_opened",
        "numbers_failed",
        "graphics_refused",
        "network_off_chip finder",
        "network_off_chip finder-wide",
        "network_off_chip numbers-first",
        "network_off_chip numbers",
        "network_off_chip puck-b",
        "network_off_chip puck-c",
        "network_off_chip puck-judge",
        "network_off_chip bodies",
        "network_off_chip ink",
        "network_off_chip other",
        "helpers_lost",
        "advice_failed",
        "advice_no_pictures",
        "advice_stopped",
        "clip_no_movie",
        "livebarn_refused_sign_in_page",
        "livebarn_refused_password",
        "livebarn_refused_token",
        "livebarn_refused_account",
        "sign_in_browser_without_sandbox",
        "missing_run_token",
        "media_tools_unavailable",
        "film_fault",
        "replay_decoded",
    }
)
_KNOWN = {word.encode(): word for word in WORDS}
_LONGEST = max(map(len, _KNOWN))
_LINES = 40  # Of one program.
_BYTES = 1 << 20  # Of one program. What comes after is thrown away unread.
_AT_ONCE = 1 << 16  # As much as a pipe holds, so no more is left of a program that ended.
# What each says about one finder, and whether that one is on the chip.
_FINDERS = {
    f"{word} {part}": (part, word == "finder_on_chip")
    for word in ("finder_on_chip", "finder_on_processors", "finder_not_opened", "finder_failed")
    for part in ("finder", "finder-wide")
}


def _say(word: str) -> None:
    with suppress(OSError, ValueError):  # A full disk ends no film.
        print(word, file=sys.stderr, flush=True)


def _lines(pipe: IO[bytes], process: subprocess.Popen[bytes]) -> bool:
    """Reads for as long as the program lives, also when nothing more is passed on.

    Whether every finder that was asked for ran on the chip to the end, or the program said that
    it asked for none, and all that was said about it was read.
    """
    passed = read = 0
    line = b""
    on_chip: dict[str, bool] = {}
    unneeded = False
    ends: float | None = None
    while True:
        if ends is None and process.poll() is not None:
            ends = time.monotonic() + 1
        if not select.select([pipe], [], [], 1 if ends is None else 0)[0]:
            if ends is None:
                continue
            break  # Somebody it left behind may still hold the other end.
        data = os.read(pipe.fileno(), _AT_ONCE)
        if not data or (ends is not None and time.monotonic() > ends):
            break
        read += len(data)
        if read > _BYTES:
            line = b""
            continue
        *whole, rest = data.split(b"\n")
        for part in whole:
            # Cut one letter too long, a line is no word any more.
            word = _KNOWN.get((line + part[: _LONGEST + 1])[: _LONGEST + 1])
            line = b""
            if word is None:
                continue
            if word in _FINDERS:
                part_said, on = _FINDERS[word]
                # Once off it, a later one of that name on the chip does not make up for it.
                on_chip[part_said] = on and on_chip.get(part_said, True)
            elif word == "finder_not_needed":
                unneeded = True
            if passed < _LINES:
                passed += 1
                _say(word)
        line = (line + rest[: _LONGEST + 1])[: _LONGEST + 1]
    held = all(on_chip.values()) if on_chip else unneeded
    return held and not line and read <= _BYTES


def _pass(process: subprocess.Popen[bytes], chip: bool) -> None:
    assert process.stderr is not None
    held = False
    with suppress(OSError, ValueError), process.stderr as pipe:
        held = _lines(pipe, process)
    if chip and not held:
        _say("finder_not_on_chip")


def pass_on(process: subprocess.Popen[bytes], *, chip: bool) -> threading.Thread:
    """Its known words into this log, until it ends. With a `chip` here, the last word is
    `finder_not_on_chip` unless the program said that all were, or that it needed none."""
    reader = threading.Thread(target=_pass, args=(process, chip), name="said", daemon=True)
    reader.start()
    return reader
