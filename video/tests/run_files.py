"""Every test file in its own process, as many at once as the runner has processors.

Named files run alone, started in the order given. With no names, every file runs.
A passing file says one line. A failing one says everything.
"""

from __future__ import annotations

import os
import re
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

AT_ONCE = 4
TESTS = Path(__file__).parent
# With a file on every processor, numpy's own threads only wait for each other.
ALONE = {**os.environ, "OPENBLAS_NUM_THREADS": "1"}


def run(name: str) -> tuple[str, int, float, str]:
    began = time.monotonic()
    done = subprocess.run(
        [sys.executable, "-B", "-m", "unittest", "discover", "-s", str(TESTS), "-p", name],
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        errors="replace",
        check=False,
        env=ALONE,
    )
    return name, done.returncode, time.monotonic() - began, done.stdout


def main() -> int:
    names = sys.argv[1:] or sorted(path.name for path in TESTS.glob("test_*.py"))
    tests = 0
    failed = []
    with ThreadPoolExecutor(AT_ONCE) as pool:
        for job in as_completed([pool.submit(run, name) for name in names]):
            name, code, seconds, said = job.result()
            ran = re.findall(r"^Ran (\d+) tests? in ", said, re.MULTILINE)
            count = int(ran[-1]) if ran else 0
            tests += count
            skipped = re.findall(r"skipped=(\d+)", said)
            note = f", {skipped[-1]} skipped" if skipped else ""
            if code or not count:
                failed.append(name)
                print(said, end="")
            print(f"{seconds:6.1f}s {name}: {count} tests{note}", flush=True)
    print(f"Ran {tests} tests in {len(names)} files")
    if failed:
        print("FAILED:", " ".join(sorted(failed)))
    return 1 if failed or not tests else 0


if __name__ == "__main__":
    sys.exit(main())
