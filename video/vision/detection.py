"""Per-frame player and small-object proposals on an uncalibrated rink view."""

from __future__ import annotations

import hashlib
import math
import os
import sys
import threading
from collections import deque
from collections.abc import Callable, Iterator, Mapping
from concurrent.futures import Future, ThreadPoolExecutor
from contextlib import suppress
from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING, Any, NamedTuple, Self

import cv2 as cv
import numpy as np
from numpy.typing import NDArray
from processor import weights

from . import chip
from .jersey import Colour, Palette, appearance, read_number
from .media import Image, VisionError

if TYPE_CHECKING:
    from onnxruntime import InferenceSession

Box = tuple[int, int, int, int]
Point = tuple[float, float]
_REVIEW_SCORE = 0.30
_REPLAY_SCORE = 0.032
# Two boxes that overlap this far, of all they cover, are one body.
ONE_BODY = 0.75
# From here on a dropped box counts as another body.
_ANOTHER = 0.10
_BEHIND = 8  # So many dropped boxes are held of one kept one.
_MOST = 1000
# People kept in one look: `lookPeople` in replay-format.ts.
PEOPLE = 32
# OpenCV compares scores strictly above its single-precision threshold.
_REVIEW_SCORE_F32 = float(np.float32(_REVIEW_SCORE))
# OpenCV Zoo object_detection_yolox, 640px COCO, class 0 only. Never request
# a model from the network or use a network specified by an upload.
_MODEL_SHA256 = "c5c2d13e59ae883e6af3b45daea64af4833a4951c92d116ec270d9ddbe998063"
# HockeyMON small, a finder for hockey that takes the whole rink in one look, and
# was measured on nothing else. Its file is private: `ready` hands it over checked,
# or says that there is none. Both run on ONNX Runtime.
# It is one finder at two declared sizes, each with its number of rows. The first is
# as wide as the home film's shape needs, so a 2:1 rink has no sides. A wider picture
# would be shrunk to fit it, and goes to the part `finder-wide`.
_WHOLE_HEIGHT = 736
_WHOLE_ROWS = {1472: 22_218, 1984: 29_946}
# Width over height: 2:1, and a little for rounding.
_WIDE = 2.02
_PROCESSOR = "CPUExecutionProvider"
_CHIPS = [
    ("CUDAExecutionProvider", {}),
    ("CoreMLExecutionProvider", {"ModelFormat": "MLProgram", "MLComputeUnits": "CPUAndGPU"}),
]
KINDS = "person", "goalie", "official"  # The last column of it, in this order.
# So many look at a time, each at its own picture, all with the one open file.
# At most four: the memory for more is not measured.
FINDERS = min(4, getattr(os, "process_cpu_count", os.cpu_count)() or 1)


class Found(NamedTuple):
    box: Box
    score: float
    kind: str
    shared: bool = False  # It dropped a box that may be another body.
    behind: tuple[Box, ...] = ()  # The unlike boxes it dropped, surest first.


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


_asked: set[str] = set()  # The finders of the whole rink that this program wanted.


class Detector:
    ahead: Ahead | None = None  # The film that is searched now.
    given: list[Found] | None = None  # What a finder elsewhere said of the next picture.
    # The finders of the whole rink, each part asked for once. None: not to be had.
    # Only ever replaced, never changed in place.
    _wholes: Mapping[str, InferenceSession | None] = {}
    _slow: frozenset[str] = frozenset()  # Parts that failed on the chip in the middle of a film.
    _named = False

    def __init__(self) -> None:
        self._changing = threading.Lock()
        self.net: InferenceSession | None = None
        model = os.environ.get("HONE_YOLOX_PATH")
        if not model:
            return
        try:
            path = Path(model)
            if not path.is_file() or path.stat().st_size != 35_858_002:
                raise VisionError("invalid_model")
            data = path.read_bytes()
            if hashlib.sha256(data).hexdigest() != _MODEL_SHA256:
                raise VisionError("invalid_model")
            # On the processors, one thread.
            self.net = _open(data, chips=False)
        except Exception:  # noqa: BLE001 - the runtime's errors share no narrower class
            _asked.add("finder")  # Somebody wanted to look.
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
        """Everybody in one picture, surest first."""
        assert self.net is not None
        h, w = image.shape[:2]
        scale = 640 / max(h, w)
        dh, dw = int(h * scale), int(w * scale)
        padded = np.full((640, 640, 3), 114, np.uint8)
        padded[:dh, :dw] = cv.resize(image, (dw, dh))
        raw = self.net.run(["output"], {"images": cv.dnn.blobFromImage(padded, swapRB=True)})[0][0]
        if not self._named:
            self._named = True
            weights.opened("finder", None)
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

    def rink(self, image: Image) -> list[Found] | None:
        """Everybody on a whole rink in one look. None: `boxes` finds them in closer views."""
        if self.given is not None:
            return self.given
        if self.net is None:
            return None
        h, w = image.shape[:2]
        # A wide picture has a finder of its own, and the usual one behind it.
        for part in ("finder-wide", "finder") if w > _WIDE * h else ("finder",):
            if part not in self._wholes:
                self._wholes = {**self._wholes, part: _whole_rink(part)}
            while (session := self._wholes[part]) is not None:
                try:
                    if self.ahead and FINDERS > 1:
                        return self.ahead.look(session, image)
                    return _find_whole(session, image)
                except Exception:  # noqa: BLE001 - the runtime's errors share no narrower class
                    if self.ahead:
                        self.ahead.stop()
                    self._after(part, session)
        return None

    def _after(self, part: str, failed: InferenceSession) -> None:
        """A model's file never ends a review. The same file goes on on the processors, once,
        and then the next finder takes over."""
        with self._changing:
            if self._wholes[part] is not failed:
                return  # Another look failed too, and has seen to it.
            again = None
            if chip.HERE and part not in self._slow:
                self._slow = self._slow | {part}
                again = _whole_rink(part, chips=False)
            else:
                print("finder_failed", part, file=sys.stderr)
            if again is None:
                weights.dropped(part)
            self._wholes = {**self._wholes, part: again}

    def apart(self) -> bool:
        """Its finder of the whole rink runs beside the processors, on a chip or a card."""
        if self.net is None or not _runtime()[1]:
            return False
        self.rink(np.zeros((_WHOLE_HEIGHT, 2 * _WHOLE_HEIGHT, 3), np.uint8))
        session = self._wholes.get("finder")
        return session is not None and session.get_providers()[0] != _PROCESSOR

    def look_seconds(self, w: int, h: int, clock: Callable[[], float]) -> float | None:
        """Seconds a look takes with every finder busy, from a few blank ones.
        None: there is no finder of the whole rink to time.
        """
        blank = np.zeros((_WHOLE_HEIGHT, round(_WHOLE_HEIGHT * w / h), 3), np.uint8)
        if self.rink(blank) is None:  # Opens the finder, which is not timed.
            return None
        with ThreadPoolExecutor(FINDERS) as pool:
            began = clock()
            list(pool.map(self.rink, [blank] * (3 * FINDERS)))
        return (clock() - began) / (3 * FINDERS)

    def boxes(
        self, image: Image, gray: Image | None = None, *, proposals: list[Found] | None = None
    ) -> list[Box]:
        if self.net is not None:
            if proposals is None:
                return [one.box for one in self.find(image, _REVIEW_SCORE)]
            found = self.find(image, _REPLAY_SCORE)
            # NMS visits high scores first. Later, weaker boxes cannot suppress
            # them. Bound only the replay proposals, never the review result.
            proposals.extend(found[:96])
            return strong(found)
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
            if len(out) >= PEOPLE:
                break
        return out


class Ahead:
    """A film's pictures in their order, with the next ones already being looked at.

    What a finder says of a picture, and an error in reading one, comes out only at that
    picture's turn. So whoever follows the film sees what one finder would have said.
    """

    def __init__(self, film: Iterator[tuple[int, Image]], detector: Detector) -> None:
        self._film, self._detector = film, detector
        self._waiting: deque[tuple[int, Image, Future[list[Found]] | None]] = deque()
        self._look: Future[list[Found]] | None = None  # at the picture whose turn it is
        self._late: Exception | None = None
        self._pool: ThreadPoolExecutor | None = None
        self._threads = 0

    def __enter__(self) -> Self:
        self._detector.ahead = self
        return self

    def __exit__(self, *_: object) -> None:
        self._detector.ahead = None
        self.stop()

    def __iter__(self) -> Iterator[tuple[int, Image]]:
        while True:
            if self._waiting:
                pts, image, self._look = self._waiting.popleft()
            elif one := self._read():
                (pts, image), self._look = one, None
            else:
                break
            yield pts, image
        if self._late:
            raise self._late

    def _read(self) -> tuple[int, Image] | None:
        try:
            return next(self._film, None)
        except Exception as error:  # noqa: BLE001 - raised at its own turn
            self._late = error
            return None

    def look(self, session: InferenceSession, image: Image) -> list[Found]:
        """At the picture whose turn it is. Only this reads ahead: no ice, no looks."""
        if self._pool is None:
            # One processor for each finder. This counts for the whole program.
            self._threads = cv.getNumThreads()
            cv.setNumThreads(1)
            self._pool = ThreadPoolExecutor(FINDERS, "finder")
        now = self._look or self._pool.submit(_find_whole, session, image)
        # With the one of now, two more pictures than finders are held at most.
        while len(self._waiting) <= FINDERS and (one := self._read()):
            self._waiting.append((*one, self._pool.submit(_find_whole, session, one[1])))
        return now.result()

    def stop(self) -> None:
        """No helper is left when this returns: each ends the look it is at."""
        if self._pool:
            self._pool.shutdown(cancel_futures=True)
            self._pool = None
            cv.setNumThreads(self._threads)
            # What it said of the next pictures goes too. Another finder may look at them.
            self._look = None
            self._waiting = deque((pts, image, None) for pts, image, _ in self._waiting)


def strong(found: list[Found]) -> list[Box]:
    return [one.box for one in found if one.score > _REVIEW_SCORE_F32]


def ended() -> None:
    """At the end of a job on a machine with a chip. Its log says of each finder that was asked
    for where it ran, and of a job that asked for none only this."""
    if chip.HERE and not _asked:
        print("finder_not_needed", file=sys.stderr)


def _whole_rink(part: str, *, chips: bool = True) -> InferenceSession | None:
    _asked.add(part)
    folder = os.environ.get("HONE_MODELS")
    if not folder:
        return None
    model = weights.ready(Path(folder).parent, part)
    if model is None:
        print("finder_not_opened", part, file=sys.stderr)
        return None
    # Core ML compiles this file as it opens it, and may be refused that behind walls. The same
    # file then looks on the processors: slower, and still far better than the image's own.
    ways = ((True, False) if chips else (False,)) if chip.HERE else (True,)
    for way in ways:
        with suppress(Exception):  # As above: whatever the runtime raises.
            session = _open(model.data, chips=way)
            # Some files open and fail only at their first look. Let that one be blank.
            _find_whole(session, np.zeros((_WHOLE_HEIGHT, 2 * _WHOLE_HEIGHT, 3), np.uint8))
            break
    else:
        print("finder_not_opened", part, file=sys.stderr)
        return None
    if way and chip.HERE and session.get_providers()[0] != _PROCESSOR:
        print("finder_on_chip", part, file=sys.stderr)
    elif chip.HERE:
        print("finder_on_processors", part, file=sys.stderr)
        if not way:
            chip.left([model.sha])
    weights.opened(part, model.sha)
    # A review's `finder` is the file that looked, not the image's, which did not. Where
    # the usual one looked too, each keeps its own name.
    if part != "finder" and "finder" not in weights.ran():
        weights.opened("finder", model.sha)
    return session


def _runtime() -> tuple[Any, list[Any]]:
    """The runtime, and where it can look faster here than on the processors."""
    # The image sets it too. It has to stand before the runtime is first loaded.
    os.environ["ORT_DISABLE_TELEMETRY"] = "1"
    import onnxruntime as ort

    return ort, [one for one in _CHIPS if one[0] in ort.get_available_providers()]


def _open(data: bytes, *, chips: bool = True) -> InferenceSession:
    """The checked bytes, never a path."""
    ort, here = _runtime()
    options = ort.SessionOptions()
    options.intra_op_num_threads = 1  # There is a finder for each processor.
    options.inter_op_num_threads = 1
    # A fault is raised. Its printed text would stay in the kept log.
    options.log_severity_level = 4
    return ort.InferenceSession(data, options, providers=[*(here if chips else []), _PROCESSOR])


def _find_whole(session: InferenceSession, image: Image) -> list[Found]:
    h, w = image.shape[:2]
    # The wide file names its number of pictures and does not count it: that one is left out.
    shape = session.get_inputs()[0].shape[1:]
    width, height = shape[-1], _WHOLE_HEIGHT
    if width not in _WHOLE_ROWS or shape != [3, height, width]:
        raise VisionError("invalid_model")
    scale = min(width / w, height / h)
    dw, dh = round(w * scale), round(h * scale)
    left, top = (width - dw) // 2, (height - dh) // 2
    padded = np.zeros((height, width, 3), np.uint8)
    padded[top : top + dh, left : left + dw] = cv.resize(image, (dw, dh))
    (raw,) = session.run(["output"], {"input": cv.dnn.blobFromImage(padded, 1 / 255, swapRB=True)})
    if raw.shape != (1, _WHOLE_ROWS[width], 6) or not np.isfinite(raw).all():
        raise VisionError("invalid_model")
    rows = raw[0]
    # Its sureties run higher than the other finder's. On public pictures this
    # line gives as many extra boxes at 0.30 and 0.032 as that one does there.
    sure = np.exp(0.8817 * np.log(np.clip(rows[:, 4], 1e-9, 1)) - 0.7237)
    keep = sure >= _REPLAY_SCORE
    # Corners in its own picture. A box may reach past the edge, and must still say
    # so: whoever is cut by the edge is left out. The limit only bounds the numbers.
    ends = (rows[keep, :4] - (left, top, left, top)) * (w / dw, h / dh, w / dw, h / dh)
    ends = np.clip(ends.round(), (-w, -h, -w, -h), (2 * w, 2 * h, 2 * w, 2 * h)).astype(int)
    boxes = np.column_stack((ends[:, :2], ends[:, 2:] - ends[:, :2]))
    solid = (boxes[:, 2:] > 0).all(axis=1)
    # It also tells goalies and officials, not yet well enough on our film to be
    # believed by itself: `roles.hint` asks for more before it believes an official.
    kinds = np.clip(np.rint(rows[keep, 5]), 0, len(KINDS) - 1).astype(int)
    return _apart(boxes[solid], sure[keep][solid], kinds[solid])


def _apart(
    boxes: NDArray[np.int64], scores: NDArray[np.floating], kinds: NDArray[np.int64]
) -> list[Found]:
    """One box for each body, surest first. A box that drops another body says so."""
    limit = 0.45
    if not len(boxes):
        return []
    # Every kept box is held against every other: a made picture must not fill the memory.
    first = np.argsort(-scores, kind="stable")[:_MOST]
    boxes, scores, kinds = boxes[first], scores[first], kinds[first]
    found, sure = boxes.tolist(), scores.tolist()
    kept = np.asarray(cv.dnn.NMSBoxes(found, sure, _REPLAY_SCORE, limit), dtype=int)
    start, size = boxes[:, :2], boxes[:, 2:]
    area = size.prod(axis=1)
    side = np.minimum((start + size)[kept, None], start + size) - np.maximum(
        start[kept, None], start
    )
    both = side.clip(0).prod(axis=2)
    overlap = both / (area[kept, None] + area - both)
    # A dropped box that is nearly some kept one is that body again, not another.
    # A very weak one is mostly nobody, and would hide numbers for nothing.
    other = (overlap > limit) & ~(overlap >= ONE_BODY).any(axis=0) & (scores >= _ANOTHER)
    shared = (other & (scores[kept, None] >= scores)).any(axis=1)
    # However weak, an unlike one may be somebody half hidden. It is held by the kept
    # box it lies in the most. The follower takes it only where it expects somebody.
    unlike = np.flatnonzero((overlap > limit).any(axis=0) & ~(overlap >= ONE_BODY).any(axis=0))
    behind: list[list[Box]] = [[] for _ in kept]
    for i, owner in zip(unlike.tolist(), overlap[:, unlike].argmax(axis=0).tolist(), strict=True):
        if len(behind[owner]) < _BEHIND:
            behind[owner].append(tuple(found[i]))
    return [
        Found(tuple(found[i]), sure[i], KINDS[kinds[i]], bool(two), tuple(more))
        for i, two, more in zip(kept, shared, behind, strict=True)
    ]


def describe(image: Image, box: Box, colors: Palette | None) -> Player:
    x, y, bw, bh = box
    shirt = image[y + int(bh * 0.21) : y + int(bh * 0.60), x + int(bw * 0.12) : x + int(bw * 0.88)]
    torso = shirt[:, int(shirt.shape[1] * 0.16) : int(shirt.shape[1] * 0.84)]
    colour, side = appearance(torso, colors)
    sharpness = float(cv.Laplacian(cv.cvtColor(shirt, cv.COLOR_BGR2GRAY), cv.CV_32F).var())
    # Numbers run up to the shoulders. Keep the narrower kit swatch
    # separate so the background doesn't change the side estimate.
    back = image[y + int(bh * 0.12) : y + int(bh * 0.58), x + int(bw * 0.06) : x + int(bw * 0.94)]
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
