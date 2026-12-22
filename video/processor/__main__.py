"""Run with python3 -m processor inside one isolated container."""

import os
from contextlib import suppress
from pathlib import Path
from tempfile import TemporaryDirectory

from vision.confine import private

from .server import Server


def main() -> None:
    private()
    token = os.environ.pop("HONE_RUN_TOKEN", "")
    if not token:
        raise SystemExit("missing_run_token")
    with (
        TemporaryDirectory() as tmp,
        Server(("0.0.0.0", 8080), token, Path(tmp)) as server,
        suppress(KeyboardInterrupt),
    ):
        server.serve_forever()


if __name__ == "__main__":
    main()
