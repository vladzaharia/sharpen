"""Repeated, mutually compatible shirt readings for a single replay camera."""

from __future__ import annotations

import math
import zlib
from dataclasses import dataclass

from .detection import Box
from .digits import Guess, _band
from .jersey_anchor import Reading
from .media import Image

Key = tuple[int, bool]  # printed number and ink polarity, never team membership


@dataclass(frozen=True, slots=True)
class Vote:
    key: Key
    strength: float
    template: bool
    network: float
    x: float
    y: float
    stamp: int


def _stamp(native: Image, box: Box) -> int:  # exact normalized crop
    # Hash what the reader could actually see. A moving glove outside its
    # input must not turn a repeated crop into independent confirmation.
    return zlib.crc32(_band(native, box).tobytes())


def vote(native: Image, box: Box, mark: Reading | None, guess: Guess | None) -> Vote | None:
    """Interpret model output only within the jersey band, in source pixels."""
    x, y, w, h = box
    u = v = 0.0
    if guess:
        width = max(24, int(h * 0.56))
        u = ((w - width) // 2 + width * guess.x / 64) / w
        v = 0.066 + 0.479 * guess.y / 56
        # A padded crop may contain part of a neighbouring shirt. Check
        # the center before using it to support *or* veto a template.
        if not (14 < guess.x < 49 and 9 < guess.y < 36 and 0.185 <= u <= 0.815):
            guess = None
    score = min(guess.left, guess.right, guess.ink) if guess else 0.0
    if mark:
        key = int(mark.number), mark.dark
        agree = guess is not None and (guess.number, guess.dark) == key
        if not agree and score > 0.985 and mark.score < 0.80:
            return None
        template = 0.43 + 0.405 * min(1.0, max(0.0, (mark.score - 0.704) * 5.35))
        weight = max(template, 0.4 + 0.63 * score if agree else 0)
        if agree and mark.score > 0.8 and score > 0.84:
            weight += 0.10
        u, v = mark.center
        return Vote(
            key,
            weight,
            True,
            score if agree else 0,
            (u - x) / w,
            (v - y) / h,
            _stamp(native, box),
        )
    if guess is None or guess.ink < 0.72 or score <= 0.59:
        return None
    return Vote(
        (guess.number, guess.dark),
        0.30 + 0.66 * (score - 0.58) / 0.42,
        False,
        score,
        u,
        v,
        _stamp(native, box),
    )


@dataclass(frozen=True, slots=True)
class Read:
    tick: int
    box: Box
    vote: Vote


def compatible(a: Read, b: Read) -> bool:
    x, y, w, h = a.box
    u, v, s, t = b.box
    return (
        a.vote.key == b.vote.key
        and 1 <= b.tick - a.tick <= 3
        and abs(a.vote.y - b.vote.y) <= 0.095
        and abs(a.vote.x - b.vote.x) < 0.248
        and 0.71 <= h / t <= 1.4
        and math.hypot(x + 0.5 * w - u - 0.5 * s, y + 0.34 * h - v - 0.34 * t)
        < 0.74 * max(h, t) * (b.tick - a.tick)
    )


def _enough(group: list[Read]) -> bool:
    if len(group) < 2:
        return False
    ranked = sorted((r.vote for r in group), key=lambda v: -v.strength)
    a, b = ranked[:2]
    # One corroborated template plus another strong exposure, two complete
    # templates, or three independent high-margin network reads. Even an
    # exact model match on a frozen picture cannot supply a second vote.
    return (
        (
            a.strength >= 0.91
            and b.strength >= 0.7
            and any(v.template and v.strength > 0.52 for v in ranked)
        )
        or (sum(v.template for v in ranked) >= 2 and a.strength >= 0.74 and b.strength >= 0.55)
        or (
            len(ranked) >= 3
            and a.network > 0.972
            and b.network > 0.944
            and ranked[2].network > 0.865
        )
    )


def witnesses(votes: list[Read]) -> dict[int, Key]:
    """Check at most 1.2 seconds per group. Keep conflicts for the caller to veto."""
    result = {}
    for i, a in enumerate(votes):
        # At most six later exposures. Keep every compatible middle
        # choice so a duplicate or displaced crop cannot block a triple.
        middle: list[Read] = []
        for b in votes[i + 1 : i + 7]:
            if b.tick - a.tick > 6 or (
                b.vote.key != a.vote.key and (b.vote.template or b.vote.strength > 0.88)
            ):
                break
            if b.vote.key != a.vote.key or b.vote.stamp == a.vote.stamp:
                continue
            for m in middle:
                if m.vote.stamp != b.vote.stamp and compatible(m, b) and _enough([a, m, b]):
                    result[a.tick] = result[m.tick] = result[b.tick] = a.vote.key
            if compatible(a, b):
                middle.append(b)
                if _enough([a, b]):
                    result[a.tick] = result[b.tick] = a.vote.key
    return result
