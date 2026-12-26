"""The line of a job's step times: numbers alone, and nothing of the job changed by it."""

from __future__ import annotations

import io
import json
import threading
import unittest
from contextlib import redirect_stderr
from unittest.mock import patch

from test_processor import Offline, request
from vision import times


class Clock:
    def __init__(self) -> None:
        self.now = 0.0

    def __call__(self) -> float:
        return self.now


def told(out: io.StringIO) -> dict[str, float]:
    (line,) = [x for x in out.getvalue().splitlines() if x.startswith("film_times ")]
    values: dict[str, float] = json.loads(line.removeprefix("film_times "))
    return values


class Line(unittest.TestCase):
    def setUp(self) -> None:
        self.clock = Clock()
        self.addCleanup(setattr, times, "_job", None)
        times.forget(self.clock)

    def end(self) -> dict[str, float]:
        out = io.StringIO()
        with redirect_stderr(out):
            times.end()
        return told(out)

    def step(self, key: str, seconds: float) -> None:
        with times.span(key):
            self.clock.now += seconds

    def test_sums_waves_plays_and_the_search_by_the_recording(self) -> None:
        times.put("film", 60.0)
        times.looked(0, True, 5)
        self.clock.now += 100
        times.looked(120, True, 5)
        self.clock.now += 30
        times.looked(180, False, 3.75)
        times.low("joined", 1)
        times.low("joined", 0)
        self.step("cut", 2.04)
        self.step("cut", 3)
        for seconds in (4, 20, 6):
            self.step("wave", seconds)
        thread = threading.Thread(target=self.step, args=("play", 12))
        thread.start()
        thread.join()
        values = self.end()
        del values["cpus"]
        self.assertEqual(
            values,
            {
                "film": 60,
                "cut": 5.0,
                "joined": 0,
                "min_beside": 50,
                "min_after": 30,
                "rate0": 5,
                "rate1": 3.75,
                "waves": 3,
                "wave_mid": 6,
                "wave_max": 20,
                "plays": 1,
                "play_mid": 12,
                "play_max": 12,
                "total": 177.0,
            },
        )

    def test_only_numbers_under_fixed_keys_and_one_line_a_job(self) -> None:
        times.put("team", 7)
        times.put("film", "Sharks")  # type: ignore[arg-type]
        times.put("cut_at", float("nan"))
        self.assertEqual(set(self.end()), {"cpus", "total"})
        out = io.StringIO()
        with redirect_stderr(out):
            times.end()
        self.assertEqual(out.getvalue(), "")

    def test_a_step_that_fails_is_timed_and_still_fails(self) -> None:
        with self.assertRaises(KeyError), times.span("download"):
            self.clock.now += 9
            raise KeyError
        self.assertEqual(self.end()["download"], 9)

    def test_a_failing_clock_or_log_ends_nothing(self) -> None:
        def broken() -> float:
            raise RuntimeError

        assert times._job
        times._job.clock = broken
        with times.span("cut"):
            times.looked(1)
        with patch("sys.stderr", None), patch("builtins.print", side_effect=OSError):
            times.end()
        times.forget(broken)
        with times.span("cut"):
            times.put("film", 1)
        times.end()


class Jobs(Offline):
    def answer(self, job: dict[str, object]) -> tuple[str, str]:
        out = io.StringIO()
        with self.service() as api, redirect_stderr(out):
            self.assertEqual(api.call("PUT", "/input/0", self.film)[0], 204)
            self.assertEqual(api.run(job), 202)
            state = api.finish()
        return json.dumps(state), out.getvalue()

    def test_the_answer_is_byte_for_byte_the_same_without_it(self) -> None:
        for job in (request(), request(maxClips=2, openaiMicros=1)):  # Done, and failed.
            with patch.object(times, "forget"):
                plain, silent = self.answer(dict(job))
            timed, log = self.answer(dict(job))
            self.assertEqual(timed, plain)
            self.assertNotIn("film_times", silent)
            self.assertEqual(log.count("film_times "), 1)
        with patch.object(times, "Times", side_effect=RuntimeError):
            self.assertEqual(self.answer(request())[0], self.answer(request())[0])

    def test_a_drawn_film_tells_its_steps(self) -> None:
        state, log = self.answer(request())
        self.assertEqual(json.loads(state)["state"], "complete", state)
        out = io.StringIO(log)
        values = told(out)
        self.assertLessEqual({"film", "cpus", "search", "clips", "plays", "total"}, set(values))


if __name__ == "__main__":
    unittest.main()
