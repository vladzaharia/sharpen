"""Every value of the courier. The host is read here and never from a message."""

from pathlib import Path

HOST = "sharpen.here"
# Where the film program listens: the courier opens it and hands it over.
LOCAL = ("127.0.0.1", 8787)
# The courier's own folder: the key, the packages, the kept weights and the job folders.
HOME = Path.home() / ".hone-courier"
KEY_FILE = HOME / "key"
# The user the walls run the film program as.
FILM_USER = "hone-film"

ASK_EVERY = 30
BACKOFF = (1, 2, 4, 8, 15)  # The last one repeats.
APP_TIMEOUT = 60
PROGRAM_TIMEOUT = 180
PROGRAM_START = 90
BEGIN_WITHIN = 300  # For a lease whose end is not told before `begin`.
END_TRIES = 5

MAX_JSON = 64 * 1024
MAX_PUT = 120_000_000
PIECE = 64 * 1024**2
PIECES = 4
IN_HAND = 6
MAX_PACKAGE = 32 * 1024**2
MAX_UNPACKED = 128 * 1024**2
MAX_MEMBERS = 5000
PACKAGES_KEPT = 2
WEIGHTS_KEPT = 24

# The free check before and during a job.
MAX_LOAD = 8.0
MIN_MEMORY = 6 * 1024**3
MIN_DISK = 26 * 1024**3
