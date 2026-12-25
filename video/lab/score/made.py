"""Made-up versions of the number reader with a known true gain, to see what the rule lets through.

As in the design: 120 moments, answers in one moment 0.3 alike, a share that flips for no reason.
"""

from __future__ import annotations

from statistics import NormalDist

import numpy as np

from label import tasks

from .compare import KEEP, Tally, decide

MOMENTS = 120
LINES = ("division-10", "unseen-teams", "unseen-rink")
# True gain, wrong rate of the new one, and what the design says is let through at 120 and at 480.
CASES = ((0.10, 0.04, "78%", "98%+"), (0.05, 0.04, "34%", "90%"), (0.0, 0.04, "2-4%", "4%"), (0.10, 0.08, "33%", "14%"))  # fmt: skip


def pair(rng: np.random.Generator, each: int, gain: float, wrong: float, flips: float) -> Tally:
    right, was = 0.6, 0.04
    shape = (MOMENTS, each)
    bend = NormalDist().inv_cdf
    alike = 0.3**0.5 * rng.standard_normal((MOMENTS, 1)) + 0.7**0.5 * rng.standard_normal(shape)
    old, new, turn = alike < bend(right), alike < bend(right + gain), rng.random(shape)
    up, down = flips / 2 / (1 - right - gain), flips / 2 / (right + gain)
    new = np.where(new, turn <= 1 - down, turn < up)
    # Half of the old one's wrong answers stay wrong.
    bad = rng.random(shape) < was
    still = np.where(
        bad, rng.random(shape) < 0.5, rng.random(shape) < (wrong - was / 2) / (1 - was)
    )
    moment = np.repeat(np.arange(MOMENTS), each)
    return Tally(
        moment=moment,
        of=np.ones(MOMENTS * each, np.int64),
        right=np.stack([old.ravel(), new.ravel()], 1).astype(np.int64),
        wrong=np.stack([bad.ravel(), still.ravel()], 1).astype(np.int64),
        covered=np.ones((MOMENTS * each, 2), np.int64),
        lines={name: moment // 40 == i for i, name in enumerate(LINES)},
    )


def let_through(
    each: int, gain: float, wrong: float, flips: float = 0.08, tries: int = 500
) -> float:
    """The share of made-up pairs that are not turned away."""
    rng = np.random.default_rng(11)
    kept = 0
    for _ in range(tries):
        made = pair(rng, each, gain, wrong, flips)
        kept += decide("numbers", "final", {tasks.NUMBER: made})["decision"] != KEEP
    return kept / tries
