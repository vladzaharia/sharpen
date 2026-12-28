"""Private model files handed to this process. Nothing is opened before it is checked."""

from __future__ import annotations

import json
import re
from collections.abc import Iterator
from hashlib import sha256
from io import BufferedIOBase
from pathlib import Path
from typing import Any, NamedTuple

MAX_BYTES = 120_000_000
PARTS = (
    "finder",
    "numbers-first",
    "numbers",
    "finder-wide",
    "puck-b",
    "puck-c",
    "puck-judge",
    "bodies",
    "ink",
    "board-starbucks",
    "board-smartsheet",
    "board-kent",
    "board-olympic",
)
FILE = re.compile(r"[a-z0-9][a-z0-9-]{0,60}\.(onnx|npz)")
SHA = re.compile(r"[0-9a-f]{64}")
# The only parts `src/team/coaching/run-evidence.ts` accepts in a review's versions.
# It refuses them all for one it does not know.
_DOMAINS = (b"", b"ai.onnx")
# The sets a file may list without using them: what our exporter writes, and no other.
_LISTED = (
    *_DOMAINS,
    b"ai.onnx.ml",
    b"ai.onnx.training",
    b"ai.onnx.preview",
    b"ai.onnx.preview.training",
    b"com.microsoft",
    b"com.microsoft.experimental",
    b"com.microsoft.nchwc",
    b"org.pytorch.aten",
)
_MANIFEST = Path(__file__).parents[1] / "weights.json"
_ran: dict[str, str] = {}


class Model(NamedTuple):
    data: bytes
    sha: str


class Refused(ValueError):
    pass


def _number(data: memoryview, at: int) -> tuple[int, int]:
    value = 0
    for shift in range(0, 70, 7):
        if at >= len(data):
            break
        byte = data[at]
        at += 1
        value |= (byte & 0x7F) << shift
        if byte < 0x80:
            return value, at
    raise Refused("not_onnx")


def _fields(data: memoryview) -> Iterator[tuple[int, int | memoryview]]:
    """Every field of one protobuf message, repeated ones each time."""
    at = 0
    while at < len(data):
        key, at = _number(data, at)
        # The runtime drops the bits above 32 and would see another field than we do.
        if key > 0xFFFFFFFF:
            raise Refused("not_onnx")
        field, kind = key >> 3, key & 7
        if not field or kind not in (0, 1, 2, 5):
            raise Refused("not_onnx")
        if kind == 0:
            value, at = _number(data, at)
            yield field, value
            continue
        size = {1: 8, 5: 4}.get(kind)
        if size is None:
            size, at = _number(data, at)
        if at + size > len(data):
            raise Refused("cut")
        yield field, data[at : at + size]
        at += size


# For each message, the fields that lead to a node or a tensor.
_INSIDE: dict[str, dict[int, str]] = {
    "model": {7: "graph", 8: "opset"},
    "graph": {1: "node", 5: "tensor", 15: "sparse"},
    "node": {5: "attribute"},
    "attribute": {
        5: "tensor",
        6: "graph",
        10: "tensor",
        11: "graph",
        22: "sparse",
        23: "sparse",
    },
    "sparse": {1: "tensor", 2: "tensor"},
    "tensor": {},
    "opset": {},
}


def _walk(kind: str, data: memoryview, depth: int) -> None:
    if depth > 32:
        raise Refused("not_onnx")
    for field, value in _fields(data):
        # Training graphs and local functions are operators of the file's own.
        if kind == "model" and field in (20, 25):
            raise Refused("custom_operator")
        # A node may use ONNX's own operators only, whatever else the file lists.
        if (kind, field) == ("opset", 1) and (
            not isinstance(value, memoryview) or bytes(value) not in _LISTED
        ):
            raise Refused("custom_operator")
        if (kind, field) == ("node", 7) and (
            not isinstance(value, memoryview) or bytes(value) not in _DOMAINS
        ):
            raise Refused("custom_operator")
        if kind == "tensor" and (field == 13 or (field == 14 and value != 0)):
            raise Refused("external_data")
        if inner := _INSIDE[kind].get(field):
            if not isinstance(value, memoryview):
                raise Refused("not_onnx")
            _walk(inner, value, depth + 1)


def check_onnx(data: bytes) -> None:
    """One whole ONNX model: standard operators only, every number inside the file."""
    # onnxruntime guesses the form of bytes by this mark, and would run another model.
    if data[4:8] == b"ORTM":
        raise Refused("not_onnx")
    view = memoryview(data)
    if not {7, 8} <= {field for field, _ in _fields(view)}:
        raise Refused("not_onnx")
    _walk("model", view, 0)


def check_board(data: bytes) -> None:
    from vision import board

    try:
        board.opened(data)
    except board.Refused as error:
        raise Refused(*error.args) from None


def is_board(name: str) -> bool:
    """A rink's scoreboard: plain numbers for `vision/board.py`, and no network."""
    return name.startswith("board-")


def check(data: bytes, size: int, digest: str, name: str) -> None:
    if not 0 < size <= MAX_BYTES or len(data) != size:
        raise Refused("size")
    if sha256(data).hexdigest() != digest:
        raise Refused("hash")
    if is_board(name):
        check_board(data)
    else:
        check_onnx(data)


def _is_form(name: str, digest: str, size: int) -> bool:
    """Whether weights.json lists this form of the part for a chip like the one here."""
    from vision import chip

    if not chip.HERE:
        return False
    try:
        listed = json.loads(_MANIFEST.read_bytes())[name]["versions"].values()
    except OSError:
        return False
    return {"sha256": digest, "bytes": size} in [version.get("chip") for version in listed]


def take(root: Path, body: BufferedIOBase, size: int, digest: str, name: str, file: str) -> int:
    """Keep one handed-over file, only when all of it is what it should be."""
    form = name in PARTS and file == f"{digest}.coreml" and _is_form(name, digest, size)
    kind = FILE.fullmatch(file)
    known = kind and (kind[1] == "npz") == is_board(name)
    if name not in PARTS or not SHA.fullmatch(digest) or not (form or known):
        return 400
    if size > MAX_BYTES:
        return 413
    folder = root / "weights"
    part = folder / f"{name}.part"
    try:
        folder.mkdir(mode=0o700, exist_ok=True)
        data = body.read(size)
        if form:
            if sha256(data).hexdigest() != digest:
                raise Refused("hash")
        else:
            check(data, size, digest, name)
        part.write_bytes(data)
        part.replace(folder / file)
        if form:
            return 204  # `vision/chip.py` finds it by its hash.
        note = {"file": file, "bytes": size, "sha256": digest}
        (folder / f"{name}.json").write_text(json.dumps(note))
    except (OSError, Refused):
        part.unlink(missing_ok=True)
        return 400
    return 204


def ready(root: Path, name: str) -> Model | None:
    """The part's checked bytes, or None: use the model in the image, or do without."""
    if name not in PARTS:
        return None
    folder = root / "weights"
    try:
        note = json.loads((folder / f"{name}.json").read_bytes())
        with (folder / note["file"]).open("rb") as file:
            data = file.read(MAX_BYTES + 1)
        check(data, note["bytes"], note["sha256"], name)
    except (OSError, ValueError, KeyError, TypeError):
        return None
    return Model(data, note["sha256"])


def noted(name: str, sha: str) -> dict[str, Any]:
    """What `weights.json` says of one version of a part."""
    return json.loads(_MANIFEST.read_bytes())[name]["versions"][sha]


def part(sha: str) -> str:
    """Which part uses this file now. `other` for one that no part does."""
    for name, note in json.loads(_MANIFEST.read_bytes()).items():
        if sha in (name, note["live"]):
            return name
    return "other"


def opened(name: str, sha: str | None) -> None:
    """Said by the one that opened a model, after its first good look. None: the image's."""
    # "numbers-stopped": the number reader reached its time and read no further.
    if name in (*PARTS, "numbers-stopped") and sha:
        _ran[name] = sha


def dropped(name: str) -> None:
    """This part looks no further, and another model looks in its place: it is not named."""
    sha = _ran.pop(name, None)
    # `finder` also names a wide one that looked alone.
    if sha and _ran.get("finder") == sha:
        del _ran["finder"]


def ran() -> dict[str, str]:
    """For a review's versions: the handed-over files that ran."""
    return dict(_ran)


def forget() -> None:
    _ran.clear()
