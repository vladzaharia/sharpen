"""Check one model file before it is put into the private weights bucket.

    python3 video/lab/weights/upload.py FILE --check

Prints the form, the SHA-256 and the size, or why the file is refused. It sends
nothing. Putting the file there is done by hand, never in CI, with the signed-in
`cf`. The object's name is the printed hash (HASH below):

    npx cf r2 objects list --bucket-name sharpen-hone-weights --prefix HASH
    npx cf r2 objects put HASH --bucket-name sharpen-hone-weights --file FILE
    npx cf r2 objects get HASH --bucket-name sharpen-hone-weights | shasum -a 256

Look first: `cf` overwrites. Put only when the list is empty, then compare the
hash of what is read back with HASH.
"""

from __future__ import annotations

import sys
from hashlib import sha256
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parents[2] / "processor"))

from weights import MAX_BYTES, Refused, check_onnx


def main(arguments: list[str]) -> int:
    if not arguments or arguments[1:] != ["--check"]:
        print("usage: upload.py FILE --check")
        return 2
    try:
        with Path(arguments[0]).open("rb") as file:
            data = file.read(MAX_BYTES + 1)
        if len(data) > MAX_BYTES:
            raise Refused("size")
        check_onnx(data)
    except (OSError, Refused) as error:
        print(f"refused: {error.args[0] if isinstance(error, Refused) else 'unreadable'}")
        return 1
    print(f"onnx\nsha256 {sha256(data).hexdigest()}\nbytes {len(data)}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
