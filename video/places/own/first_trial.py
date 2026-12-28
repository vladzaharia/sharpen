"""The set-up's trial: the walls around both programs, started by launchd as the courier is.

`python3 -m places.own.first_trial <package>`. Says `walls_held`, or what did not hold.
"""

from __future__ import annotations

import os
import shutil
import sys
import tempfile
from pathlib import Path

from places import settings, walls


def main(program: Path) -> int:
    os.umask(0o022)  # The film's user reads what is made here.
    jobs = settings.SHARED / "jobs"
    jobs.mkdir(exist_ok=True)
    jobs.chmod(0o711)
    key = settings.KEY_FILE if settings.KEY_FILE.exists() else None
    held = True
    for kind in walls.PROGRAMS_OF:  # Each in a folder of its own, and both are tried.
        job = Path(tempfile.mkdtemp(dir=jobs))
        try:
            held = walls.tried(program, job, key, kind=kind) and held
        finally:
            walls.sweep()
            shutil.rmtree(job, ignore_errors=True)
    if held:
        print("walls_held", flush=True)
    return 0 if held else 1


if __name__ == "__main__":
    sys.exit(main(Path(sys.argv[1])))
