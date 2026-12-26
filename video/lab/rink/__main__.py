"""python -m rink --film <file> --out <folder outside any repository>."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

from vision.media import VisionError

from .film import picture_of
from .server import Server


def main() -> None:
    parser = argparse.ArgumentParser(prog="rink")
    parser.add_argument("--film", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--port", type=int, default=8742)
    given = parser.parse_args()
    out = given.out.expanduser().resolve()
    if any((folder / ".git").exists() for folder in (out, *out.parents)):
        sys.exit("Refused: the folder is inside a repository")
    print("Making the clear picture", flush=True)
    try:
        picture = picture_of(given.film.expanduser())
    except (VisionError, ValueError) as error:
        sys.exit(f"Refused: {error}")
    server = Server(picture, out, given.port)
    print(f"Open {server.link}\nCtrl-C stops it", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        server.server_close()


if __name__ == "__main__":
    main()
