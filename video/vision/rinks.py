"""Which rink a film shows, told from the paint on its clear picture alone.

Each map is a file in rinks/: paint and camera, never a picture or a name. A new
rink is a new file, made on the page in lab/rink. A wrong rink is worse than
none, so two maps that fit about as well give none.
"""

from __future__ import annotations

import json
import re
import textwrap
from collections import deque
from collections.abc import Callable, Sequence
from functools import partial
from hashlib import sha256
from pathlib import Path

import cv2 as cv
import numpy as np

from .media import Image
from .rinkfind import goal_line
from .rinkmap import Rink, read, seen, seen_turned

MAPS = Path(__file__).with_name("rinks")
# A share of the picture's width: how much less the right map's camera must have
# moved than the next one that fits too. 4 pixels at 3840.
_CLEAR = 0.001
# The pictures last looked at in vain for a turned camera, each with the maps it was held
# against. A job asks for the sheet of one film more than once.
_missed: deque[bytes] = deque(maxlen=64)
# A list without lists or objects in it, as json lays it out: a value a line.
_LIST = re.compile(
    r'^(?P<by> *)(?P<name>"\w+": )\[\n(?P<inner>[^\[\]{}]*)\n *\](?P<end>,?)$', re.MULTILINE
)


def maps(folder: Path = MAPS) -> list[Rink]:
    """The newest map of each sheet that gives positions."""
    newest: dict[str, Rink] = {}
    for file in sorted(folder.glob("*.json")):
        rink = read(file.read_bytes())
        other = newest.get(rink.sheet_id)
        if rink.go and (other is None or rink.version > other.version):
            newest[rink.sheet_id] = rink
    return list(newest.values())


def find(
    picture: Image, known: Sequence[Rink] | None = None, check: Callable[[], None] = lambda: None
) -> Rink | None:
    """The map of the sheet in this clear picture, its camera turned as the picture is.

    check: raises when there is no more time to look for a camera that turned far.
    """
    gray = np.asarray(cv.cvtColor(picture, cv.COLOR_BGR2GRAY), dtype=np.uint8)
    known = maps() if known is None else known
    fits = [got for rink in known if (got := seen(rink, gray))]
    if not fits:
        # Only a camera nobody finds where it hung is looked for further away.
        name = sha256(b"".join([picture.tobytes(), *(r.write().encode() for r in known)])).digest()
        if name in _missed:
            return None
        far = [got for rink in known if (got := seen_turned(rink, gray, check))]
        if len(far) == 1:
            return far[0]
        # On some sheets the goal lines are too thin for gray. The map was drawn from their red.
        thin = partial(goal_line, picture)
        fits = [] if far else [got for rink in known if (got := seen(rink, gray, thin))]
    if not fits:
        _missed.append(name)
        return None
    fits.sort(key=lambda got: got[1])
    if len(fits) > 1 and fits[1][1] - fits[0][1] < _CLEAR * picture.shape[1]:
        return None
    return fits[0][0]


def text(rink: Rink) -> str:
    """A map as its file holds it, laid out as the repository's formatter has JSON."""

    def flat(found: re.Match[str]) -> str:
        """A list of numbers or names on one line, or on as many as 80 letters need."""
        by, name, end = found["by"], found["name"], found["end"]
        inner = " ".join(found["inner"].split())
        line = f"{by}{name}[{inner}]{end}"
        if len(line) <= 80:
            return line
        rows = textwrap.fill(
            inner, 80, initial_indent=by + "  ", subsequent_indent=by + "  ", break_on_hyphens=False
        )
        return f"{by}{name}[\n{rows}\n{by}]{end}"

    out = json.dumps(json.loads(rink.write()), indent=2)
    return _LIST.sub(flat, out) + "\n"
