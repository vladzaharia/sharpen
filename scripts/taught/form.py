"""form.py <network.onnx> <folder>: the number reader in Core ML's own form, for taught.yml.
form.py --graphics <network hash> <form hash>: the same two, from the weights bucket, compared on
graphics, where the form runs. By hand before the request is merged, from the repository's root.

The file comes from the learning store, so it is looked at before anything opens it. The form is
compiled, packed, opened again by the program's own loader (video/vision/chip.py) and asked the same
made-up cuts as the ONNX file. Prints one line of JSON. The log is public: what the libraries say is
thrown away, and a failure is told as the step and the kind of error.
"""

import hashlib
import io
import json
import os
import subprocess
import sys
import tempfile
import types
import zipfile
from pathlib import Path

VIDEO = Path(__file__).resolve().parents[2] / "video"
sys.path.insert(0, str(VIDEO))
# `vision` without its own start, which opens the whole film program.
sys.modules["vision"] = types.ModuleType("vision")
sys.modules["vision"].__path__ = [str(VIDEO / "vision")]

import numpy as np
from processor.weights import check_onnx

SHAPE = (8, 3, 112, 128)
WIDTH = 101
OPSET = 17
MOST = 30_000_000  # Bytes of the network, and of its form.
BATCHES = 8
FAR = 0.03  # The most that any chance may differ.
SURE = 0.5  # Where the ONNX file is at least this sure, the form must answer the same.
NOTHING = WIDTH - 1  # The answer "nothing to read"; the others are numbers.
DIGITS = 4  # At least this many sure answers are numbers, or the cuts have told nothing.


class Unfit(Exception):
    """Its words are fixed ones of this file."""


def read(path: Path) -> bytes:
    data = path.read_bytes()
    if not 0 < len(data) <= MOST:
        raise Unfit("size")
    check_onnx(data)
    return data


def shaped(model) -> None:
    """Exactly the opset, input and answer of the reader that is online."""
    if [s.version for s in model.opset_import if s.domain in ("", "ai.onnx")] != [OPSET]:
        raise Unfit("opset")
    held = {t.name for t in model.graph.initializer}
    for found, name, shape in (
        ([v for v in model.graph.input if v.name not in held], "input", SHAPE),
        (list(model.graph.output), "chance", (SHAPE[0], WIDTH)),
    ):
        if len(found) != 1 or found[0].name != name:
            raise Unfit("names")
        kind = found[0].type.tensor_type
        if kind.elem_type != 1 or tuple(d.dim_value for d in kind.shape.dim) != shape:
            raise Unfit("shape")


def plain(m):
    """Constants as inputs, no open bounds, no slice backwards, no <=: what the converter knows."""
    import onnx

    make, keep, out = onnx.helper.make_node, [], []
    for node in m.graph.node:
        if node.op_type == "Constant" and node.attribute[0].name == "value":
            tensor = onnx.TensorProto()
            tensor.CopyFrom(node.attribute[0].t)
            tensor.name = node.output[0]
            m.graph.initializer.append(tensor)
        else:
            keep.append(node)
    held = {t.name: onnx.numpy_helper.to_array(t) for t in m.graph.initializer}
    lowest = np.array(-3e38, np.float32)
    m.graph.initializer.append(onnx.numpy_helper.from_array(lowest, "lowest"))
    for node in keep:
        if node.op_type == "Clip" and len(node.input) > 1 and node.input[1] == "":
            node.input[1] = "lowest"
        backwards = (
            node.op_type == "Slice"
            and len(node.input) > 4
            and node.input[4] in held
            and held[node.input[4]].tolist() == [-1]
        )
        if backwards:
            name = node.output[0] + "_flip"
            order = np.arange(3)[::-1].copy().astype(np.int64)
            m.graph.initializer.append(onnx.numpy_helper.from_array(order, name))
            axis = int(held[node.input[3]][0])
            node = make("Gather", [node.input[0], name], list(node.output), axis=axis)
        if node.op_type == "LessOrEqual":
            out.append(make("Greater", list(node.input), [node.output[0] + "_gt"]))
            node = make("Not", [node.output[0] + "_gt"], list(node.output))
        out.append(node)
    have = {t.name for t in m.graph.initializer} | {i.name for i in m.graph.input} | {""}
    left, ordered = out, []
    while left:
        now = [n for n in left if all(i in have for i in n.input)]
        if not now:
            raise Unfit("graph")
        ordered += now
        have |= {o for n in now for o in n.output}
        ids = {id(n) for n in now}
        left = [n for n in left if id(n) not in ids]
    for i, node in enumerate(ordered):
        node.name = f"n{i}"
    del m.graph.node[:]
    m.graph.node.extend(ordered)
    return m


def convert(path: Path) -> bytes:
    """The compiled folder as one zip, the same bytes for the same folder."""
    import coremltools as ct
    import onnx2torch
    import onnxslim
    import torch

    torch.greater = torch.gt
    slim = onnxslim.slim(str(path), input_shapes=["input:8,3,112,128"])
    net = onnx2torch.convert(plain(slim)).eval()
    with tempfile.TemporaryDirectory() as tmp:
        made = ct.convert(
            torch.jit.trace(net, torch.zeros(SHAPE), check_trace=False),
            inputs=[ct.TensorType(name="input", shape=SHAPE, dtype=np.float32)],
            convert_to="mlprogram",
            compute_precision=ct.precision.FLOAT16,
            minimum_deployment_target=ct.target.macOS15,
            compute_units=ct.ComputeUnit.ALL,
            skip_model_load=True,
        )
        made.save(f"{tmp}/reader.mlpackage")
        subprocess.run(
            ["xcrun", "coremlcompiler", "compile", f"{tmp}/reader.mlpackage", tmp],
            check=True,
            capture_output=True,
            timeout=300,
        )
        folder, packed = Path(tmp) / "reader.mlmodelc", io.BytesIO()
        with zipfile.ZipFile(packed, "w", zipfile.ZIP_STORED) as archive:
            for file in sorted(p for p in folder.rglob("*") if p.is_file()):
                info = zipfile.ZipInfo(str(file.relative_to(folder)), (1980, 1, 1, 0, 0, 0))
                info.external_attr = 0o600 << 16
                archive.writestr(info, file.read_bytes())
    return packed.getvalue()


def cuts() -> np.ndarray:
    """Made-up input, always the same: noise, shades, and blocky digits that a reader can be sure of."""
    random = np.random.default_rng(1)
    count, _, high, wide = (BATCHES * SHAPE[0], *SHAPE[1:])
    # Which of seven strokes each digit has.
    strokes = (
        "abcdef",
        "bc",
        "abged",
        "abgcd",
        "fgbc",
        "afgcd",
        "afgedc",
        "abc",
        "abcdefg",
        "abfgcd",
    )
    at = {  # top, bottom, left, right of a stroke in a box of 60 x 36
        "a": (0, 8, 0, 36), "b": (0, 34, 28, 36), "c": (26, 60, 28, 36), "d": (52, 60, 0, 36),
        "e": (26, 60, 0, 8), "f": (0, 34, 0, 8), "g": (26, 34, 0, 36),
    }  # fmt: skip
    out = np.zeros((count, high, wide, 3), np.float32)
    for i in range(count):
        ground, ink = random.integers(0, 256, 3), random.integers(0, 256, 3)
        out[i] = ground
        if i % 4 == 0:
            out[i] = random.integers(0, 256, (high, wide, 3))
        elif i % 4 == 1:
            out[i] *= np.linspace(0.3, 1, wide, dtype=np.float32)[None, :, None]
        else:
            number = str(random.integers(1, 100))
            left = (wide - 36 * len(number) - 8 * (len(number) - 1)) // 2
            for n, digit in enumerate(number):
                for stroke in strokes[int(digit)]:
                    top, bottom, a, b = at[stroke]
                    x = left + 44 * n
                    out[i, 26 + top : 26 + bottom, x + a : x + b] = ink
        out[i] += random.normal(0, 6, (high, wide, 3))
    return np.clip(out, 0, 255).transpose(0, 3, 1, 2).astype(np.float32).copy()


def compare(data: bytes, form: bytes, sha: str, units: int = 0) -> dict:
    """Both forms' answers on the same cuts. The form is opened by the program's own loader."""
    import onnxruntime as ort
    from vision import chip

    ort.disable_telemetry_events()
    session = ort.InferenceSession(data, providers=["CPUExecutionProvider"])
    # taught.yml asks processors (0): its runner is a virtual machine. --graphics asks the chip.
    model = chip._Model(chip._Form(sha, len(form), units, "input", SHAPE, WIDTH, True), form)
    far, same, sure, digits, x = 0.0, 0, 0, 0, cuts()
    for i in range(0, len(x), SHAPE[0]):
        batch = np.ascontiguousarray(x[i : i + SHAPE[0]])
        want = session.run(None, {"input": batch})[0]
        got = model.read(batch)
        if not ((got >= 0) & (got <= 1.001)).all():
            raise Unfit("chances")
        far = max(far, float(np.abs(got - want).max()))
        high = want.max(axis=1) >= SURE
        sure += int(high.sum())
        same += int((got.argmax(axis=1) == want.argmax(axis=1))[high].sum())
        digits += int((want.argmax(axis=1) != NOTHING)[high].sum())
    return {"cuts": len(x), "far": round(far, 5), "sure": sure, "same": same, "digits": digits}


def judged(found: dict) -> None:
    if found["digits"] < DIGITS:
        raise Unfit(f"too few sure numbers: {found['digits']}")
    if not found["far"] <= FAR or found["same"] != found["sure"]:
        raise Unfit(f"answers differ: {found['far']}, {found['same']} of {found['sure']}")


def make(source: Path, folder: Path) -> dict:
    step = "read"
    try:
        data = read(source)
        import onnx

        shaped(onnx.load_model_from_string(data))
        step = "convert"
        form = convert(source)
        if not 0 < len(form) <= MOST:
            raise Unfit("size")
        sha = hashlib.sha256(form).hexdigest()
        step = "compare"
        found = compare(data, form, sha)
        judged(found)
    except Exception as error:  # noqa: BLE001 - told as one fixed line
        why = str(error) if isinstance(error, Unfit) else type(error).__name__
        raise Unfit(f"{step}: {why}") from None
    (folder / f"{sha}.coreml").write_bytes(form)
    return {"sha256": sha, "bytes": len(form), **found, "bar": FAR}


def fetched(sha: str) -> bytes:
    """A file of the weights bucket, with the signed-in cf."""
    command = ["npx", "--no-install", "cf", "r2", "objects", "get", sha]
    command += ["--bucket-name", "sharpen-hone-weights"]
    data = subprocess.run(command, check=True, capture_output=True, timeout=900).stdout
    if hashlib.sha256(data).hexdigest() != sha:
        raise SystemExit("The bucket does not hold this file.")
    return data


def graphics(network: str, form: str) -> None:
    data = fetched(network)
    check_onnx(data)
    found = compare(data, fetched(form), form, units=1)
    print(json.dumps(found))
    judged(found)
    print("The same on graphics.")


def main() -> None:
    if sys.argv[1] == "--graphics":
        return graphics(*sys.argv[2:])
    source, folder = Path(sys.argv[1]), Path(sys.argv[2])
    out = os.dup(1)
    with open(os.devnull, "w") as nowhere:
        os.dup2(nowhere.fileno(), 1)
        os.dup2(nowhere.fileno(), 2)
        try:
            line, code = json.dumps(make(source, folder)), 0
        except Unfit as error:
            line, code = f"No form. {error}", 1
    os.write(out, f"{line}\n".encode())
    sys.exit(code)


if __name__ == "__main__":
    main()
