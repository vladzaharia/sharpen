import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from vision.confine import confined
from vision.media import VisionError, media_env, probe

VIDEO = Path(__file__).parents[1]


@unittest.skipUnless(sys.platform == "linux", "The image runs on Linux")
class ConfinedToolTests(unittest.TestCase):
    def run_python(self, code: str) -> subprocess.CompletedProcess[str]:
        return subprocess.run(
            confined([sys.executable, "-I", "-c", code]),
            env=media_env(),
            capture_output=True,
            text=True,
            timeout=30,
        )

    def test_a_tool_has_no_sockets_and_starts_no_process(self) -> None:
        for code in (
            "import socket; socket.socket()",
            "import os; os.fork()",
            "import subprocess; subprocess.run(['true'])",
        ):
            with self.subTest(code=code):
                result = self.run_python(code)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn("PermissionError", result.stderr)

    def test_a_tool_keeps_threads_and_has_a_memory_ceiling(self) -> None:
        result = self.run_python(
            "import resource, threading; t = threading.Thread(target=print); t.start(); t.join();"
            "print(resource.getrlimit(resource.RLIMIT_AS)[0])"
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout.split(), [str(4 * 1024**3)])

    def test_the_service_is_closed_to_its_tools(self) -> None:
        code = (
            "import os, sys\nfrom vision.confine import private\nprivate()\n"
            "pid = os.getpid()\n"
            "sys.exit(os.system(f'cat /proc/{pid}/environ >/dev/null 2>&1') == 0)"
        )
        if os.getuid() == 0:
            self.skipTest("root reads any process")
        subprocess.run([sys.executable, "-c", code], cwd=VIDEO, check=True, timeout=30)


class CodecTests(unittest.TestCase):
    def test_only_camera_codecs_are_opened(self) -> None:
        if not shutil.which("ffmpeg"):
            self.skipTest("No local FFmpeg")
        with tempfile.TemporaryDirectory() as folder:
            for codec, name in (("cfhd", "a.mov"), ("magicyuv", "b.avi"), ("libx264", "c.mp4")):
                path = Path(folder) / name
                subprocess.run(
                    ["ffmpeg", "-nostdin", "-v", "error", "-f", "lavfi", "-i"]
                    + ["testsrc=size=320x240:rate=10:duration=1", "-c:v", codec, str(path)],
                    check=True,
                    timeout=60,
                )
                raw = {"path": str(path), "angle": "rink", "offset": 0}
                with self.subTest(codec=codec):
                    if codec == "libx264":
                        self.assertEqual(probe(0, raw).duration_ms, 1000)
                    else:
                        with self.assertRaises(VisionError):
                            probe(0, raw)


if __name__ == "__main__":
    unittest.main()
