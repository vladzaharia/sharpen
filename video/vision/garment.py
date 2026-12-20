"""Transient clothing colours and adjacent-sample motion for anonymous replay links."""

from __future__ import annotations

from statistics import median

import cv2 as cv
import numpy as np
from numpy.typing import NDArray

from .detection import Box, Point
from .media import Image


def _inside(box: Box, size: tuple[int, int]) -> bool:
    x, y, w, h = box
    return 0 <= x < x + w <= size[0] and 0 <= y < y + h <= size[1]


def describe(
    native: Image,
    boxes: list[Box],
    *,
    fabrics: list[Image] | None = None,
) -> list[tuple[tuple[float, ...], tuple[float, ...]]]:
    """Return shirt and gear colours in native box order, without head appearance."""
    if not boxes:
        return []
    if native.ndim != 3 or native.shape[2] != 3 or native.dtype != np.uint8:
        raise ValueError("Expected an 8-bit BGR frame")
    size = native.shape[1], native.shape[0]
    n = len(boxes)
    patches = np.empty((n, 22, 14, 3), np.float32)
    for i, box in enumerate(boxes):
        if not _inside(box, size):
            raise ValueError("Expected a complete native box")
        x, y, w, h = box
        region = native[y : y + h, x : x + w]
        crop = cv.resize(region, (14, 22), interpolation=cv.INTER_AREA)
        lab = np.asarray(cv.cvtColor(crop, cv.COLOR_BGR2LAB), dtype=np.uint8)
        patches[i] = lab
        if fabrics is not None:
            fabrics.append(lab)

    tops = patches[:, 4:11, 3:11].reshape(n, -1, 3)
    socks = patches[:, 15:20, 2:12].reshape(n, -1, 3)
    waist = patches[:, 11:14, 3:11].reshape(n, -1, 3)
    colour = np.array([1 / 125, 1 / 20, 1 / 23])
    shirts = 0.5 * (tops.mean(1) + np.median(tops, axis=1)) * colour
    gear = np.column_stack(
        (socks.mean(1) * np.array([1 / 135, 1 / 29, 1 / 24]), waist.mean(1)[:, 0] / 230)
    )
    return [
        (tuple(shirt), tuple(kit))
        for shirt, kit in zip(shirts.tolist(), gear.tolist(), strict=True)
    ]


def _points(
    image: Image, boxes: list[Box], size: tuple[int, int], scale: Point
) -> tuple[NDArray[np.float32], list[tuple[int, slice]]]:
    # Pack only usable corners so both optical flow passes run once per pair.
    sx, sy = scale
    points = np.empty((20 * len(boxes), 2), np.float32)
    groups = []
    start = 0
    for i, box in enumerate(boxes):
        if not _inside(box, size):
            continue
        x, y, w, h = box
        left, top = round((x + w * 0.12) / sx), round((y + h * 0.045) / sy)
        right, bottom = round((x + w * 0.88) / sx), round((y + h * 0.74) / sy)
        if min(right - left, bottom - top) < 3:
            continue
        roi = image[top:bottom, left:right]
        spacing = max(h / sy * 0.063, 2.4)
        corners = cv.goodFeaturesToTrack(roi, 20, 0.04, spacing, blockSize=3)
        if corners is None or len(corners) < 3:
            continue
        end = start + len(corners)
        points[start:end] = corners.reshape(-1, 2) + np.array([left, top], np.float32)
        groups.append((i, slice(start, end)))
        start = end
    return points[:start], groups


def flow(
    previous_gray: Image, gray: Image, boxes: list[Box], size: tuple[int, int]
) -> list[Point | None]:
    """Native pixel displacement from one 5 Hz sample to its immediate successor."""
    result: list[Point | None] = [None] * len(boxes)
    if (
        not boxes
        or gray.ndim != 2
        or gray.shape != previous_gray.shape
        or gray.dtype != np.uint8
        or previous_gray.dtype != np.uint8
        or min(gray.shape) < 11
        or min(size) <= 0
    ):
        return result
    scale = size[0] / gray.shape[1], size[1] / gray.shape[0]
    src, groups = _points(previous_gray, boxes, size, scale)
    if not groups:
        return result

    pos, ok, err = cv.calcOpticalFlowPyrLK(
        previous_gray,
        gray,
        src,
        np.empty_like(src),
        winSize=(11, 11),
        maxLevel=2,
        criteria=(cv.TERM_CRITERIA_EPS | cv.TERM_CRITERIA_COUNT, 10, 0.05),
    )
    valid = ok.ravel().astype(bool) & (err.ravel() < 28)
    back, ok, err = cv.calcOpticalFlowPyrLK(
        gray,
        previous_gray,
        pos,
        src.copy(),
        flags=cv.OPTFLOW_USE_INITIAL_FLOW,
        winSize=(9, 9),
        maxLevel=0,
    )
    valid &= ok.ravel().astype(bool) & (err.ravel() < 27)
    valid &= np.linalg.norm(back - src, axis=1) < 1.65
    displacement = (pos - src) * np.array(scale, np.float32)
    for i, span in groups:
        inliers = displacement[span][valid[span]]
        if len(inliers) >= 3:
            dx, dy = inliers.T.tolist()
            result[i] = median(dx), median(dy)
    return result
