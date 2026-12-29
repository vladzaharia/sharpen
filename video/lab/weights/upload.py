"""Check one model file and put it into the private weights bucket under its hash.

    python3 video/lab/weights/upload.py FILE --check
    python3 video/lab/weights/upload.py FILE --put

`--check` prints the form, the SHA-256 and the size, or why the file is refused,
and sends nothing. `--put` checks the same and then sends the file with the
signed-in `cf`; run it by hand from the repository's root, never in CI. `cf`
overwrites, so it puts only when the list shows no object of that name, and
compares the hash of what is read back. FILE is an ONNX model, a network's form
for Apple's chip, `<sha256>.coreml`, as `video/weights.json` lists it, or a rink's
scoreboard, `.npz`, for `video/vision/board.py`.
"""

from __future__ import annotations

import json
import subprocess
import sys
from hashlib import sha256
from pathlib import Path

sys.path[:0] = [str(Path(__file__).parents[2] / "processor"), str(Path(__file__).parents[2])]

from weights import MAX_BYTES, Refused, check_board, check_onnx

MANIFEST = Path(__file__).parents[2] / "weights.json"


BUCKET = "sharpen-hone-weights"


def check_form(path: Path, data: bytes) -> None:
    """Named by its own hash, and listed in weights.json beside a network."""
    digest = sha256(data).hexdigest()
    if path.name != f"{digest}.coreml":
        raise Refused("hash")
    manifest = json.loads(MANIFEST.read_bytes())
    listed = [v.get("chip") for part in manifest.values() for v in part["versions"].values()]
    if {"sha256": digest, "bytes": len(data)} not in listed:
        raise Refused("not_listed")


def cf(*words: str) -> bytes:
    command = ["npx", "--no-install", "cf", "r2", "objects", *words, "--bucket-name", BUCKET]
    # A limit for one transfer of the largest file on a slow line.
    return subprocess.run(command, check=True, capture_output=True, timeout=900).stdout


def put(path: Path, digest: str) -> bool:
    """Whether the bucket now holds these bytes under their hash."""
    if digest.encode() not in cf("list", "--prefix", digest):
        cf("put", digest, "--file", str(path))
    return sha256(cf("get", digest)).hexdigest() == digest


def main(arguments: list[str]) -> int:
    if not arguments or arguments[1:] not in (["--check"], ["--put"]):
        print("usage: upload.py FILE --check|--put")
        return 2
    path = Path(arguments[0])
    form = {".coreml": "coreml", ".npz": "npz"}.get(path.suffix, "onnx")
    try:
        with path.open("rb") as file:
            data = file.read(MAX_BYTES + 1)
        if len(data) > MAX_BYTES:
            raise Refused("size")
        if form == "coreml":
            check_form(path, data)
        elif form == "npz":
            check_board(data)
        else:
            check_onnx(data)
    except (OSError, Refused) as error:
        print(f"refused: {error.args[0] if isinstance(error, Refused) else 'unreadable'}")
        return 1
    digest = sha256(data).hexdigest()
    print(f"{form}\nsha256 {digest}\nbytes {len(data)}")
    if arguments[1] == "--put":
        try:
            whole = put(path, digest)
        except (OSError, subprocess.SubprocessError):
            whole = False
        print("in the bucket" if whole else "failed: the bucket does not hold these bytes")
        return 0 if whole else 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
