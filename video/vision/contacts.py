"""Extra anonymous Pano observations for replay linking only."""

from __future__ import annotations

from dataclasses import dataclass, replace

from . import panorama
from .detection import KINDS, Box, Detector, Player
from .jersey import Palette
from .media import Image
from .uprights import Uprights


@dataclass(frozen=True, slots=True)
class Contact:
    box: Box  # Native pixels, before projection to the replay canvas.
    score: float
    ice: bool
    primary: bool
    shared: bool = False  # It may hold two bodies. No number is read in it.
    kind: int | None = None  # The place of the finder's word in KINDS, where it gives one.
    behind: tuple[Box, ...] = ()  # Dropped for it, yet they may be somebody half hidden.


def legible(contacts: list[Contact]) -> list[Box]:
    """Whose number may be read: one body each, on the ice."""
    return [c.box for c in contacts if c.primary and c.ice and not c.shared]


def _near_ice(box: Box, size: tuple[int, int], ice: Image) -> bool:
    # A skate can obscure the ice immediately beneath it. This wider test
    # supplies possible links only, never support for a review detection.
    x, y, w, h = panorama.project(box, size, (ice.shape[1], ice.shape[0]))
    bottom = y + h
    foot = ice[bottom : bottom + max(2, h // 4), max(0, x - w // 2) : x + w + w // 2]
    return bool(foot.size and foot.mean() >= 0.17)


def _duplicate(box: Box, other: Box) -> bool:
    x, y, w, h = box
    a, b, u, v = other
    if (
        abs(x + w / 2 - a - u / 2) > max(w, u) * 0.43
        or abs(y + h / 2 - b - v / 2) > max(h, v) * 0.30
    ):
        return False
    both = max(0, min(x + w, a + u) - max(x, a)) * max(0, min(y + h, b + v) - max(y, b))
    return both > 0.39 * (w * h + u * v - both) or both > 0.74 * min(w * h, u * v)


def _union(candidates: list[Contact]) -> list[Contact]:
    kept: list[Contact] = []
    for item in sorted(candidates, key=lambda c: (not c.primary, -c.score, c.box)):
        for i, prior in enumerate(kept):
            if _duplicate(item.box, prior.box):
                unlike = not panorama.one_body(item.box, prior.box)
                own = (item.box,) if unlike else ()
                behind = (*prior.behind, *own, *item.behind)
                shared = prior.shared or (item.primary and unlike)
                kept[i] = replace(prior, shared=shared, behind=behind)
                break
        else:
            kept.append(item)
            if len(kept) == 48:
                break
    return kept


def offered(
    detector: Detector,
    native: Image,
    image: Image,
    colors: Palette | None,
    film: panorama.Top | None = None,
    proposals: panorama.Proposals | None = None,
) -> tuple[list[Player], list[Contact]]:
    """The review players, and everybody for the replay before repeats are united.
    Goal posts taken for skaters are among them: this picture alone cannot tell.
    """
    proposals = proposals or panorama.Proposals()
    players = panorama.players(detector, native, image, colors, film, proposals=proposals)
    height, width = native.shape[:2]
    scale = width / panorama.PANO_SIZE[0]
    candidates: list[Contact] = []
    for tile in proposals.tiles:
        for one in tile.scored:
            x, y, w, h = one.box
            if (
                min(x, tile.width - x - w) <= 2 * scale
                or min(y, height - tile.top - y - h) <= scale
                or not 40 * scale <= h <= 1180 * scale
                or w < 12 * scale
                or not 0.15 <= w / h <= 1.28
            ):
                continue
            box = x + tile.left, y + tile.top, w, h
            strong = panorama._on_ice(box, (width, height), tile.ice)
            if not strong and not _near_ice(box, (width, height), tile.ice):
                continue
            selected = proposals.selected.get(box)
            shared = one.shared or (selected is not None and selected.shared)
            kind = KINDS.index(one.kind) if proposals.named else None
            behind = tuple((a + tile.left, b + tile.top, c, d) for a, b, c, d in one.behind)
            candidates.append(
                Contact(box, one.score, strong, selected is not None, shared, kind, behind)
            )
    return players, candidates


def without_posts(
    posts: Uprights,
    native: Image,
    players: list[Player],
    offered: list[Contact],
    ms: int | None,
) -> tuple[list[Player], list[Contact]]:
    """Whoever is no bare goal post, by the looks before this one. Asked in the film's order.
    No `ms`: whoever cannot be one, whatever those looks say.
    """
    filtered, bare = posts.screen(native, players, ms)
    kept = {p.native_box for p in filtered}
    return filtered, [c for c in offered if (c.box in kept if c.primary else not bare(c.box))]


def collect(
    detector: Detector,
    native: Image,
    image: Image,
    colors: Palette | None,
    posts: Uprights | None,
    ms: int,
    film: panorama.Top | None = None,
    proposals: panorama.Proposals | None = None,
) -> tuple[list[Player], list[Player], list[Contact]]:
    """Return the original puck mask, review players and separate replay candidates."""
    players, candidates = offered(detector, native, image, colors, film, proposals)
    filtered = players
    if posts:
        filtered, candidates = without_posts(posts, native, players, candidates, ms)
    return players, filtered, _union(candidates)
