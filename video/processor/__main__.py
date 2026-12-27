"""Run with python3 -m processor inside one isolated container."""

import logging
import os
import subprocess
import sys
import threading
from contextlib import suppress
from pathlib import Path
from socket import socket
from tempfile import TemporaryDirectory


def _fault(*_: object) -> None:
    # An exception's words and traceback can name a file, an address or the film's text.
    with suppress(BaseException):
        sys.stderr.write("film_fault\n")
        sys.stderr.flush()


# The container's log is kept. Before the other imports, so a fault in one says no more.
sys.excepthook = threading.excepthook = sys.unraisablehook = _fault
logging.disable(logging.CRITICAL)  # concurrent.futures logs a done-callback's traceback.

from vision.confine import confined, private
from vision.media import media_env

from .server import Server


def _taken(number: int) -> socket:
    """The handed socket under a number that no program started from here inherits."""
    listening = socket(fileno=os.dup(number))
    nothing = os.open(os.devnull, os.O_RDONLY)
    os.dup2(nothing, number)
    os.close(nothing)
    return listening


def main() -> None:
    private()
    token = os.environ.pop("HONE_RUN_TOKEN", "")
    if not token:
        raise SystemExit("missing_run_token")
    # The number of the listening socket the courier handed over, behind the walls of a place.
    handed = os.environ.pop("HONE_SOCKET", "")
    # Before any film or recording arrives: a machine that cannot run the tools takes no job.
    try:
        subprocess.run(
            confined(["ffprobe", "-version"]),
            env=media_env(),
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            check=True,
            timeout=30,
        )
    except (OSError, subprocess.SubprocessError):
        raise SystemExit("media_tools_unavailable") from None
    with (
        TemporaryDirectory() as tmp,
        Server(_taken(int(handed)) if handed else ("0.0.0.0", 8080), token, Path(tmp)) as server,
        suppress(KeyboardInterrupt),
    ):
        server.serve_forever()


if __name__ == "__main__":
    main()
