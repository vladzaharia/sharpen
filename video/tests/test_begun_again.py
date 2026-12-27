"""A job that begins again: some half hours from the store, the rest bought."""

from __future__ import annotations

import subprocess
import tempfile
from pathlib import Path
from threading import Event
from unittest.mock import MagicMock, patch

from livebarn import LiveBarnError, Quote
from livebarn.planning import Recording
from processor.media import _trim
from test_pieces import film
from test_processor import START, Local, Offline
from test_processor_charges import authorize, pending, quoted, recording


class BegunAgain(Offline):
    """A job over the program's own door, with drawn film and no recorder."""

    original: bytes

    @classmethod
    def setUpClass(cls) -> None:
        super().setUpClass()
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "original.mp4"
            film(path, seconds=1800, rate="5")
            cls.original = path.read_bytes()

    def job(self, count: int, **more: object) -> dict:
        """A game of 40 seconds on each side of a half hour's end, or of the first side."""
        start, end = START + 1760, START + (1840 if count == 2 else 1800)
        return recording(
            **{"level": "own", "archiveFirst": True, "startsAt": start, "endsAt": end}
            | {"downloads": count, "footageMinutes": count * 30, "maxClips": 1}
            | more
        )

    def sells(self, count: int, lost: Event | None = None) -> MagicMock:
        """A recorder with `count` half hours. After `lost`, it breaks off before the second."""
        adapter = self.client.return_value
        adapter.reset_mock()
        adapter.quote.return_value = quoted(self.wanted)

        def download(offer: Quote, raw: Path, *, skip: int, **more: object) -> tuple:
            files = []
            for i in range(skip, count):
                if lost and i:
                    self.assertTrue(lost.wait(60))
                    error = LiveBarnError("unavailable")
                    error.charged_minutes = 30
                    raise error
                path = raw / f"original-{i}.mp4"
                size = path.write_bytes(self.original)
                files.append(Recording(path, offer.blocks[i], size, "digest", 30))
                more["each"](files[-1])
            return tuple(files)

        adapter.download.side_effect = download
        return adapter

    def finish(self, api: Local, ask: bool) -> tuple[dict, list[bytes]]:
        if ask:
            self.assertEqual(authorize(api, pending(api)["key"], True), 204)
        result = api.finish()
        parts = result["replay"]["parts"]
        return result, [api.call("GET", f"/replay/{n}.mp4")[1] for n in range(len(parts))]

    def published(self, api: Local, key: str = "master") -> dict:
        """The status once the replay can be read, or has `key`, while the job goes on."""
        worker = api.server.worker
        while key not in (status := api.status()):
            self.assertTrue(worker and worker.is_alive(), status)
            worker.join(0.05)
        return status

    def hand(self, api: Local, index: dict, files: list[bytes], ends: list[int]) -> None:
        for n in range(ends[-1]):
            part = index["parts"][n]
            headers = {
                "X-Hone-Block": str(sum(n >= end for end in ends)),
                "X-Hone-At": f"{part['start']:.6f}",
                "X-Hone-Seconds": f"{part['seconds']:.6f}",
                **({"X-Hone-Last": "1"} if n + 1 in ends else {}),
            }
            self.assertEqual(api.call("PUT", f"/film/{n}", files[n], **headers), (204, b""))

    def blocks(self, index: dict, ends: list[int]) -> dict:
        rows = []
        for begin, end in zip([0, *ends], ends, strict=False):
            first, last = index["parts"][begin], index["parts"][end - 1]
            seconds = last["start"] + last["seconds"] - first["start"]
            rows.append({"offset": first["start"], "seconds": seconds})
        return {"blocks": rows}

    def test_the_first_from_store_and_the_second_bought_give_the_same_replay(self) -> None:
        self.wanted = job = self.job(2)
        with self.service() as api:
            self.sells(2)
            self.assertEqual(api.run(dict(job)), 202)
            whole, files = self.finish(api, True)
        index = {k: whole["replay"][k] for k in ("version", "seconds", "parts")}
        ends = [sum(p["start"] < 40 for p in index["parts"]), len(index["parts"])]
        self.assertLess(ends[0], ends[1])
        # A Worker from before this knows no growing replay: nothing of it is shown.
        early = Event()
        self.addCleanup(early.set)
        with self.service() as api:
            self.sells(2, early)
            self.assertEqual(api.run(dict(job)), 202)
            self.assertEqual(authorize(api, pending(api)["key"], True), 204)
            while not api.server.halves.said()["fetched"]:
                self.assertTrue(api.server.worker.is_alive())
                api.server.worker.join(0.05)
            status = api.status()
            self.assertEqual({"master", "downloads"} & set(status), set())
            early.set()
            api.finish()
        # A container that is lost after the first half hour: what was read from it till then.
        lost = Event()
        self.addCleanup(lost.set)
        with self.service() as api:
            self.sells(2, lost)
            self.assertEqual(api.run({**job, "fetch": True}), 202)
            self.assertEqual(authorize(api, pending(api)["key"], True), 204)
            status = self.published(api)
            self.assertEqual((status["fetched"], status["downloads"]), (ends[:1], 1))
            self.assertEqual(status["master"]["parts"], index["parts"][: ends[0]])
            stored = [api.call("GET", f"/replay/{n}.mp4")[1] for n in range(ends[0])]
            self.assertEqual(stored, files[: ends[0]])
            lost.set()
            result = api.finish()
            self.assertEqual((result["error"], result["downloads"]), ("unavailable", 1))
        for held, fetch in ((1, False), (1, True), (2, False)):
            with self.subTest(held=held, fetch=fetch), self.service() as api:
                self.login.reset_mock()
                adapter = self.sells(2)
                again = {**job, "film": self.blocks(index, ends[:held])}
                if held == 2:
                    again = {k: v for k, v in again.items() if not k.startswith("livebarn")}
                if fetch:
                    again["fetch"] = True
                self.assertEqual(api.run(again), 202)
                self.hand(api, index, files, ends[:held])
                if held == 1:
                    self.assertEqual(authorize(api, pending(api)["key"], True), 204)
                if fetch:
                    self.published(api)
                    self.assertEqual(api.call("POST", "/read", b"{}")[0], 204)
                result, made = self.finish(api, False)
                self.assertEqual(result["replay"], whole["replay"])
                self.assertEqual(made, files)
                self.assertEqual((result["state"], result["downloads"]), (whole["state"], 2))
                self.assertEqual(self.login.call_count, 2 - held)
                self.assertEqual(adapter.download.call_count, 2 - held)
                if held == 1:
                    limits = adapter.download.call_args.kwargs
                    self.assertEqual((limits["skip"], limits["max_minutes"]), (1, 30))

    def test_film_that_is_broken_or_another_recordings_buys_nothing(self) -> None:
        self.wanted = job = self.job(2)
        with tempfile.TemporaryDirectory() as directory:
            good, flat = Path(directory) / "good.mp4", Path(directory) / "flat.mp4"
            film(good, seconds=20)
            command = ["ffmpeg", "-nostdin", "-v", "error", "-i", str(good), "-an"]
            subprocess.run([*command, "-vf", "scale=640:480", str(flat)], check=True)
            whole, other = good.read_bytes(), flat.read_bytes()
        broken = whole[:8] + bytes(1000)
        for name, at, data, error in (
            ("broken", 0, broken, "invalid_video"),
            ("another lens", 0, other, "invalid_video"),
            ("another recording", 20, whole, "invalid_interval"),
        ):
            with self.subTest(name), self.service() as api:
                self.login.reset_mock()
                adapter = self.sells(2)
                parts = [{"start": at + 20 * i, "seconds": 20} for i in range(2)]
                named = self.blocks({"parts": parts}, [2])
                self.assertEqual(api.run({**job, "film": named}), 202)
                self.hand(api, {"parts": parts}, [data] * 2, [2])
                self.assertEqual(api.finish()["error"], error)
                adapter.download.assert_not_called()
                self.assertEqual(self.login.call_count, int(error == "invalid_interval"))

    def test_run_takes_a_fetch_or_a_film_of_at_most_all_half_hours(self) -> None:
        row = {"offset": 0, "seconds": 1800}
        rows = [{**row, "offset": 1800 * i} for i in range(3)]
        with self.service() as api:
            self.assertEqual(api.call("POST", "/read", b"{}")[0], 409)
            for wrong in (
                {"film": {"blocks": rows}},
                {"film": {"blocks": []}},
                {"film": {"blocks": rows[:2]}, "fetch": True},
                {"film": {"blocks": rows[:1]}, "downloads": None},
                {"film": {"blocks": rows[:1]}, "recording": None},
                {"fetch": False},
                {"fetch": True, "saved": [row]},
                {"film": {"blocks": rows[:1]}, "saved": [row]},
            ):
                with self.subTest(wrong=wrong):
                    self.assertEqual(api.run({**self.job(2), **wrong}), 400)

    def test_the_status_tells_of_half_hours_to_come_before_the_first_is_cut(self) -> None:
        self.wanted = job = self.job(1)
        cut = Event()

        def slow(*args: object, **more: object) -> dict:
            self.assertTrue(cut.wait(60))
            return _trim(*args, **more)

        with patch("processor.media._trim", side_effect=slow), self.service() as api:
            self.addCleanup(cut.set)
            self.sells(1)
            self.assertEqual(api.run(dict(job)), 202)
            self.assertEqual(authorize(api, pending(api)["key"], True), 204)
            status = self.published(api, "downloads")
            self.assertNotIn("master", status)
            self.assertEqual((status["downloads"], status["fetched"]), (1, []))
            self.assertEqual(status["halves"], [{"offset": 0, "seconds": 40}])
            cut.set()
            self.assertEqual(self.finish(api, False)[0]["downloads"], 1)

    def test_a_job_that_fetches_stands_by_until_it_is_told_to_read(self) -> None:
        self.wanted = job = self.job(1)
        with self.service() as api:
            self.sells(1)
            self.assertEqual(api.run({**job, "fetch": True}), 202)
            self.assertEqual(authorize(api, pending(api)["key"], True), 204)
            self.published(api)
            self.review.assert_not_called()
            self.assertEqual(api.call("POST", "/read", b"{}")[0], 204)
            result, files = self.finish(api, False)
            self.assertEqual(result["downloads"], 1)
            self.assertEqual(len(files), len(result["replay"]["parts"]))
