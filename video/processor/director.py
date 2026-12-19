"""Reframe a verified 180° × 90° panorama using only retained, measured boxes."""

from __future__ import annotations

import json
import math
from bisect import bisect_right
from dataclasses import dataclass, field
from decimal import Decimal
from itertools import pairwise
from pathlib import Path
from typing import Any

import numpy as np
from numpy.typing import NDArray

HZ = 5
US = 1_000_000
STEP = US // HZ
WIDTH, HEIGHT = 3840, 1920
LIMIT = 24
MAX_PART_SECONDS = 20.1
PART_TICKS = 2 * math.ceil(MAX_PART_SECONDS * HZ) + 1
DEFAULT_LENS = (0.0, 20.0, 0.0)
Vec = tuple[float, float, float]
Array = NDArray[np.float64]
Track = tuple[int, int, float, float, float]  # anonymous ID, streak, x, y, height
Observation = tuple[int, float, list[list[int]], bool]


def _number(value: object, low: float, high: float) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and low <= value <= high


def _check(ok: object) -> None:
    if not ok:
        raise ValueError("invalid_replay")


@dataclass(slots=True)
class _Frame:
    source: int
    at: float
    tracks: list[list[int]]
    cut: bool
    locals: list[int] = field(default_factory=list)
    quality: list[int] = field(default_factory=list)

    def spots(self) -> list[list[int | None]]:
        # Keep all contacts, including those outside Auto's crop. Only materialize
        # the expanded wire format for one part at a time.
        return [
            [
                key,
                min(WIDTH - 1, round(x + w / 2)),
                min(HEIGHT - 1, round(y + h)),
                round(w),
                round(h),
                None,
                None,
                q,
                0,
                int(q > 0),
                0,
                0,
            ]
            for (_, x, y, w, h), key, q in zip(self.tracks, self.locals, self.quality, strict=True)
        ]


def _timeline(
    index: dict[str, Any], observations: list[Observation]
) -> tuple[list[int], list[_Frame | None], list[int]]:
    """Keep actual exposure times. Only fill genuine gaps in the scan."""
    _check(isinstance(index, dict) and index.keys() <= {"version", "seconds", "parts", "lens"})
    _check(type(index.get("version")) is int and index["version"] == 1)
    _check(_number(index.get("seconds"), 0.001, 14400))
    parts = index.get("parts")
    if not isinstance(parts, list) or not 1 <= len(parts) <= 1024:
        raise ValueError("invalid_replay")
    starts: list[float] = []
    ends: list[float] = []
    breaks = {0}
    for part in parts:
        _check(isinstance(part, dict))
        plain = part.get("plain") is True
        _check(part.keys() == ({"start", "seconds", "plain"} if plain else {"start", "seconds"}))
        start, seconds = part["start"], part["seconds"]
        _check(_number(start, 0, index["seconds"]) and _number(seconds, 0.001, MAX_PART_SECONDS))
        # A decimal 0.1 + 0.2 must exclude a measurement at 0.3.
        end = float(Decimal(str(start)) + Decimal(str(seconds)))
        _check(end <= index["seconds"] + 1e-6)
        if ends:
            _check(start >= ends[-1] - 1e-6)
            if start > ends[-1]:
                breaks.add(len(starts))
        starts.append(start)
        ends.append(min(end, index["seconds"]))
        if plain:
            # Even a short stretch of flat film ends the current shot.
            breaks.add(len(starts))

    measured: list[list[_Frame]] = [[] for _ in parts]
    _check(isinstance(observations, list))
    for row in observations:
        _check(isinstance(row, (tuple, list)) and len(row) == 4)
        source, at, tracks, cut = row
        _check(type(at) is int or (type(at) is float and math.isfinite(at)))
        part_no = bisect_right(starts, at) - 1
        if part_no < 0 or at >= ends[part_no] or parts[part_no].get("plain"):
            continue
        _check(type(source) is int and source >= 0)
        _check(isinstance(tracks, list) and type(cut) is bool)
        measured[part_no].append(_Frame(source, at, tracks[:LIMIT], cut))

    offsets = [0]
    frames: list[_Frame | None] = []
    stamps: list[int] = []
    isolate = False
    for i, part in enumerate(parts):
        if not part.get("plain"):
            rows = _part_clock(starts[i], part["seconds"], measured[i])
            for at_us, frame in rows:
                before = frames[-1] if frames else None
                delta = round((frame.at - before.at) * US) if frame and before else None
                if frame and (
                    (len(frames) == offsets[-1] and i in breaks)
                    or isolate
                    or not before
                    or not before.tracks
                    or not frame.tracks
                    or before.source != frame.source
                    or delta is None
                    or not 100_000 <= delta <= 300_000
                ):
                    frame.cut = True
                # Isolate a very short exposure on both sides of an edit,
                # even if the next observation falls in another file.
                isolate = len(frames) > offsets[-1] and delta is not None and delta < 100_000
                frames.append(frame)
                stamps.append(at_us)
        offsets.append(len(frames))
    _check(offsets[-1] > 0)
    return offsets, frames, stamps


def _part_clock(
    start: float, seconds: float, measured: list[_Frame]
) -> list[tuple[int, _Frame | None]]:
    # The detector samples on its source clock. Splitting a movie on an
    # arbitrary frame does not restart that clock. In particular two 24 fps
    # samples can land in one local 200 ms bin while another bin is empty.
    duration = round(seconds * US)
    count = (duration + STEP - 1) // STEP
    _check(len(measured) <= count + 1)
    rows: list[tuple[int, _Frame | None]] = []
    next_us = 0
    previous = -1
    for frame in sorted(measured, key=lambda f: f.at):
        stamp = round(frame.at * US) - round(start * US)
        _check(previous < stamp < duration)
        if stamp - previous > 300_000 or (previous < 0 and stamp >= STEP):
            while next_us < stamp:
                rows.append((next_us, None))
                next_us += STEP
        if previous >= 0 and stamp // STEP == previous // STEP:
            before = rows[-1][1]
            _check(before is not None and before.source == frame.source)
        rows.append((stamp, frame))
        previous = stamp
        next_us = stamp + STEP
    while next_us < duration:
        rows.append((next_us, None))
        next_us += STEP
    _check(0 < len(rows) <= 2 * count + 1)
    return rows


def _basis(yaw: float, pitch: float, roll: float = 0) -> tuple[Vec, Vec, Vec]:
    """Camera right, down, forward axes in level rink coordinates."""
    a, b, r = map(math.radians, (yaw, pitch, roll))
    c, s = math.cos(a), math.sin(a)
    t, p = math.cos(b), math.sin(b)
    u, v = math.cos(r), math.sin(r)
    return (
        (u * c - v * p * s, v * t, -u * s - v * p * c),
        (-u * p * s - v * c, u * t, -u * p * c + v * s),
        (s * t, p, c * t),
    )


def _dot(a: Vec, b: Vec) -> float:
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


class _Camera:
    def __init__(self, lens: Vec):
        _check(isinstance(lens, (list, tuple)) and len(lens) == 3)
        _check(_number(lens[0], -90, 90) and _number(lens[1], -10, 75))
        _check(_number(lens[2], -180, 180))
        self.yaw, self.pitch, _ = lens
        self.right, self.down, self.front = _basis(*lens)
        self.wide = 94
        while not self._fits(self.yaw, self.pitch, self.wide):
            self.wide -= 1

    def angles(self, x: float, y: float) -> tuple[float, float]:
        # Match the player's integer pixel centers and top-left texture origin.
        u = ((x + 0.5) / WIDTH - 0.5) * math.pi
        v = ((y + 0.5) / HEIGHT - 0.5) * math.pi / 2
        a, b, c = math.sin(u) * math.cos(v), math.sin(v), math.cos(u) * math.cos(v)
        rx, ry, rz = (a * self.right[i] + b * self.down[i] + c * self.front[i] for i in range(3))
        return math.degrees(math.atan2(rx, rz)), math.degrees(math.atan2(ry, math.hypot(rx, rz)))

    def _fits(self, yaw: float, pitch: float, fov: float) -> bool:
        """Bound the entire 16:9 rectilinear viewport with a one-degree guard."""
        right, down, front = _basis(yaw, pitch)
        a = math.tan(math.radians(fov / 2))
        b = a * 9 / 16
        # Every corner must be comfortably inside the front hemisphere.
        depth = _dot(front, self.front)
        depth -= a * abs(_dot(right, self.front)) + b * abs(_dot(down, self.front))
        if depth < math.sin(math.radians(1)) * math.sqrt(1 + a * a + b * b):
            return False
        # Latitude extremes can be *between* corners. On each edge maximize
        # (y + slope*t) / sqrt(q + t²) up to the far endpoint.
        ry, dy, fy = (abs(_dot(axis, self.down)) for axis in (right, down, front))
        for fixed, span, slope, limit in ((ry, a, dy, b), (dy, b, ry, a)):
            y, q = fy + fixed * span, 1 + span * span
            t = min(limit, q * slope / y) if y else limit
            if y + t * slope > math.sin(math.radians(44)) * math.sqrt(q + t * t):
                return False
        return True

    def bound(self, yaw: float, pitch: float, fov: float) -> Vec:
        fov = min(fov, self.wide)
        if self._fits(yaw, pitch, fov):
            return yaw, pitch, fov
        # Move toward optical center, preserving field of view.
        dy, dp = yaw - self.yaw, pitch - self.pitch
        lo, hi = 0.0, 1.0
        for _ in range(12):
            mid = (lo + hi) / 2
            if self._fits(self.yaw + dy * mid, self.pitch + dp * mid, fov):
                lo = mid
            else:
                hi = mid
        return self.yaw + dy * lo, self.pitch + dp * lo, fov


_AIMS = np.arange(-68.0, 69.0, 4.0)


def _target(camera: _Camera, points: list[Vec]) -> tuple[float, float, float, int]:
    """Favor a moving group. Neither a puck nor a team is inferred."""
    if len(points) < 2:
        return camera.yaw, camera.pitch, camera.wide, 0
    x, y, motion = np.asarray(points).T
    # Score nearby bearings softly so equal groups lead to a wider shared view.
    distance = ((x[:, None] - x) / 17) ** 2 + ((y[:, None] - y) / 12) ** 2
    density = np.minimum(3, np.exp(-0.5 * distance).sum(axis=1) - 1)
    weight = (0.28 + 1.8 * motion) * (1 + 0.35 * density)
    total = weight.sum()
    reward = weight @ np.exp(-0.5 * ((x[:, None] - _AIMS) / 28) ** 2)
    soft = np.exp((reward - reward.max()) * 16 / total)
    yaw = float(soft @ _AIMS / soft.sum())
    local = weight * np.exp(-0.5 * ((x - yaw) / 28) ** 2)
    pitch = min(40.0, max(5.0, float(local @ y / local.sum())))
    spread = math.sqrt(float(weight @ ((x - yaw) ** 2 + 2 * (y - pitch) ** 2) / total))
    # Several moving groups at opposite ends give poor framing support, even
    # when the total number of tracks and the amount of motion are both high.
    concentration = float(reward.max() / total)
    support = (
        concentration * min(1, len(points) / 6) * (0.22 + 0.78 * min(1.0, float(motion.sum()) / 4))
    )
    # Keep tight groups tight. Allow separated groups room on either side.
    field = max(43 + 1.65 * spread, 89 - 46 * support)
    return *camera.bound(yaw, pitch, field), round(100 * support)


def _smooth(plan: Array) -> None:
    """Look ahead only inside one uninterrupted shot. Limit slew and soften acceleration."""
    if len(plan) < 2:
        return

    def blur(data: Array, radius: int, sigma: float) -> Array:
        weights = np.exp(-0.5 * (np.arange(-radius, radius + 1) / sigma) ** 2)
        padded = np.pad(data, ((radius, radius), (0, 0)), mode="edge")
        return np.stack(
            [np.convolve(col, weights / weights.sum(), "valid") for col in padded.T], axis=1
        )

    weight = np.maximum(5, plan[:, 3:4])
    curve = blur(plan[:, :3] * weight, 9, 3.0) / blur(weight, 9, 3.0)
    # A small preview of observed movement in either direction, no extrapolation.
    curve[:-2, 0] += 0.35 * (curve[2:, 0] - curve[:-2, 0])
    for col, step in zip(curve.T, (6, 3, 3)):
        for line in (col, col[::-1]):
            for i in range(1, len(line)):
                line[i] = max(line[i - 1] - step, min(line[i - 1] + step, line[i]))
    plan[:, :3] = blur(curve, 5, 1.75)


def _measure(
    frame: _Frame, previous: dict[int, Track], serial: int, camera: _Camera
) -> tuple[dict[int, Track], list[Vec], int]:
    current: dict[int, Track] = {}
    points: list[Vec] = []
    for box in frame.tracks:
        _check(isinstance(box, (list, tuple)) and len(box) == 5)
        key, x, y, w, h = box
        _check(type(key) is int and key >= 0 and key not in current)
        _check(_number(x, 0, WIDTH) and _number(y, 0, HEIGHT))
        _check(_number(w, 1, WIDTH - x) and _number(h, 1, HEIGHT - y))
        sx, sy = x + w / 2, y + h
        prior = previous.get(key)
        local, age, motion = 0, 1, 0.0
        if prior:
            prior_id, old, px, py, ph = prior
            distance = math.hypot(sx - px, sy - py) / h
            if 0.63 <= ph / h <= 1.6 and distance <= 1.2:
                local, age = prior_id, old + 1
                motion = min(1.0, max(0.0, (distance - 0.025) * 5))
        if not local:
            serial += 1
            local = serial
        current[key] = local, age, sx, sy, h
        frame.locals.append(local)
        frame.quality.append(2 if age >= 4 else int(age > 1))
        yaw, pitch = camera.angles(sx, sy - h * 0.34)
        if -90 <= yaw <= 90 and -10 <= pitch <= 65:
            points.append((yaw, pitch, motion))
    return current, points, serial


def direct_replay(
    index: dict[str, Any], observations: list[Observation], dest: Path, *, pano: bool
) -> None:
    """Attach local 5 Hz maps for verified 2:1 Pano parts only.

    Mark flat fallback parts with plain=True. Supply only the selected master
    per part and mark the first observation at each access boundary as a cut.
    """
    _check(type(pano) is bool)
    if not pano:
        index.pop("lens", None)
        return
    offsets, frames, stamps = _timeline(index, observations)
    lens = index.get("lens", DEFAULT_LENS)
    camera = _Camera(lens)
    # Smooth the actual observations at their usual cadence. Explicit cuts,
    # gaps, empty detections and source changes still break the shot.
    plan = np.empty((len(frames), 4), dtype=np.float64)
    previous: dict[int, Track] = {}
    shot = serial = 0
    for i, frame in enumerate(frames):
        if frame is None or frame.cut:
            _smooth(plan[shot:i])
            shot = i
            previous = {}
            # A viewer knows this file's index and tick, but not the lengths or
            # detection counts of other clips. Reserve the same range per file.
            file = bisect_right(offsets, i) - 1
            serial = (file * PART_TICKS + i - offsets[file]) * LIMIT
        if frame is None:
            plan[i] = camera.yaw, camera.pitch, camera.wide, 0
            continue
        previous, points, serial = _measure(frame, previous, serial, camera)
        plan[i] = _target(camera, points)
    _smooth(plan[shot:])
    dest.mkdir(mode=0o700, parents=True, exist_ok=True)
    for part, (first, end) in enumerate(pairwise(offsets)):
        if first == end:
            continue
        ticks: list[list[Any]] = []
        # Aligned maps, including historical replays, retain their compact
        # five-element form. Timed maps use local integer microseconds.
        count = math.ceil(index["parts"][part]["seconds"] * HZ - 1e-7)
        timed = count != end - first or any(
            stamps[i] != (i - first) * STEP for i in range(first, end)
        )
        for i in range(first, end):
            yaw, pitch, fov, score = plan[i]
            pose = camera.bound(float(yaw), float(pitch), float(fov))
            frame = frames[i]
            spots = frame.spots() if frame else None
            ticks.append([*(round(n, 2) for n in pose), int(score), spots])
            if timed:
                ticks[-1].append(stamps[i])
        data = json.dumps(ticks, separators=(",", ":"), allow_nan=False).encode()
        _check(len(data) <= 512 * 1024)
        (dest / f"{part}.json").write_bytes(data)
    index["lens"] = list(lens)
