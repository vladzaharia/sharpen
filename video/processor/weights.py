"""Private model files handed to this process. Nothing is opened before it is checked."""

from __future__ import annotations

import json
import os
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
    "board-iceplex-3",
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
_LOOKS = (None, 12)  # So many looks as are asked, twelve places each.
_CUTS = {"input": (8, 3, 112, 128)}, {"chance": (8, 101)}
# The parts whose network the store may change: what each takes and gives, all of them
# float32. A file of another shape never opens. None: any count.
SHAPES: dict[str, tuple[dict[str, tuple[int | None, ...]], ...]] = {
    "numbers": _CUTS,
    "puck-judge": (
        {"x": _LOOKS, "y": _LOOKS, "s": _LOOKS, "z": (*_LOOKS, 13)},
        {"chance": _LOOKS},
    ),
}
# What the networks of those parts are made of, and a little room. No other operator opens:
# some take memory or time without limit from a file of a few bytes.
OPERATORS = {
    "numbers": frozenset(
        "Add AveragePool Clip Concat Constant Conv Div Erf Expand Flatten Gather Gemm "
        "Identity LayerNormalization MatMul MaxPool Mul Pow ReduceMean Relu Reshape Resize "
        "Sigmoid Slice Softmax Split Sqrt Squeeze Sub Transpose Unsqueeze".split()
    ),
    "puck-judge": frozenset(
        "Abs Add And ArgMax Cast Clip Concat Constant ConstantOfShape Div Equal Exp Expand "
        "Gather GatherElements Greater Identity Less Log MatMul Max Min Mul Neg NonZero Not "
        "Pad Pow Range ReduceLogSumExp ReduceMax ReduceMean ReduceSum Relu Reshape Shape "
        "Sigmoid Slice Softmax Softplus Sqrt Squeeze Sub Tanh Transpose Unsqueeze Where".split()
    ),
}
# No network of any part may run graphs of its own or hold lists and maybes of values.
_FLOW = re.compile(rb"Loop|Scan|If|.*Sequence.*|Optional.*")
TENSOR_VALUES = 8_000_000  # The most one tensor in a file may hold.
_FLOAT = 1
NETWORK_BYTES = 25_000_000  # The most for a network of one of those parts,
FORM_BYTES = 100_000_000  # and for a form.
_ran: dict[str, str] = {}
_failed: set[str] = set()


class Model(NamedTuple):
    data: bytes
    sha: str


class Refused(ValueError):
    pass


class Unchecked(Exception):
    """A form's check could not run, which says nothing about the form."""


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
    "graph": {1: "node", 5: "tensor"},
    "node": {5: "attribute"},
    "attribute": {5: "tensor", 10: "tensor"},
    "tensor": {},
    "opset": {},
}
# A graph inside a node, and a tensor of which only some values are written: none is taken.
_NEVER = {("graph", 15), ("attribute", 6), ("attribute", 11), ("attribute", 22), ("attribute", 23)}


def _sizes(value: int | memoryview) -> Iterator[int]:
    """One dimension of a tensor, or many written as one field."""
    if isinstance(value, int):
        yield value
        return
    at = 0
    while at < len(value):
        size, at = _number(value, at)
        yield size


def _walk(kind: str, data: memoryview, operators: frozenset[str] | None) -> None:
    values = 1
    for field, value in _fields(data):
        if (kind, field) in _NEVER:
            raise Refused("operator")
        if (kind, field) == ("node", 4):
            op = bytes(value) if isinstance(value, memoryview) else b""
            if _FLOW.fullmatch(op) or (
                operators is not None and op.decode("utf-8", "replace") not in operators
            ):
                raise Refused("operator")
        if (kind, field) == ("tensor", 1):
            for size in _sizes(value):
                values *= size
                if values > TENSOR_VALUES or size > TENSOR_VALUES:
                    raise Refused("size")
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
            _walk(inner, value, operators)


def check_onnx(data: bytes, operators: frozenset[str] | None = None) -> None:
    """One whole ONNX model: standard operators only, every number inside the file. With
    `operators`, no other than these."""
    # onnxruntime guesses the form of bytes by this mark, and would run another model.
    if data[4:8] == b"ORTM":
        raise Refused("not_onnx")
    view = memoryview(data)
    if not {7, 8} <= {field for field, _ in _fields(view)}:
        raise Refused("not_onnx")
    _walk("model", view, operators)


def _read(data: memoryview, number: int) -> list[memoryview]:
    """Every message or text under this field number."""
    found = [value for field, value in _fields(data) if field == number]
    if not all(isinstance(value, memoryview) for value in found):
        raise Refused("not_onnx")
    return found  # type: ignore[return-value]


def _one(data: memoryview, number: int) -> memoryview:
    found = _read(data, number)
    if len(found) != 1:
        raise Refused("shape")
    return found[0]


def _value(info: memoryview) -> tuple[str, tuple[int | None, ...]]:
    """One float32 input or output of a graph: its name and size."""
    tensor = _one(_one(info, 2), 1)
    if [value for field, value in _fields(tensor) if field == 1] != [_FLOAT]:
        raise Refused("shape")
    sizes: list[int | None] = []
    for dim in _read(_one(tensor, 2), 1):
        said = dict(_fields(dim))
        size = said.get(1)
        sizes.append(size if isinstance(size, int) else None)
    return bytes(_one(info, 1)).decode("utf-8", "replace"), tuple(sizes)


def check_shape(data: bytes, name: str) -> None:
    """Exactly the inputs and the answer that the program feeds this part."""
    graph = _one(memoryview(data), 7)
    held = {bytes(_one(tensor, 8)) for tensor in _read(graph, 5)}
    # Old files list their own numbers among the inputs.
    given = [info for info in _read(graph, 11) if bytes(_one(info, 1)) not in held]
    said = [dict(map(_value, infos)) for infos in (given, _read(graph, 12))]
    if len(given) != len(said[0]) or tuple(said) != SHAPES[name]:
        raise Refused("shape")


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
    if not 0 < size <= (NETWORK_BYTES if name in SHAPES else MAX_BYTES) or len(data) != size:
        raise Refused("size")
    if sha256(data).hexdigest() != digest:
        raise Refused("hash")
    if is_board(name):
        check_board(data)
    else:
        check_onnx(data, OPERATORS.get(name))
        if name in SHAPES:
            check_shape(data, name)


def _versions(name: str) -> dict[str, Any]:
    """The versions of a part that `weights.json` lists."""
    try:
        return json.loads(_MANIFEST.read_bytes())[name]["versions"]
    except (OSError, KeyError):
        return {}


def _note(file: Path) -> dict[str, Any]:
    try:
        return json.loads(file.read_bytes())
    except (OSError, ValueError):
        return {}


def form_of(folder: Path, name: str, sha: str) -> tuple[str, int] | None:
    """Hash and size of the form of this network: what `weights.json` lists for it (there
    it is called `chip`), else what was handed over for it. Never another network's."""
    listed = _versions(name).get(sha, {}).get("chip")
    note = listed or _note(folder / f"{name}.{sha}.form.json")
    return (note["sha256"], note["bytes"]) if note else None


def _bound(name: str, digest: str, size: int, of: str) -> str | None:
    """The network a handed-over form belongs to, or None where the form is not taken.

    One that `weights.json` lists is of the network listed with it. Any other is taken only
    for a part the store may change, for the network that is named with it.
    """
    from vision import chip

    if not chip.HERE or name not in chip._FORMS:
        return None
    said = {"sha256": digest, "bytes": size}
    listed = [sha for sha, version in _versions(name).items() if version.get("chip") == said]
    if listed:
        return of if of in listed else None if of else listed[0]
    return of if name in SHAPES and SHA.fullmatch(of) else None


def _tried(root: Path, name: str, of: str, data: bytes) -> None:
    """A form that no release lists says what its network says, or it is not kept."""
    from vision import formcheck

    network = ready(root, name)
    if network is None or network.sha != of:
        raise Refused("network")
    try:
        formcheck.check(network.data, data)
    except formcheck.Unfit as error:  # It answered, and not as its network does.
        raise Refused("form") from error
    except Exception as error:  # A hang or no chip. The form is not used this time.
        raise Unchecked from error


def take(
    root: Path,
    body: BufferedIOBase,
    size: int,
    digest: str,
    name: str,
    file: str,
    of: str = "",
) -> tuple[int, str | None]:
    """Keep one handed-over file, only when all of it is what it should be. The answer's
    status, and one word for why not."""
    folder = root / "weights"
    bound = None
    if name in PARTS and SHA.fullmatch(digest) and file == f"{digest}.coreml":
        bound = _bound(name, digest, size, of)
    form = bound is not None
    kind = FILE.fullmatch(file)
    known = kind and (kind[1] == "npz") == is_board(name)
    if name not in PARTS or not SHA.fullmatch(digest) or not (form or known):
        return 400, "name"
    if size > (FORM_BYTES if form else MAX_BYTES):
        return 413, "size"
    part = folder / f"{name}.part"
    try:
        folder.mkdir(mode=0o700, exist_ok=True)
        data = body.read(size)
        if len(data) != size:  # The line's fault, not the file's.
            return 503, "cut"
        if not form:
            check(data, size, digest, name)
        elif sha256(data).hexdigest() != digest:
            raise Refused("hash")
        elif _versions(name).get(bound, {}).get("chip") != {"sha256": digest, "bytes": size}:
            _tried(root, name, bound, data)
        part.write_bytes(data)
        part.replace(folder / file)
        note: dict[str, Any] = {"bytes": size, "sha256": digest}
        if form:  # `vision/chip.py` finds it by the network's hash.
            (folder / f"{name}.{bound}.form.json").write_text(json.dumps(note))
        else:
            (folder / f"{name}.json").write_text(json.dumps({"file": file, **note}))
    except Refused as error:
        part.unlink(missing_ok=True)
        return 400, str(error)
    except Unchecked:  # The app sends a file once per job, so each job tries once at most.
        part.unlink(missing_ok=True)
        return 503, "unchecked"
    except OSError:
        part.unlink(missing_ok=True)
        return 500, "disk"
    return 204, None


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
    # A network the order brought, that no release lists.
    if folder := os.environ.get("HONE_MODELS"):
        for name in PARTS:
            if _note(Path(folder) / f"{name}.json").get("sha256") == sha:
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


def failed(name: str) -> None:
    """A handed-over network of this part did not open, or could not answer."""
    _failed.add(name)


def nets(puck: bool) -> dict[str, str]:
    """For a record's head, each part the store may change: the hash of the network that
    ran, "failed", or "nothing" where one is here and nothing asked it. `puck`: the record
    has its puck part, which alone says that the judge ran."""
    folder = os.environ.get("HONE_MODELS")
    found = {}
    for name in SHAPES:
        if (sha := _ran.get(name)) and (puck or name != "puck-judge"):
            found[name] = sha
        elif name in _failed:
            found[name] = "failed"
        elif folder and (Path(folder) / f"{name}.json").exists():
            found[name] = "nothing"
    return found


def forget() -> None:
    _failed.clear()
    _ran.clear()
