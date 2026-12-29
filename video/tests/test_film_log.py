"""The film container's log is kept: it may hold fixed words and numbers, nothing else."""

from __future__ import annotations

import io
import json
import os
import re
import subprocess
import sys
import tempfile
import unittest
from collections import Counter
from contextlib import redirect_stderr
from pathlib import Path
from unittest.mock import patch

from places import said
from vision import chip, detection, times

VIDEO = Path(__file__).parents[1]
MARKER = "MARKER_rink7_sweater_42"

# Every line the log may hold. A new word goes to `places/said.py`, which lets it into the
# courier's own log word for word, or here, which keeps it out of there. Nowhere else.
LINES = (
    *map(re.escape, said.WORDS),
    r"clips_over_size_limit \d+",
    r"record_paths_over_limit \d+",
    r"again_skipped \d+ (decode_failed|invalid_map|invalid_video)",
    r"record_sheet (open|known) \d+ \d+ \d+ \d+",
    r"film_times \{.*\}",  # Its keys and values are checked below.
    r"bodies_done pieces=\d+ skipped=\d+ looks=\d+ files=\d+ off_chip=\d+ seconds=\d+",
    r"bodies_failed [a-z_]+ seconds=\d+",
)
# Every place in the program that can write to the log, as its source line stands.
WRITES = Counter(
    {
        ("processor/__main__.py", 'sys.stderr.write("film_fault\\n")'): 1,
        ("processor/__main__.py", "sys.stderr.flush()"): 1,
        ("processor/bodies.py", 'print(f"{said} seconds={seconds}", file=sys.stderr, flush=True)'): 1,
        ("processor/closeups.py", 'print("advice_failed", file=sys.stderr)'): 1,
        ("processor/count.py", 'print("count_failed stuck", file=sys.stderr, flush=True)'): 1,
        ("processor/count.py", 'print(f"{said} seconds={seconds}", file=sys.stderr, flush=True)'): 1,
        ("processor/closeups.py", 'print("advice_no_pictures", file=sys.stderr)'): 1,
        ("processor/replay_delivery.py", 'print("record_no_rink flat", file=sys.stderr)'): 1,
        ("processor/again.py", 'print(f"again_refused {why}", file=sys.stderr)'): 1,
        ("processor/again.py", 'print("again_no_bodies", file=sys.stderr)'): 1,
        ("processor/again.py", 'print(f"again_skipped {n} {error.code}", file=sys.stderr)'): 1,
        ("processor/game_record.py", 'print(f"record_no_rink {why}", file=sys.stderr)'): 1,
        ("processor/game_record.py", "print(word, file=sys.stderr)"): 1,
        ("processor/job.py", 'print("puck_finders_failed", file=sys.stderr)'): 1,
        ("processor/job.py", 'print("record_failed", file=sys.stderr)'): 1,
        ("processor/job.py", 'print("record_no_puck", file=sys.stderr)'): 1,
        ("processor/job.py", 'print("replay_no_lens span", file=sys.stderr)'): 1,
        ("processor/media.py", 'print(f"livebarn_refused_{error.step}", file=sys.stderr)'): 1,
        ("processor/replay.py", 'print("replay_decoded", file=sys.stderr)'): 1,
        ("processor/saving.py", 'print(f"livebarn_refused_{error.step}", file=sys.stderr)'): 1,
        ("livebarn/signin.py", 'print("sign_in_browser_without_sandbox", file=sys.stderr)'): 1,
        ("vision/__init__.py", 'print("clip_no_movie", file=sys.stderr)'): 1,
        ("vision/__init__.py", 'print(f"clips_over_size_limit {len(given) - len(clips)}", file=sys.stderr)'): 1,
        ("reviewer/advice.py", 'print("advice_stopped", file=sys.stderr)'): 1,
        ("vision/chip.py", 'print(f"network_off_chip {weights.part(sha)}", file=sys.stderr)'): 1,
        ("vision/chip.py", 'print("graphics_refused", file=sys.stderr)'): 1,
        ("vision/crew.py", 'print("helpers_lost", file=sys.stderr)'): 1,
        ("vision/detection.py", 'print("finder_failed", part, file=sys.stderr)'): 1,
        ("vision/detection.py", 'print("finder_not_needed", file=sys.stderr)'): 1,
        ("vision/detection.py", 'print("finder_not_opened", part, file=sys.stderr)'): 2,
        ("vision/detection.py", 'print("finder_on_chip", part, file=sys.stderr)'): 1,
        ("vision/detection.py", 'print("finder_on_processors", part, file=sys.stderr)'): 1,
        ("vision/numbers.py", 'print("numbers_failed", file=sys.stderr)'): 1,
        ("vision/numbers.py", 'print("numbers_not_opened", file=sys.stderr)'): 1,
        ("vision/record/build.py", 'print(f"record_paths_over_limit {moments.dropped}", file=sys.stderr)'): 1,
        ("vision/record/build.py", 'print(f"record_sheet {said}", *off_sheet(numbers, sides, sheets), file=sys.stderr)'): 1,
        ("vision/record/build.py", 'print("record_no_clock", file=sys.stderr)'): 1,
        ("vision/record/build.py", 'print("record_sides_uneven", file=sys.stderr)'): 1,
        ("vision/record/build.py", 'print("record_no_sides", *why, file=sys.stderr)'): 1,
        ("vision/record/build.py", 'print("record_out_of_time", *late, file=sys.stderr)'): 1,
        ("vision/record/build.py", 'print("record_no_tally", file=sys.stderr)'): 1,
        ("vision/record/build.py", 'print("record_no_scoreboard", file=sys.stderr)'): 1,
        ("vision/record/build.py", 'print("record_no_puck", file=sys.stderr)'): 2,
        ("vision/record/build.py", 'print("record_no_puck_figure", file=sys.stderr)'): 1,
        ("vision/record/build.py", 'print("record_no_answers", file=sys.stderr)'): 1,
        ("vision/record/build.py", 'print("record_no_plays", file=sys.stderr)'): 1,
        ("vision/record/shifts.py", 'print("record_shifts_hurried", file=sys.stderr)'): 1,
        ("vision/times.py", "print(job.line(), file=sys.stderr, flush=True)"): 1,
    }
)  # fmt: skip
WRITE = re.compile(r"(?<![\w.])print\(|sys\.(__)?std(out|err)|os\.write\([12]\b")

# Loaded by Python before `-m processor`: stands in for the server, keeping the real __main__.
FAULTS = """
import os, sys, threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch

from processor import game_record, job, server

MARKER = os.environ["MARKER"]


def fail(*_, **__):
    raise RuntimeError(MARKER)


class Unraisable:
    def __del__(self):
        fail()


class Deaf:
    write = fail

    def flush(self):
        pass


def work(root, request, usage, gate, archive, ask, halves, cutting):
    with patch.object(game_record, "_one_camera", fail):
        game_record.write({}, [], root, {0: None}, {}, None, None, float("inf"))
    fail()


class Server:
    def __init__(self, address, token, root):
        self.root = root

    def __enter__(self):
        return self

    def __exit__(self, *_):
        return False

    def serve_forever(self):
        if os.environ["FAULT"] == "deaf":
            sys.stderr = Deaf()
            fail()
        thread = threading.Thread(target=fail, name=MARKER)
        thread.start()
        thread.join(30)
        with ThreadPoolExecutor(1) as pool:
            gate = threading.Event()
            future = pool.submit(gate.wait, 30)
            future.add_done_callback(fail)
            gate.set()
        Unraisable()
        with patch.object(job, "_run", work):
            assert job.execute(self.root, {})["error"] == "processing_failed"
        fail()


server.Server = Server
"""


class Log(unittest.TestCase):
    def run_program(self, **env: str) -> subprocess.CompletedProcess[str]:
        with tempfile.TemporaryDirectory() as tmp:
            Path(tmp, "sitecustomize.py").write_text(FAULTS if "FAULT" in env else "")
            done = subprocess.run(
                [sys.executable, "-m", "processor"],
                cwd=tmp,
                env={
                    "PATH": os.environ.get("PATH", os.defpath),
                    "PYTHONPATH": os.pathsep.join((tmp, str(VIDEO))),
                    "PYTHONDONTWRITEBYTECODE": "1",
                    # As the image sets them.
                    "PYTHONWARNINGS": "ignore",
                    "OPENCV_LOG_LEVEL": "SILENT",
                    "ORT_DISABLE_TELEMETRY": "1",
                    "MARKER": MARKER,
                    **env,
                },
                stdin=subprocess.DEVNULL,
                capture_output=True,
                text=True,
                timeout=120,
                check=False,
            )
        said = done.stdout + done.stderr
        self.assertNotIn(MARKER, said)
        for line in said.splitlines():
            self.assertTrue(any(re.fullmatch(x, line) for x in LINES), line)
            if line.startswith("film_times "):
                for key, value in json.loads(line.removeprefix("film_times ")).items():
                    self.assertIn(key, times._KEYS)
                    self.assertIn(type(value), (int, float))
        return done

    def test_thread_callback_finaliser_job_and_program_faults_say_one_word(self) -> None:
        done = self.run_program(HONE_RUN_TOKEN="token", FAULT="all")
        lines = done.stderr.splitlines()
        self.assertEqual((done.returncode, done.stdout), (1, ""))
        # The thread, the finaliser and the program. The done-callback says nothing.
        self.assertEqual(lines.count("film_fault"), 3, lines)
        self.assertIn("record_failed", lines)
        self.assertEqual(sum(x.startswith("film_times ") for x in lines), 1, lines)

    def test_a_log_that_cannot_be_written_is_passed_over(self) -> None:
        done = self.run_program(HONE_RUN_TOKEN="token", FAULT="deaf")
        self.assertEqual((done.returncode, done.stdout, done.stderr), (1, "", ""))

    def test_a_failed_start_says_its_word_and_exits_1(self) -> None:
        for word, env in (
            ("missing_run_token", {}),
            ("media_tools_unavailable", {"HONE_RUN_TOKEN": "token", "PATH": ""}),
        ):
            done = self.run_program(**env)
            self.assertEqual((done.returncode, done.stderr), (1, word + "\n"))

    def test_a_helper_that_fails_says_one_word(self) -> None:
        code = """
import sys
from pathlib import Path
from unittest.mock import patch
import test_crew as t
if __name__ == "__main__":
    with t.tempfile.TemporaryDirectory() as tmp:
        t.CrewTests.path = t.film(Path(tmp) / "film.mp4")
        one = t.CrewTests()
        one.setUp()
        one.search(2, t.begin_and_fail)
        one.doCleanups()
        sys.exit(any(one.told) or len(one.told) != t.PICTURES)
"""
        done = subprocess.run(
            [sys.executable, "-c", code],
            env={**os.environ, "PYTHONPATH": os.pathsep.join(sys.path)},
            capture_output=True,
            text=True,
            timeout=120,
            check=False,
        )
        self.assertEqual((done.returncode, done.stdout, done.stderr), (0, "", "helpers_lost\n"))

    def test_the_model_runtime_prints_nothing_of_a_failed_look(self) -> None:
        with patch("onnxruntime.InferenceSession") as session:
            detection._open(b"")
        self.assertEqual(session.call_args.args[1].log_severity_level, 4)

    def test_a_network_that_leaves_the_chip_is_counted_in_the_line(self) -> None:
        self.addCleanup(chip.forget)
        self.addCleanup(setattr, times, "_job", None)
        times.forget()
        out = io.StringIO()
        with (
            patch.object(chip, "HERE", True),
            patch.dict(os.environ, HONE_MODELS=MARKER),
            redirect_stderr(out),
        ):
            for _ in range(2):
                chip.net("bodies", "ab" * 32, lambda: detection)
            times.end()
        word, line = out.getvalue().splitlines()
        self.assertEqual(word, "network_off_chip other")
        self.assertNotIn(MARKER, line)
        told = json.loads(line.removeprefix("film_times "))
        self.assertEqual(told["off_chip"], 1)

    def test_nothing_else_in_the_sources_writes_to_the_log(self) -> None:
        found = Counter(
            (path.relative_to(VIDEO).as_posix(), line.strip())
            for folder in ("processor", "vision", "reviewer", "livebarn")
            for path in (VIDEO / folder).rglob("*.py")
            for line in path.read_text().splitlines()
            if WRITE.search(line)
        )
        self.assertEqual(found, WRITES)


if __name__ == "__main__":
    unittest.main()
