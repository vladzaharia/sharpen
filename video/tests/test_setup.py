"""The set-up script of the courier, against a made-up root and stand-ins. No root, no network."""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).parents[1] / "places" / "own" / "setup.sh"

# Every stand-in writes down its call, then answers what the file of answers says.
STAND_IN = """#!/bin/sh
name=${0##*/}
printf '%s %s\\n' "$name" "$*" >>"$CALLS"
case "$name $*" in
"fdesetup status") echo "FileVault is Off." ;;
"pmset -g custom") printf 'AC Power:\\n sleep 0\\n autorestart 1\\n' ;;
"stat -f %Su "*) echo root ;;
"defaults read "*) echo 0 ;;
"diskutil apfs listSnapshots "*) echo "No snapshots" ;;
"tmutil isexcluded "*) echo "[Included] x" ;;
"tmutil latestbackup") echo "latestbackup requires Full Disk Access" >&2; exit 80 ;;
"df "*) printf 'head\\ndisk 1 1 30000000 1%% /\\n' ;;
"dscl "*) exit 56 ;;
"launchctl print "*) exit 113 ;;
"netstat "*) echo "tcp4 0 0 127.0.0.1.8787 *.* LISTEN" ;;
esac
"""

NAMES = [
    "fdesetup",
    "pmset",
    "stat",
    "defaults",
    "diskutil",
    "tmutil",
    "df",
    "sysctl",
    "sw_vers",
    "dscl",
    "launchctl",
    "netstat",
    "xcode-select",
]


@unittest.skipUnless(sys.platform == "darwin" and os.getuid() != 0, "A Mac's script, not as root")
class LookTests(unittest.TestCase):
    def setUp(self) -> None:
        self.top = Path(tempfile.mkdtemp()).resolve()
        self.addCleanup(shutil.rmtree, self.top, True)
        self.root = self.top / "root"
        self.stubs = self.top / "stubs"
        self.calls = self.top / "calls"
        self.root.mkdir()
        self.stubs.mkdir()
        for name in NAMES:
            (self.stubs / name).write_text(STAND_IN)
            (self.stubs / name).chmod(0o755)

    def run_script(self, *words: str) -> subprocess.CompletedProcess[str]:
        env = {
            "PATH": f"{self.stubs}:/usr/bin:/bin",
            "HOME": str(self.top),
            "HONE_ROOT": str(self.root),
            "CALLS": str(self.calls),
        }
        return subprocess.run(
            ["/bin/sh", str(SCRIPT), *words], env=env, capture_output=True, text=True, check=False
        )

    def test_look_says_one_line_each_and_calls_nothing_that_writes(self) -> None:
        (self.root / "opt/hone").mkdir(parents=True)
        before = sorted(self.top.rglob("*"))
        done = self.run_script("look")
        self.assertEqual(done.returncode, 0, done.stderr)
        said = dict(line.split(": ", 1) for line in done.stdout.splitlines())
        self.assertEqual(said["FileVault"], "no")
        self.assertEqual(said["Time Machine is on"], "no")
        self.assertEqual(said["full disk access over this connection"], "no")
        self.assertEqual(said["free disk"], "31 GB")
        self.assertEqual(said["memory"], "cannot tell")
        self.assertEqual(said["/opt/hone is free"], "no")
        self.assertEqual(said["/usr/local/bin/hone is free"], "yes")
        self.assertEqual(said["port 8787 is free here"], "no")
        self.assertEqual(sorted(self.top.rglob("*")), sorted([*before, self.calls]))
        reading = (
            "fdesetup status",
            "pmset -g ",
            "stat -f ",
            "defaults read ",
            "diskutil apfs listSnapshots ",
            "tmutil destinationinfo",
            "tmutil listlocalsnapshotdates ",
            "tmutil isexcluded ",
            "tmutil latestbackup",
            "df ",
            "sysctl -n ",
            "sw_vers ",
            "dscl . -read ",
            "launchctl print ",
            "netstat ",
            "xcode-select -p",
        )
        for call in self.calls.read_text().splitlines():
            self.assertTrue(call.startswith(reading), call)


if __name__ == "__main__":
    unittest.main()
