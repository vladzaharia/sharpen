"""Run with python3 -m processor inside one isolated container."""

import os
import subprocess
from contextlib import suppress
from pathlib import Path
from tempfile import TemporaryDirectory

from vision.confine import confined, private
from vision.media import media_env

from .server import Server


def main() -> None:
    private()
    token = os.environ.pop("HONE_RUN_TOKEN", "")
    if not token:
        raise SystemExit("missing_run_token")
    # Before any film or recording arrives: a machine that cannot run the tools takes no job.
    try:
        subprocess.run(
            confined(["ffprobe", "-version"]),
            env=media_env(),
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            check=True,
            timeout=30,
        )
    except (OSError, subprocess.SubprocessError):
        raise SystemExit("media_tools_unavailable") from None
    with (
        TemporaryDirectory() as tmp,
        Server(("0.0.0.0", 8080), token, Path(tmp)) as server,
        suppress(KeyboardInterrupt),
    ):
        server.serve_forever()


if __name__ == "__main__":
    main()
