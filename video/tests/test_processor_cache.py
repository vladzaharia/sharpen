"""A scouting upgrade can only use a private packet inside retained replay."""

from __future__ import annotations

import hashlib
import io
import json
import shutil
from copy import deepcopy
from pathlib import Path
from unittest.mock import patch
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile

import vision
from processor import cache
from processor.contract import JobError
from reviewer.contract import Record, settings
from test_processor import Offline, request
from test_vision_evidence import proposal
from vision.index import coverage
from vision.selection import select


def deep(**fields: object) -> Record:
    return request(level="deep", feeds=[], footageMinutes=0, upgrade=True, **fields)


class PacketTests(Offline):
    def test_small_medium_review_ranks_the_paid_slots_before_any_cache_candidates(self) -> None:
        pool = [proposal(i, quality=66 + i / 2) for i in range(60)]
        for p in pool:
            p.source.index = 0
            for frame in p.frames:
                frame.players[1].side = "home"
        report = coverage([(0, 4000)], False, 20)
        # Use the real admission → selection path, stopping at the encoder.
        with (
            self.service() as api,
            patch("vision.collect", return_value=(report, pool)),
            patch("vision._export", return_value=[]) as encode,
        ):
            self.assertEqual(api.call("PUT", "/input/0", self.film)[0], 204)
            job = request(level="medium", maxClips=3, openaiMicros=3 * 69_000)
            self.assertEqual(api.run(job), 202)
            state = api.finish()
            self.assertEqual(state["state"], "complete", state)
            picks = encode.call_args.args[0]
            self.assertEqual([p.route for p in picks[:3]], ["ranked"] * 3)
            self.assertEqual(picks[:3], select(pool, 3, "home", set()))
            self.assertGreater(len(picks), 3)
            self.assertLessEqual(len(picks), 43)
            self.assertEqual(self.review.call_args.args[2]["maxClips"], 3)
            self.assertFalse(state["cache"])

    def medium(
        self,
        count: int = 2,
        *,
        cached: bool = True,
        expected: int | None = None,
        **changes: object,
    ) -> bytes:
        process = vision.process

        def scan(inputs: list[Record], root: Path, options: Record) -> Record:
            self.assertEqual(options["maxClips"], 41)
            self.assertEqual(options["reviewClips"], 1)
            self.assertNotIn("openaiKey", options)
            data = process(inputs, root, options)
            first = data["clips"][0]
            source = root / first["path"]
            for i in range(1, count):
                clip = deepcopy(first)
                folder = root / f"extra-{i}"
                shutil.copytree(source.parent, folder)
                clip["id"] = folder.name
                clip["path"] = f"{folder.name}/clip.mp4"
                for row in clip["frames"]:
                    row["path"] = f"{folder.name}/{Path(row['path']).name}"
                clip.update(changes)
                data["clips"].append(clip)
            return data

        with self.service() as api, patch("vision.process", side_effect=scan):
            self.assertEqual(api.call("PUT", "/input/0", self.film)[0], 204)
            self.assertEqual(api.run(request(level="medium")), 202)
            state = api.finish()
            self.assertEqual(state["state"], "complete", state)
            self.assertEqual(state["reviewed"], 1)
            self.assertEqual(state["cache"], cached)
            self.assertEqual(api.call("GET", "/clip/extra-1")[0], 404)
            code, packet = api.call("GET", "/cache")
            if not cached:
                self.assertNotIn("cachedClips", state)
                self.assertEqual(code, 404)
                return b""
            self.assertEqual(code, 200)
            with ZipFile(io.BytesIO(packet)) as archive:
                manifest = archive.read("manifest")
                for secret in (
                    b"mock-",
                    b"number",
                    b"path",
                    b"reads",
                    b"inputIndex",
                    b"sources",
                    b"replay",
                    state["clips"][0]["id"].encode(),
                ):
                    self.assertNotIn(secret, manifest)
                stored = len(json.loads(manifest)["clips"])
                self.assertEqual(stored, min(40, count - 1) if expected is None else expected)
                self.assertEqual(state.get("cachedClips"), stored)
                self.assertIs(type(state["cachedClips"]), int)
                for name in archive.namelist():
                    self.assertRegex(name, "^[a-zA-Z0-9_-]{1,80}$")
            return packet

    def test_report_counts_only_clips_that_survive_packet_validation(self) -> None:
        with patch(
            "processor.cache._check_movie", side_effect=[None, JobError("invalid_clip"), None]
        ):
            packet = self.medium(4, expected=2)
        with ZipFile(io.BytesIO(packet)) as archive:
            rows = json.loads(archive.read("manifest"))["clips"]
        self.assertEqual([row["id"] for row in rows], ["extra-1", "extra-3"])

    def test_no_publication_leaves_no_archive_even_after_paid_review(self) -> None:
        self.review.return_value = {
            "clips": [],
            "reviewed": 1,
            "openaiMicros": 5700,
            "verificationMicros": 1900,
        }
        self.medium(cached=False)

    def test_other_input_at_identical_times_leaves_no_archive(self) -> None:
        self.medium(cached=False, inputIndex=1)

    def test_encoded_exposure_extending_past_the_declared_cut_is_not_archived(self) -> None:
        # The last JPEG is at 3.8. The MP4 continues to 4, inside the general
        # review duration tolerance but longer than the proposed interval.
        self.medium(cached=False, end=3.9)

    def test_round_trip_only_unreviewed_candidates_and_no_scan_on_deep(self) -> None:
        packet = self.medium(3)
        with (
            self.service() as api,
            patch("vision.process", side_effect=AssertionError("rescan")) as scan,
        ):
            self.assertEqual(api.call("PUT", "/cache", packet)[0], 204)
            self.assertEqual(api.call("PUT", "/input/0", self.film)[0], 409)
            self.assertEqual(api.run(deep()), 202)
            state = api.finish()
            self.assertEqual(state["state"], "complete", state)
            self.assertEqual(state["downloads"], 0)
            self.assertEqual(state["reviewed"], 1)
            self.assertEqual((state["openaiMicros"], state["verificationMicros"]), (5700, 1900))
            self.assertNotIn("screening", state)
            self.assertNotIn("crossChecks", state)
            self.assertEqual(state["clips"][0]["id"], "extra-1")
            self.assertFalse(state["cache"])
            self.assertNotIn("replay", state)
            self.assertEqual(api.call("GET", "/clip/extra-1")[0], 200)
            self.assertEqual(api.call("GET", "/clip/extra-2")[0], 404)
            self.assertEqual(api.call("GET", "/cache")[0], 404)
            self.assertEqual(api.run(deep()), 202)
            self.assertEqual(api.status(), state)
            self.client.assert_not_called()
            scan.assert_not_called()
        self.assertEqual([len(c.args[0]) for c in self.review.call_args_list], [1, 1])

    def test_cached_deep_is_limited_to_forty_funded_extras_without_rescreening(self) -> None:
        packet = self.medium(42)
        for count, budget in ((41, 41 * 69_000), (40, 40 * 69_000 - 1), (40, 40 * 69_000)):
            with (
                self.subTest(count=count, budget=budget),
                self.service() as api,
                patch("vision.process") as scan,
                patch("processor.cache.unpack", wraps=cache.unpack) as unpack,
            ):
                self.review.reset_mock()
                job = deep(maxClips=count, openaiMicros=budget)
                self.assertEqual(api.call("PUT", "/cache", packet)[0], 204)
                self.assertEqual(api.run(job), 202)
                state = api.finish()
                self.assertEqual(api.run(job), 202)
                self.assertEqual(api.status(), state)
                self.assertNotIn("screening", state)
                self.assertEqual(state["downloads"], 0)
                scan.assert_not_called()
                self.client.assert_not_called()
                if count > 40 or budget < count * 69_000:
                    self.assertEqual(state["state"], "failed", state)
                    self.assertFalse(state["committed"])
                    self.assertFalse(state["uncertain"])
                    self.assertEqual(state["openaiMicros"], 0)
                    unpack.assert_not_called()
                    self.review.assert_not_called()
                    continue
                unpack.assert_called_once()
                self.review.assert_called_once()
                self.assertEqual(state["state"], "complete", state)
                self.assertEqual(state["reviewed"], 40)
                self.assertNotIn("crossChecks", state)
                self.assertEqual(state["openaiMicros"], 40 * 5700)
                self.assertEqual(state["verificationMicros"], 40 * 1900)
                self.assertEqual(
                    [c["id"] for c in state["clips"]], [f"extra-{i}" for i in range(1, 41)]
                )
                self.assertFalse(state["cache"])
                self.assertEqual(api.call("GET", "/clip/extra-41")[0], 404)

    def test_upgrade_preserves_packet_when_nothing_qualified(self) -> None:
        packet = self.medium()
        self.review.return_value = {
            "clips": [],
            "reviewed": 0,
            "openaiMicros": 0,
            "verificationMicros": 0,
        }
        with self.service() as api:
            self.assertEqual(api.call("PUT", "/cache", packet)[0], 204)
            self.assertEqual(api.run(deep()), 202)
            state = api.finish()
            self.assertTrue(state["cache"])
            self.assertEqual(state["reviewed"], 0)
            self.assertEqual((state["openaiMicros"], state["verificationMicros"]), (0, 0))
            self.assertNotIn("replay", state)
            code, kept = api.call("GET", "/cache")
            self.assertEqual(code, 200)
            with ZipFile(io.BytesIO(packet)) as old, ZipFile(io.BytesIO(kept)) as new:
                self.assertEqual(
                    {k: old.read(k) for k in old.namelist()},
                    {k: new.read(k) for k in new.namelist()},
                )

    def test_malformed_relabelled_or_untrusted_packet_fails_before_any_paid_work(self) -> None:
        packet = self.medium()
        self.review.reset_mock()
        with ZipFile(io.BytesIO(packet)) as opened:
            parts = {k: opened.read(k) for k in opened.namelist()}

        def corrupt(name: str, data: bytes, compression: int = ZIP_STORED) -> bytes:
            out = io.BytesIO()
            with ZipFile(out, "w", compression=compression) as changed:
                for key, value in {**parts, name: data}.items():
                    changed.writestr(key, value)
            return out.getvalue()

        bad_id = parts["manifest"].replace(b"extra-1", b"../oops")
        overlong = json.loads(parts["manifest"])
        overlong["clips"][0]["end"] = 3.9
        late = json.loads(parts["manifest"])
        late["clips"][0]["times"][-1] = late["clips"][0]["end"]
        old = json.loads(parts["manifest"])
        config = deep()
        scope = settings(config)
        fields = [config["startsAt"], config["endsAt"], scope.kind, scope.side, scope.colors]
        old["binding"] = hashlib.sha256(json.dumps(fields, sort_keys=True).encode()).hexdigest()
        for body, job in (
            (b"junk", deep()),
            (corrupt("manifest", json.dumps(old).encode()), deep()),
            (corrupt("manifest", json.dumps(overlong).encode()), deep()),
            (corrupt("manifest", json.dumps(late).encode()), deep()),
            (packet[:-1], deep()),
            (packet, deep(expectedSide="away")),
            (packet, deep(endsAt=1_800_000_061)),
            (corrupt("../outside", b"outside"), deep()),
            (corrupt("extra", b"outside"), deep()),
            (corrupt("manifest", bad_id), deep()),
            (corrupt("manifest", b"x" * 1024**2, ZIP_DEFLATED), deep()),
            (corrupt("clip-0", self.film), deep()),
            (corrupt("frame-0-1", b"invalid"), deep()),
        ):
            with self.service() as api:
                self.assertEqual(api.call("PUT", "/cache", body)[0], 204)
                self.assertEqual(api.run(job), 202)
                state = api.finish()
                self.assertEqual(state["error"], "invalid_cache", state)
                self.assertFalse(state["committed"])
                self.assertFalse(state["uncertain"])
                self.assertEqual(api.call("GET", "/cache")[0], 404)
        self.review.assert_not_called()
        self.client.assert_not_called()
