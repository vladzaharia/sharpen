"""Made-up versions of the number reader with a known true gain, to see what the rule lets through.

As in the design: 120 moments of 24 games, answers in one moment 0.3 alike, a share that flips for no
reason. `uneven` is how far the gain differs from game to game.
"""

from __future__ import annotations

from statistics import NormalDist

import numpy as np

from label import tasks

from .compare import KEEP, Tally, decide

MOMENTS, GAMES = 120, 24
LINES = ("division-10", "unseen-teams", "unseen-rink")
# True gain, wrong rate of the new one, how uneven, and what the design says is let through at 120 and at 480.
CASES = (
    (0.10, 0.04, 0.0, "78%", "98%+"),
    (0.05, 0.04, 0.0, "34%", "90%"),
    (0.0, 0.04, 0.0, "2-4%", "4%"),
    (0.10, 0.08, 0.0, "33%", "14%"),
    (0.0, 0.04, 0.1, "at most 5%", "at most 5%"),
)


def pair(
    rng: np.random.Generator, each: int, gain: float, wrong: float, flips: float, uneven: float
) -> Tally:
    right, was = 0.6, 0.04
    shape = (MOMENTS, each)
    bend = NormalDist().inv_cdf
    alike = 0.3**0.5 * rng.standard_normal((MOMENTS, 1)) + 0.7**0.5 * rng.standard_normal(shape)
    here = right + gain + uneven * np.repeat(rng.standard_normal(GAMES), MOMENTS // GAMES)
    level = np.array([[bend(float(share))] for share in np.clip(here, 0.01, 0.99)])
    old, new, turn = alike < bend(right), alike < level, rng.random(shape)
    up, down = flips / 2 / (1 - right - gain), flips / 2 / (right + gain)
    new = np.where(new, turn <= 1 - down, turn < up)
    # Half of the old one's wrong answers stay wrong.
    bad = rng.random(shape) < was
    still = np.where(
        bad, rng.random(shape) < 0.5, rng.random(shape) < (wrong - was / 2) / (1 - was)
    )
    moment = np.repeat(np.arange(MOMENTS), each)
    return Tally(
        game=moment // (MOMENTS // GAMES),
        of=np.ones(MOMENTS * each, np.int64),
        right=np.stack([old.ravel(), new.ravel()], 1).astype(np.int64),
        wrong=np.stack([bad.ravel(), still.ravel()], 1).astype(np.int64),
        covered=np.ones((MOMENTS * each, 2), np.int64),
        lines={name: moment // 40 == i for i, name in enumerate(LINES)},
    )


def let_through(
    each: int,
    gain: float,
    wrong: float,
    flips: float = 0.08,
    tries: int = 500,
    uneven: float = 0.0,
) -> float:
    """The share of made-up pairs that are not turned away."""
    rng = np.random.default_rng(11)
    kept = 0
    for _ in range(tries):
        made = pair(rng, each, gain, wrong, flips, uneven)
        kept += decide("numbers", "final", {tasks.NUMBER: made})["decision"] != KEEP
    return kept / tries
