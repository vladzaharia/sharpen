"""Every value of the courier. The host is read here and never from a message."""

import sys
from pathlib import Path

HOST = "sharpen.here"
# Where the film program listens: the courier opens it and hands it over.
LOCAL = ("127.0.0.1", 8787)
# The courier's own folder: the key and the kept weights.
HOME = Path.home() / ".hone-courier"
KEY_FILE = HOME / "key"
# What the film's user has to reach: the packages and the job folders. HOME stays closed to it.
SHARED = Path("/Users/Shared/hone-courier" if sys.platform == "darwin" else "/var/lib/hone-courier")
# The user the walls run the film program as.
FILM_USER = "hone-film"

ASK_EVERY = 30
BACKOFF = (1, 2, 4, 8, 15)  # The last one repeats.
APP_TIMEOUT = 60  # Silence.
APP_TOTAL = 900  # One request to the app, however it drips.
TICK = 0.1  # How often a request under way is looked at.
PROGRAM_TIMEOUT = 180
PROGRAM_START = 90
END_TRIES = 5

MAX_JSON = 64 * 1024
MAX_PUT = 120_000_000
PIECE = 64 * 1024**2
PIECES = 4
IN_HAND = 6
MAX_PACKAGE = 32 * 1024**2
MAX_UNPACKED = 128 * 1024**2
MAX_MEMBERS = 5000
MAX_HEADER = 8 * 1024  # A long name or a pax header in a package.
TRY_AGAIN = 900  # A package the walls did not hold around.
PACKAGES_KEPT = 2
WEIGHTS_KEPT = 24

# The free check before and during a job.
MAX_LOAD = 8.0
MIN_MEMORY = 6 * 1024**3
MIN_DISK = 26 * 1024**3
MIN_ROOM = 8 * 1024**3  # Below this a job under way ends.
