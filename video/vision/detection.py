"""Per-frame player and small-object proposals on an uncalibrated rink view."""

from __future__ import annotations

import hashlib
import math
import os
from dataclasses import dataclass
from pathlib import Path
from typing import NamedTuple

import cv2 as cv
import numpy as np

from .jersey import Colour, Palette, appearance, read_number
from .media import Image, VisionError

Box = tuple[int, int, int, int]
Point = tuple[float, float]
Scored = tuple[Box, float]
_REVIEW_SCORE = 0.30
# OpenCV compares scores strictly above its single-precision threshold.
_REVIEW_SCORE_F32 = float(np.float32(_REVIEW_SCORE))
# OpenCV Zoo object_detection_yolox, 640px COCO, class 0 only. Never request
# a model from the network or use a network specified by an upload.
_MODEL_SHA256 = "c5c2d13e59ae883e6af3b45daea64af4833a4951c92d116ec270d9ddbe998063"
# HockeyMON small, a finder for hockey that takes the whole rink in one look. Its
# file is private: it comes from the folder in HONE_MODELS, never with the code.
_WHOLE_FILE = "finder-hockeymon-s.onnx"
_WHOLE_SHA256 = "c5cb9aa0f77e5413718be8597f0a07f6280583b0b057dd15ab42dd070684e6f0"
_WHOLE_BYTES = 44_607_151
_WHOLE_INPUT = 1984, 736
_WHOLE_OUTPUT = 1, 29_946, 6


class Found(NamedTuple):
    box: Box
    score: float
    kind: str


@dataclass(slots=True)
class Player:
    box: Box
    colour: Colour
    side: str | None
    number: str | None
    sharpness: float
    # Retain native precision for anonymous replay, independent of clip scaling.
    pano_box: Box | None = None
    sweater: int = 0
    # Exact source pixels, distinct from the normalized 3840 × 1920 replay plane.
    native_box: Box | None = None
    stamp: int | None = None
    ink: bool | None = None
    # The box may hold two bodies, so no number read in it is anybody's.
    shared: bool = False


class Detector:
    # One look takes in the whole picture. The other finder needs closer views.
    whole = False

    def __init__(self) -> None:
        self.net = _whole_rink()
        if self.net is not None:
            self.whole = True
            return
        model = os.environ.get("HONE_YOLOX_PATH")
        if not model:
            return
        try:
            path = Path(model)
            if not path.is_file() or path.stat().st_size != 35_858_002:
                raise VisionError("invalid_model")
            with path.open("rb") as file:
                if hashlib.file_digest(file, "sha256").hexdigest() != _MODEL_SHA256:
                    raise VisionError("invalid_model")
            # Keep the same inputs and model. Use the classic CPU engine for Winograd.
            self.net = cv.dnn.readNetFromONNX(str(path), cv.dnn.ENGINE_CLASSIC)
            self.net.enableWinograd(True)
        except (OSError, cv.error):
            raise VisionError("invalid_model") from None
        grids, strides = [], []
        for stride in (8, 16, 32):
            dim = 640 // stride
            y, x = np.mgrid[:dim, :dim]
            grids.append(np.stack((x, y), axis=-1).reshape(-1, 2))
            strides.append(np.full((dim * dim, 1), stride))
        self.grid = np.concatenate(grids)
        self.strides = np.concatenate(strides)

    def find(self, image: Image, floor: float) -> list[Found]:
        """Everybody in one picture, surest first. A new finder replaces only this and its model."""
        assert self.net is not None
        if self.whole:
            return _find_whole(self.net, image, floor)
        h, w = image.shape[:2]
        scale = 640 / max(h, w)
        dh, dw = int(h * scale), int(w * scale)
        padded = np.full((640, 640, 3), 114, np.uint8)
        padded[:dh, :dw] = cv.resize(image, (dw, dh))
        self.net.setInput(cv.dnn.blobFromImage(padded, swapRB=True))
        raw = self.net.forward()[0]
        confidence = raw[:, 4] * raw[:, 5]
        keep = confidence >= floor
        if not keep.any():
            return []
        size = np.exp(raw[keep, 2:4]) * self.strides[keep] / scale
        corner = (raw[keep, :2] + self.grid[keep]) * self.strides[keep] / scale - size / 2
        boxes = np.column_stack((corner, size)).round().astype(int).tolist()
        scores = confidence[keep].tolist()
        indices = cv.dnn.NMSBoxes(boxes, scores, floor, 0.50)
        # This model knows a person, not a goalie or an official.
        return [Found(tuple(boxes[i]), scores[i], "person") for i in indices]

    def boxes(
        self, image: Image, gray: Image | None = None, *, proposals: list[Scored] | None = None
    ) -> list[Box]:
        if self.net is not None:
            if proposals is None:
                return [one.box for one in self.find(image, _REVIEW_SCORE)]
            found = self.find(image, 0.032)
            # NMS visits high scores first. Later, weaker boxes cannot suppress
            # them. Bound only the replay proposals, never the review result.
            proposals.extend((one.box, one.score) for one in found[:96])
            return [one.box for one in found if one.score > _REVIEW_SCORE_F32]
        if gray is None:
            gray = np.asarray(cv.cvtColor(image, cv.COLOR_BGR2GRAY), dtype=np.uint8)
        return _silhouettes(image, gray)

    def players(self, image: Image, gray: Image, colors: Palette | None) -> list[Player]:
        boxes = self.boxes(image, gray)
        h, w = gray.shape
        out = []
        for x, y, bw, bh in boxes:
            if (
                bh < max(23, h * 0.046)
                or bw < 9
                or y + bh < h * 0.22
                or x < 0
                or y < 0
                or x + bw > w
                or y + bh > h
            ):
                continue
            out.append(describe(image, (x, y, bw, bh), colors))
            if len(out) >= 24:
                break
        return out


def _whole_rink() -> cv.dnn.Net | None:
    folder = os.environ.get("HONE_MODELS")
    if not folder:
        return None
    try:
        with (Path(folder) / _WHOLE_FILE).open("rb") as file:
            # One byte more than it may have is enough to refuse a larger file.
            data = file.read(_WHOLE_BYTES + 1)
        if len(data) != _WHOLE_BYTES or hashlib.sha256(data).hexdigest() != _WHOLE_SHA256:
            return None
        # Open the very bytes that were checked, not the file again.
        net = cv.dnn.readNetFromONNX(np.frombuffer(data, np.uint8), cv.dnn.ENGINE_CLASSIC)
        net.enableWinograd(True)
        return net
    except (OSError, cv.error):
        return None


def _find_whole(net: cv.dnn.Net, image: Image, floor: float) -> list[Found]:
    h, w = image.shape[:2]
    width, height = _WHOLE_INPUT
    scale = min(width / w, height / h)
    dw, dh = round(w * scale), round(h * scale)
    left, top = (width - dw) // 2, (height - dh) // 2
    padded = np.zeros((height, width, 3), np.uint8)
    padded[top : top + dh, left : left + dw] = cv.resize(image, (dw, dh))
    net.setInput(cv.dnn.blobFromImage(padded, 1 / 255, swapRB=True))
    raw = net.forward()
    if raw.shape != _WHOLE_OUTPUT or not np.isfinite(raw).all():
        raise VisionError("invalid_model")
    rows = raw[0]
    # Its sureties run higher than the other finder's. On public pictures this
    # line gives as many extra boxes at 0.30 and 0.032 as that one does there.
    sure = np.exp(0.8817 * np.log(np.clip(rows[:, 4], 1e-9, 1)) - 0.7237)
    keep = sure >= floor
    # Corners in its own picture. Bring them back and cut them at the edge.
    ends = (rows[keep, :4] - (left, top, left, top)) * (w / dw, h / dh, w / dw, h / dh)
    ends = np.clip(ends.round(), 0, (w, h, w, h)).astype(int)
    boxes = np.column_stack((ends[:, :2], ends[:, 2:] - ends[:, :2]))
    solid = (boxes[:, 2:] > 0).all(axis=1)
    found, scores = boxes[solid].tolist(), sure[keep][solid].tolist()
    if not found:
        return []
    # It also tells goalies and officials, but not yet well enough on our film.
    indices = cv.dnn.NMSBoxes(found, scores, floor, 0.45)
    return [Found(tuple(found[i]), scores[i], "person") for i in indices]


def describe(image: Image, box: Box, colors: Palette | None) -> Player:
    x, y, bw, bh = box
    shirt = image[
        y + int(bh * 0.21) : y + int(bh * 0.60), x + int(bw * 0.12) : x + int(bw * 0.88)
    ]
    torso = shirt[:, int(shirt.shape[1] * 0.16) : int(shirt.shape[1] * 0.84)]
    colour, side = appearance(torso, colors)
    sharpness = float(cv.Laplacian(cv.cvtColor(shirt, cv.COLOR_BGR2GRAY), cv.CV_32F).var())
    # Numbers run up to the shoulders. Keep the narrower kit swatch
    # separate so the background doesn't change the side estimate.
    back = image[
        y + int(bh * 0.12) : y + int(bh * 0.58), x + int(bw * 0.06) : x + int(bw * 0.94)
    ]
    number = read_number(back) if sharpness >= 40 else None
    return Player(box, colour, side, number, sharpness)


def _silhouettes(image: Image, gray: Image) -> list[Box]:
    """Fallback for a bright ice background. Motion is checked across the track."""
    h, w = gray.shape
    ice = float(np.percentile(gray[h // 3 :: 6, ::6], 84))
    if ice < 100:
        return []
    sat = cv.cvtColor(image, cv.COLOR_BGR2HSV)[:, :, 1]
    foreground = (gray < ice * 0.72) | ((sat > 94) & (gray < ice * 0.95))
    # Remove thin rink lines before joining the helmet, torso and legs.
    kernel = cv.getStructuringElement(cv.MORPH_RECT, (max(2, h // 180), max(3, h // 105)))
    fg = cv.morphologyEx(foreground.astype(np.uint8), cv.MORPH_OPEN, kernel)
    join = cv.getStructuringElement(cv.MORPH_RECT, (max(3, h // 130), max(5, h // 62)))
    fg = cv.morphologyEx(fg, cv.MORPH_CLOSE, join)
    count, _, stats, _ = cv.connectedComponentsWithStats(fg)
    if count > 3000:
        return []
    boxes: list[Box] = []
    for x, y, bw, bh, area in stats[1:].tolist():
        if (
            not max(23, h * 0.048) <= bh < h * 0.85
            or not 0.21 < bw / bh < 1.10
            or y + bh < h * 0.22
            or area < bw * bh * 0.24
            or min(x, y) <= 1
            or x + bw >= w - 1
            or y + bh >= h - 1
        ):
            continue
        around = gray[
            y + bh * 2 // 3 : min(h, y + bh + bh // 5), max(0, x - bw // 2) : x + bw + bw // 2
        ]
        if (around >= ice * 0.80).mean() >= 0.28:
            boxes.append((x, y, bw, bh))
    return sorted(boxes, key=lambda b: -b[3])


def motion(prev: Image | None, gray: Image) -> tuple[Point, bool]:
    """Estimate camera translation on small images. A large cut ends all links."""
    if prev is None:
        return (0.0, 0.0), False
    h, w = gray.shape
    (x, y), response = cv.phaseCorrelate(prev.astype(np.float32), gray.astype(np.float32))
    if response < 0.15 or abs(x) > w * 0.20 or abs(y) > h * 0.20 or not math.isfinite(x + y):
        x = y = 0.0
    warp = np.array([[1, 0, x], [0, 1, y]], dtype=np.float32)
    shifted = cv.warpAffine(prev, warp, (w, h), borderMode=cv.BORDER_REPLICATE)
    diff = cv.absdiff(gray, shifted)
    # On uniform ice a single moving jersey can dominate phase correlation.
    # A camera pan must improve alignment in several separated parts of the view.
    original = cv.absdiff(prev, gray)
    before = cv.resize(original, (6, 4), interpolation=cv.INTER_AREA)
    after = cv.resize(diff, (6, 4), interpolation=cv.INTER_AREA)
    rows, cols = np.where((before > 2) & (after < before * 0.80))
    if len(cols) < 4 or (np.ptp(cols) < 3 and np.ptp(rows) < 3):
        x, y, diff = 0.0, 0.0, original
    cut = diff.mean() > 38 or (diff > 40).mean() > 0.37
    return (x, y), bool(cut)


def dark_points(gray: Image, boxes: list[Box]) -> list[Point]:
    """Isolated dark spots on bright ice. Sticks, markings and noise can resemble pucks."""
    h, w = gray.shape
    radius = max(3, round(max(w, h) * 0.006))
    mask = cv.inRange(gray, 0, 87)
    mask[: h // 5] = 0
    for x, y, bw, bh in boxes:
        mask[y : y + bh, x : x + bw] = 0
    count, _, stats, centers = cv.connectedComponentsWithStats(mask)
    if count > 5000:
        return []
    answers = []
    for i, (x, y, bw, bh, area) in enumerate(stats[1:].tolist(), 1):
        if not (
            3 <= area <= radius**2 * 3
            and 1 <= bh <= 2 * radius
            and 2 <= bw <= 3 * radius
            and 0.55 <= bw / bh <= 3.6
            and area >= 0.45 * bw * bh
        ):
            continue
        margin = radius * 2
        x0, y0 = x - margin, y - margin
        if x0 < 0 or y0 < 0 or x + bw + margin >= w or y + bh + margin >= h:
            continue
        patch = gray[y0 : y + bh + margin, x0 : x + bw + margin]
        if (patch > 132).sum() < 0.93 * (patch.size - area) or (patch < 96).sum() > area + 3:
            continue
        contrast = float(patch.mean() - gray[y : y + bh, x : x + bw].mean())
        if contrast >= 86:
            answers.append((contrast, (float(centers[i, 0]), float(centers[i, 1]))))
    return [xy for _, xy in sorted(answers, reverse=True)[:15]]
