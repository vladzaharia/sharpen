"""Check the projected goal mouth in a native end crop, near post on the left."""

from __future__ import annotations

import numpy as np
from numpy.typing import NDArray

# Origins of the two 320 × 200 native crops. Mirror the second before use.
END_CROPS = ((496, 816), (3068, 802))

# Both uprights lean right going down. The crossbar rises slightly less
# than the 24 px between the two ice contacts because of perspective.
_LEAN = 0.32
_RISE = 23 / 60


def _rail(view: NDArray[np.uint8], x: int, y: int, length: int, slope: float) -> float | None:
    """Fit one dark tube and return its horizontal offset at the nominal endpoint."""
    # Skip the joints. Search beyond the allowed displacement so a moved
    # frame cannot simply snap to the last admissible location.
    along = np.arange(4, length - 3)
    shifts = np.arange(-10, 11)
    row = y - along
    col = np.rint(x - along * slope).astype(np.intp) + shifts[:, None]
    center = view[row, col].astype(np.int16)
    left = view[row, col - 4] - center
    right = view[row, col + 4] - center

    # Require lighter flanks on both sides, tolerating some clutter behind
    # the net. Cap individual samples and reject gaps or competing rails.
    contrast = (left + right) / 2
    both = np.minimum(left, right)
    evidence = np.clip((contrast + both) / 2, 0, 100)
    score = evidence.mean(axis=1)
    i = int(score.argmax())
    distance = np.abs(shifts - shifts[i])
    visible = contrast[i] >= 20
    if (
        score[i] < 40
        or score[distance > 2].max() >= 0.85 * score[i]
        or visible.mean() < 0.8
        or (both[i] >= 15).mean() < 0.55
        or np.convolve(visible, np.ones(7), "valid").min() == 0
    ):
        return None

    # A wide stripe at the wrong angle can still cover the centerline.
    # Check that the first and last thirds agree on the fitted offset.
    local = distance <= 3
    third = len(along) // 3
    start = evidence[local, :third].sum(axis=1)
    end = evidence[local, -third:].sum(axis=1)
    offsets = shifts[local]
    if not start.sum() or not end.sum():
        return None
    if abs(np.average(offsets, weights=start) - np.average(offsets, weights=end)) > 2:
        return None
    return float(np.average(offsets, weights=score[local]))


def _post(view: NDArray[np.uint8], x: int, y: int, height: int) -> bool:
    """Check for a visible top joint and a distinct transition to ice."""
    top, tip = y - height, x - 15
    corner = np.min(view[top - 1 : top + 2, tip - 2 : tip + 3])
    above = view[top - 6 : top - 3, tip - 2 : tip + 3].mean()
    if above - float(corner) < 35:
        return False
    steps = np.arange(-3, 6)
    col = x + np.rint(_LEAN * steps).astype(np.intp)
    trace = view[(y + steps)[:, None], col[:, None] + np.arange(-1, 2)].min(axis=1)
    return int(trace[-3:].min()) - int(trace[:3].max()) >= 30


def intact_post(view: NDArray[np.uint8], x: int, y: int, far: bool) -> bool:
    """Confirm the same tube, top joint and foot are still visible."""
    height = 45 if far else 46
    shift = _rail(view, x, y, height, _LEAN)
    return shift is not None and abs(shift) <= 2 and _post(view, x, y, height)


def _open_mouth(background: NDArray[np.uint8], x: int, y: int) -> bool:
    # A closing rail can sit just above the ice and cover its own near
    # flanks. Require strong contrast along one line at one distance so
    # separate strands of netting cannot combine into a continuous rail.
    across = np.arange(5, 56)
    cols = x + across
    line = y - np.rint(0.4 * across).astype(np.intp)
    rows = line + np.arange(-5, 2)[:, None]
    center = background[rows, cols]
    for gap in (4, 7, 10):
        flanks = np.minimum(background[rows - gap, cols], background[rows + gap, cols])
        if ((center < 0.6 * flanks).mean(axis=1) > 0.9).any():
            return False

    # A broad dark obstruction can hide the opening while leaving all
    # three rails visible. Compare overlapping patches to nearby ice.
    opening = background[y - 45 : y - 25, x + 3 : x + 43]
    patches = np.lib.stride_tricks.sliding_window_view(opening, (12, 12))
    ice = background[y + 8 : y + 16, x + 3 : x + 43]
    return bool(np.min(patches[::4, ::4].mean(axis=(2, 3))) >= 0.45 * ice.mean())


def same_goal(view: NDArray[np.uint8], post: tuple[int, int]) -> bool:
    """Recheck a calibrated goal during play, allowing a partially hidden post."""

    def visible(image: NDArray[np.uint8], x: int, y: int, length: int, slope: float) -> bool:
        along = np.arange(4, length - 3)
        rows = y - along
        col = np.rint(x - slope * along).astype(np.intp) + np.arange(-1, 2)[:, None]
        center = image[rows, col].astype(np.int16)
        left, right = image[rows, col - 4] - center, image[rows, col + 4] - center
        supported = (np.minimum(left, right) >= 10) & (left + right >= 48)
        return bool(supported.mean(axis=1).max() >= 0.5)

    # A horizontal and a vertical feature constrain both axes. Don't
    # search for substitutes if the goal moved away from the calibration.
    x, y = post
    return visible(view.T, y - 69, x + 45, 60, -_RISE) and (
        visible(view, x, y, 46, _LEAN) or visible(view, x + 60, y - 24, 45, _LEAN)
    )


def goal_frame(background: NDArray[np.uint8]) -> tuple[int, int] | None:
    """Return the near upright's ice contact in a monochrome median, if clear."""
    if background.shape != (200, 320) or background.dtype != np.uint8:
        return None

    near = _rail(background, 117, 135, 46, _LEAN)
    far = _rail(background, 177, 111, 45, _LEAN)
    if near is None or far is None or abs(near - far) > 2:
        return None
    # Transpose to fit the crossbar from (162, 66) back to (102, 89).
    bar = _rail(background.T, 66, 162, 60, -_RISE)
    if bar is None:
        return None

    # A translation (dx, dy) shifts the post intercept by dx - lean*dy
    # and the crossbar intercept by dy + rise*dx.
    dy = (bar - _RISE * near) / (1 + _LEAN * _RISE)
    dx, other = near + _LEAN * dy, far + _LEAN * dy
    if max(abs(dx), abs(dy), abs(other)) > 5:
        return None
    x, y = 117 + round(dx), 135 + round(dy)
    if not _post(background, x, y, 46) or not _post(background, 177 + round(other), y - 24, 45):
        return None

    return (x, y) if _open_mouth(background, x, y) else None
