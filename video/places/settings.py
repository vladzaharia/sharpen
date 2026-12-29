"""Every value of the courier. The host is read here and never from a message."""

import sys
from pathlib import Path

HOST = "sharpen.here"
# The learning store: asked with a second key, and only while the app says it has time to spare.
STORE_HOST = "hone-lab.sharpen.here"
# Where the film program listens: the courier opens it and hands it over.
LOCAL = ("127.0.0.1", 8787)
# The courier's own folder: the key and the kept weights.
HOME = Path.home() / ".hone-courier"
KEY_FILE = HOME / "key"
# The second key, for the learning store. No file: the store is never asked.
STORE_KEY_FILE = HOME / "store-key"
# What the film's user has to reach: the packages and the job folders. HOME stays closed to it.
SHARED = Path("/Users/Shared/hone-courier" if sys.platform == "darwin" else "/var/lib/hone-courier")
# What root keeps for it, in a folder the courier cannot change. A Mac's set-up makes that one.
OWN = Path("/opt/hone/kept") if sys.platform == "darwin" else SHARED
# The courier's log is emptied where it lies once it is longer than this.
LOG_ROOM = 1_000_000
# The user the walls run the film program as.
FILM_USER = "hone-film"

# What the app is told this courier is. A new courier is installed, never sent.
VERSION = 3
ASK_EVERY = 30
BACKOFF = (1, 2, 4, 8, 15)  # The last one repeats.
APP_TIMEOUT = 60  # Silence.
APP_TOTAL = 900  # One request to the app, however it drips.
TICK = 0.1  # How often a request under way is looked at.
PROGRAM_TIMEOUT = 180
PROGRAM_START = 90
# How long the program's port may be taken, by one that is still ending, before a job goes back.
PORT_WAIT = 30
# After a job that ended for the machine's own trouble, no job is asked for this long.
SHORT_REST = 300
SHORT_IN_A_ROW = 3  # Such jobs without a good one between, and the app is told.
END_TRIES = 5

# While a job of the store runs, the app is asked this often, and the job ends once it has been
# silent this long: whatever the app has must not wait for the store.
SPARE_ASK = 15
SPARE_SILENCE = 90
STORE_WAIT = 300  # After a question the store had nothing for.
STORE_TIMEOUT = 40  # Silence. The store holds a question for calls for up to 25.
CONNECT_WAIT = 5  # For reaching the store at all.
STORE_ASK = 10  # For the whole of asking the store for work.
END_WAIT = 10  # For telling the store that its job ended: the app waits behind it.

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

# The look at the house, before and during a job. Sizes in 10^9 bytes.
MAX_OTHERS = 8.0  # Processors in use by others.
OTHERS_FOR = 30  # Seconds above that before a job pauses.
HEAT_FOR = 60
MIN_MEMORY = 13 * 10**9  # To be had before a job: 6 for the house, 7 for the game.
GAME_MEMORY = 7 * 10**9  # A job that holds this much ran out by itself.
GAME_DISK = 10 * 10**9  # So did one whose folder holds this much.
LOW_MEMORY = 3 * 10**9  # A job ends: a pause frees none.
DISK_FREE = 22 * 10**9  # On the machine's own disk before a job: 10 and the game's 12.
ROOM_FREE = 12 * 10**9  # Where the job lies, if that is another volume.
DISK_JOB = 10 * 10**9  # Below these a job under way ends.
ROOM_JOB = 5 * 10**8
LOOK = 1  # How often the thread of a job looks.
APP_SILENCE = 600  # No answer from the app at all; it gave the lease away after 360.
TEST_WAIT = 15  # How long a test of ours has to end before a game goes back.
TEST_STEP = 0.5
# What on this machine counts as a conversion of a film: see `house.py`.
HOUSE_FILE = OWN / "house.json"
# The stop words, `all`, `games` or `none`: one typed at the machine, one the app's. A writer
# replaces the file whole (writes beside it and renames).
STOP_AGAIN = 0.1  # Before an empty stop file is believed.
SIGNAL_AGAIN = 5  # Between two sendings of pause or go.
# The courier writes the second one from the app's answers.
APP_STOP = OWN / "stop-app" / "word"
STOP_FILES = (OWN / "stop-here" / "word", APP_STOP)
# Root's: locked while an update waits or runs, and what the updater writes of itself.
UPDATING = OWN / "updating"
FOLLOW = OWN / "follow"
UPDATE_LATE = 2 * 86400  # So long after its last clear end.
