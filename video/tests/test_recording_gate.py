"""Exercise the private recording handshake with injected quotes and local HTTP only."""

from __future__ import annotations

import json
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from pathlib import Path
from unittest.mock import patch

from livebarn import Block, LiveBarnError, Quote, Recording
from processor.job import execute
from processor.server import RECORDING_TIMEOUT
from reviewer.contract import Record
from test_processor import START, Offline
from test_processor_charges import authorize, pending, quoted, recording


class RecordingGateTests(Offline):
    def assert_denied(self, result: Record) -> None:
        self.assertEqual(
            result,
            {
                "state": "failed",
                "error": "recording_conflict",
                "committed": False,
                "uncertain": False,
                "downloads": 0,
                "openaiMicros": 0,
                "protocol": 3,
            },
        )
        self.client.return_value.download.assert_not_called()
        self.review.assert_not_called()

    def test_canonical_quote_once_then_confirmed_count_through_review(self) -> None:
        job = recording(startsAt=START - 1, downloads=2)
        now = START * 1000
        # The second source starts three seconds before the planned boundary.
        quote = quoted(
            job,
            blocks=(
                Block(now - 1_800_000, now, 1_799_000, 1_800_000),
                Block(now - 3000, now + 1_797_000, 3000, 6000),
            ),
        )
        adapter = self.client.return_value
        adapter.quote.return_value = quote
        statuses: list[Record] = []

        def download(offer: Quote, raw: Path, **limits: int) -> tuple[Recording, ...]:
            statuses.append(api.status())
            files = []
            for i, block in enumerate(offer.blocks):
                path = raw / f"block-{i}"
                path.write_bytes(self.film)
                files.append(Recording(path, block, len(self.film), "digest", 30))
            return tuple(files)

        def trim(
            item: Recording,
            path: Path,
            start_ms: int,
            available: int,
            *,
            pano: bool,
            shrink: bool,
        ) -> Record:
            self.assertIs(pano, True)
            self.assertIs(shrink, True)
            statuses.append(api.status())
            item.path.rename(path)
            return {
                "path": str(path),
                "angle": "rink",
                "offset": (item.block.start_ms + item.block.trim_start_ms - start_ms) / 1000,
            }

        def scan(inputs: list[Record], root: Path, options: Record, **_: object) -> Record:
            statuses.append(api.status())
            return {
                "coverage": {
                    "complete": False,
                    "mode": "full",
                    "sampledFrames": 20,
                    "seconds": 4,
                    "intervals": [{"start": 0, "end": 4}],
                },
                "clips": [],
            }

        def review(
            clips: list[Record], root: Path, options: Record, **_: object
        ) -> Record:
            statuses.append(api.status())
            return {"reviewed": 0, "clips": [], "openaiMicros": 0, "verificationMicros": 0}

        adapter.download.side_effect = download
        self.review.side_effect = review
        with (
            self.service() as api,
            patch("processor.media._trim", side_effect=trim),
            patch("vision.process", side_effect=scan),
        ):
            self.assertEqual(api.run(job), 202)
            state = pending(api)
            key = state["key"]
            self.assertRegex(key, r"^[A-Za-z0-9_-]{1,64}$")
            self.assertEqual(
                state,
                {
                    "state": "recording",
                    "venue": "42",
                    "surface": "56",
                    "view": "pano",
                    "blocks": [START - 1800, START - 3],
                    "key": key,
                },
            )
            self.assertEqual(api.run(job), 202)
            self.assertEqual(pending(api), state)
            adapter.download.assert_not_called()
            with ThreadPoolExecutor(max_workers=4) as pool:
                replies = list(pool.map(lambda _: authorize(api, key, True), range(4)))
            self.assertEqual(replies, [204] * 4)
            result = api.finish()
            self.assertEqual(result["state"], "complete", result)
            self.assertEqual(result["downloads"], 2)
            self.assertEqual((result["openaiMicros"], result["verificationMicros"]), (0, 0))
            buying = {
                "state": "running",
                "fetching": True,
                "fetched": [],
                "halves": [{"offset": 0, "seconds": 1}, {"offset": 1, "seconds": 3}],
            }
            confirmed = {**buying, "fetching": False, "downloads": 2}
            # The cuts and the search run beside the end of the download.
            first, *beside, last = statuses
            self.assertEqual((first, last), (buying, confirmed))
            self.assertEqual(len(beside), 3)
            for status in beside:
                self.assertIn(status, (buying, confirmed))
            self.assertEqual(authorize(api, key, True), 204)
            self.assertEqual(authorize(api, key, False), 409)
            self.assertEqual(api.status(), result)
        adapter.quote.assert_called_once()
        adapter.download.assert_called_once()
        self.assertIs(adapter.download.call_args.args[0], quote)

    def test_only_an_authenticated_exact_decision_can_release_the_worker(self) -> None:
        job = recording(recording={"venue": "test-rink", "surface": "test-ice", "view": "auto"})
        self.client.return_value.quote.return_value = replace(quoted(job), view="auto")
        with self.service() as api:
            self.assertEqual(authorize(api, "unknown", True), 409)
            self.assertEqual(api.run(job), 202)
            state = pending(api)
            self.assertEqual(state["view"], "auto")
            key = state["key"]
            valid = json.dumps({"key": key, "allow": True}).encode()
            self.assertEqual(api.call("GET", "/status", auth="Bearer wrong")[0], 401)
            self.assertEqual(api.call("POST", "/authorize", valid, auth="Bearer wrong")[0], 401)
            for body in (
                b"[]",
                b'{"allow":true}',
                b'{"key":null,"allow":true}',
                json.dumps({"key": key, "allow": 1}).encode(),
                json.dumps({"key": key, "allow": "false"}).encode(),
                valid[:-1] + b',"allow":false}',
                valid[:-1] + b',"surface":"other"}',
            ):
                self.assertEqual(api.call("POST", "/authorize", body)[0], 400)
            self.assertEqual(authorize(api, key + "x", True), 409)
            self.assertEqual(pending(api), state)
            self.assertEqual(authorize(api, key, False), 204)
            self.assert_denied(api.finish())
            self.assertEqual(authorize(api, key, False), 204)
            self.assertEqual(authorize(api, key, True), 409)

        with self.service() as other:
            self.assertEqual(other.run(job), 202)
            fresh = pending(other)["key"]
            self.assertNotEqual(key, fresh)
            self.assertEqual(authorize(other, key, True), 409)
            self.assertEqual(authorize(other, fresh, False), 204)
            self.assert_denied(other.finish())

    def test_conflicting_concurrent_decisions_keep_one_receipt(self) -> None:
        job = recording()
        adapter = self.client.return_value
        adapter.quote.return_value = quoted(job)
        adapter.download.side_effect = LiveBarnError("stale_quote")
        with self.service() as api:
            self.assertEqual(api.run(job), 202)
            key = pending(api)["key"]
            with ThreadPoolExecutor(max_workers=2) as pool:
                replies = list(
                    pool.map(lambda allow: authorize(api, key, allow), [False, True])
                )
            self.assertCountEqual(replies, [204, 409])
            result = api.finish()
            self.assertEqual([authorize(api, key, choice) for choice in (False, True)], replies)
            if replies[1] == 204:
                adapter.download.assert_called_once()
                self.assertEqual(result["error"], "stale_quote")
            else:
                self.assert_denied(result)

    def test_timeout_rejects_late_decisions_and_confirms_zero_usage(self) -> None:
        job = recording()
        self.client.return_value.quote.return_value = quoted(job)
        with (
            self.service() as api,
            patch("processor.server.RECORDING_TIMEOUT", 0),
            patch("processor.server.secrets.token_urlsafe", return_value="expired"),
        ):
            self.assertEqual(api.run(job), 202)
            self.assert_denied(api.finish())
            for allow in (False, True):
                self.assertEqual(authorize(api, "expired", allow), 409)

    def test_deadline_applies_even_before_worker_wakes(self) -> None:
        job = recording()
        self.client.return_value.quote.return_value = quoted(job)
        with (
            self.service() as api,
            patch("processor.server.monotonic", return_value=1) as clock,
        ):
            self.assertEqual(api.run(job), 202)
            key = pending(api)["key"]
            clock.return_value += RECORDING_TIMEOUT
            self.assertEqual(authorize(api, key, True), 409)
        self.assert_denied(api.server.status)

    def test_missing_gate_fails_closed_even_for_a_direct_call(self) -> None:
        job = recording()
        self.client.return_value.quote.return_value = quoted(job)
        with self.service() as api:
            self.assert_denied({**execute(api.server.root, job), "protocol": 3})
