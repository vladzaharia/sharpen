"""A scouting upgrade can only use the funded, unreviewed suffix of a private packet."""

from __future__ import annotations

import io
import json
import shutil
from copy import deepcopy
from pathlib import Path
from unittest.mock import patch
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile

import vision
from reviewer.contract import Record
from test_processor import Offline, request


def deep(**fields: object) -> Record:
    return request(level="deep", feeds=[], footageMinutes=0, upgrade=True, **fields)


class PacketTests(Offline):
    def medium(self, count: int = 2) -> bytes:
        process = vision.process

        def scan(inputs: list[Record], root: Path, options: Record) -> Record:
            self.assertEqual(options["maxClips"], 21)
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
                data["clips"].append(clip)
            return data

        with self.service() as api, patch("vision.process", side_effect=scan):
            self.assertEqual(api.call("PUT", "/input/0", self.film)[0], 204)
            self.assertEqual(api.run(request(level="medium")), 202)
            state = api.finish()
            self.assertEqual(state["state"], "complete", state)
            self.assertEqual(state["reviewed"], 1)
            self.assertTrue(state["cache"])
            self.assertEqual(api.call("GET", "/clip/extra-1")[0], 404)
            code, packet = api.call("GET", "/cache")
            self.assertEqual(code, 200)
            with ZipFile(io.BytesIO(packet)) as archive:
                manifest = archive.read("manifest")
                for secret in (
                    b"mock-",
                    b"number",
                    b"path",
                    b"reads",
                    state["clips"][0]["id"].encode(),
                ):
                    self.assertNotIn(secret, manifest)
                self.assertEqual(len(json.loads(manifest)["clips"]), min(20, count - 1))
                for name in archive.namelist():
                    self.assertRegex(name, "^[a-zA-Z0-9_-]{1,80}$")
            return packet

    def test_round_trip_only_unreviewed_candidates_and_no_scan_on_deep(self) -> None:
        packet = self.medium(22)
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
            self.assertEqual(state["clips"][0]["id"], "extra-1")
            self.assertFalse(state["cache"])
            self.assertEqual(api.call("GET", "/clip/extra-1")[0], 200)
            self.assertEqual(api.call("GET", "/clip/extra-2")[0], 404)
            self.assertEqual(api.call("GET", "/cache")[0], 404)
            self.client.assert_not_called()
            scan.assert_not_called()
        self.assertEqual([len(c.args[0]) for c in self.review.call_args_list], [1, 1])

    def test_upgrade_preserves_packet_when_nothing_qualified(self) -> None:
        packet = self.medium()
        self.review.return_value = {
            "clips": [],
            "reviewed": 0,
            "openaiMicros": 0,
            "anthropicMicros": 0,
        }
        with self.service() as api:
            self.assertEqual(api.call("PUT", "/cache", packet)[0], 204)
            self.assertEqual(api.run(deep()), 202)
            state = api.finish()
            self.assertTrue(state["cache"])
            self.assertEqual(state["reviewed"], 0)
            self.assertEqual(api.call("GET", "/cache")[0], 200)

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
        for body, job in (
            (b"junk", deep()),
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
