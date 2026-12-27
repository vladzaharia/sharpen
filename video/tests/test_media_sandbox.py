import multiprocessing
import os
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
from multiprocessing import resource_tracker
from pathlib import Path
from unittest.mock import patch

from processor.__main__ import main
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

    @unittest.skipUnless(os.environ.get("HONE_BROWSER_PATH"), "The image closes its Python")
    def test_helpers_are_closed_from_their_first_moment(self) -> None:
        def environment(pid: int) -> subprocess.CompletedProcess[str]:
            return subprocess.run(
                ["cat", f"/proc/{pid}/environ"],
                check=False,
                capture_output=True,
                text=True,
                timeout=30,
            )

        # Any other program of this user is open, so a refusal below is not the machine's own.
        with subprocess.Popen(["sleep", "30"]) as other:
            self.addCleanup(other.kill)
            self.assertEqual(environment(other.pid).returncode, 0)
            other.kill()
        helper = multiprocessing.get_context("spawn").Process(target=time.sleep, args=(30,))
        helper.start()
        self.addCleanup(helper.join)
        self.addCleanup(helper.kill)
        tracker = resource_tracker._resource_tracker._pid  # type: ignore[attr-defined]
        for name, pid in {"helper": helper.pid, "tracker": tracker}.items():
            with self.subTest(name):
                assert pid is not None
                read = environment(pid)
                self.assertEqual(read.stdout, "")
                self.assertIn("Permission denied", read.stderr)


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

    def test_a_film_with_other_camera_tracks_is_read(self) -> None:
        if not shutil.which("ffmpeg"):
            self.skipTest("No local FFmpeg")
        with tempfile.TemporaryDirectory() as folder:
            text = Path(folder) / "words.srt"
            text.write_text("1\n00:00:00,000 --> 00:00:01,000\nPeriod one\n")
            picture = ["-f", "lavfi", "-i", "testsrc=size=320x240:rate=10:duration=1"]
            sound = ["-f", "lavfi", "-i", "sine=duration=1"]
            for name, track, codec in (
                ("a.mp4", sound, ["-c:a", "ac3"]),
                ("b.mov", sound, ["-c:a", "pcm_s24le"]),
                ("c.mp4", ["-i", str(text)], ["-c:s", "mov_text"]),
            ):
                path = Path(folder) / name
                subprocess.run(
                    ["ffmpeg", "-nostdin", "-v", "error", *picture, *track]
                    + ["-c:v", "libx264", *codec, str(path)],
                    check=True,
                    timeout=60,
                )
                with self.subTest(codec=codec[1]):
                    raw = {"path": str(path), "angle": "rink", "offset": 0}
                    self.assertEqual(probe(0, raw).duration_ms, 1000)


class StartTests(unittest.TestCase):
    def test_the_service_serves_only_when_its_media_tools_run_confined(self) -> None:
        with (
            patch.dict(os.environ, {"HONE_RUN_TOKEN": "test-token"}),
            patch("processor.__main__.private"),
            patch("processor.__main__.Server") as server,
            patch("subprocess.run", side_effect=subprocess.CalledProcessError(1, "ffprobe")),
            self.assertRaisesRegex(SystemExit, "^media_tools_unavailable$"),
        ):
            main()
        server.assert_not_called()


if __name__ == "__main__":
    unittest.main()
