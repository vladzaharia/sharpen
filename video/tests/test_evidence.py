"""What a review leaves behind. All film and answers are generated."""

from __future__ import annotations

import json
from functools import partial
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch

from processor import evidence
from reviewer import review
from reviewer.contract import REGISTRY, Record
from test_processor import TERRA, Offline, answer, request


def table(body: bytes) -> list[Record]:
    data = json.loads(body)
    assert (
        data["format"] == 1
        and data["columns"] == evidence.COLUMNS[data["part"]].split()
    )
    return [dict(zip(data["columns"], row, strict=True)) for row in data["rows"]]


class ReviewTests(Offline):
    def test_a_review_lists_its_versions_and_serves_only_listed_files(self) -> None:
        with self.service() as api:
            self.assertEqual(api.call("GET", "/evidence/select-0")[0], 404)
            self.assertEqual(api.call("PUT", "/input/0", self.film)[0], 204)
            self.assertEqual(api.run(request()), 202)
            result = api.finish()
            self.assertEqual(result["state"], "complete", result)
            versions = result["versions"]
            # No finder is configured here, so none is claimed.
            self.assertEqual(
                set(versions),
                {"numbers", "prompts", "topics", "rules", "reader", "checker"},
            )
            self.assertEqual(
                versions["topics"], sha256(REGISTRY.read_bytes()).hexdigest()
            )
            bodies = {}
            for file in result["evidence"]:
                code, body = api.call("GET", "/evidence/" + file["name"])
                self.assertEqual(code, 200)
                self.assertEqual(len(body), file["bytes"])
                self.assertEqual(sha256(body).hexdigest(), file["sha256"])
                self.assertNotIn(b"private", body)
                bodies[file["name"]] = table(body)
            for name in ("control-9", "../stills/replay", "select-0/", ""):
                self.assertEqual(api.call("GET", "/evidence/" + name)[0], 404)
            (picked,) = [row for row in bodies["select-0"] if row["published"]]
            self.assertEqual(picked["clip"], result["clips"][0]["id"])
            self.assertEqual((picked["offered"], picked["outcome"]), (True, "agreed"))
            self.assertEqual([row["reader"] for row in bodies["review-0"]], [1, 2])
            self.assertEqual(
                [row["metric"] for row in bodies["reads-0"]], ["touch", "touch"]
            )

    def test_a_rejected_answer_is_kept(self) -> None:
        def split(url: str, headers: dict[str, str], body: Record) -> Record:
            reply = answer(url, headers, body)
            if "output" in reply and body["model"] == TERRA:
                content = reply["output"][0]["content"][0]
                content["text"] = content["text"].replace(
                    '"decision": 2', '"decision": 1'
                )
            return reply

        self.review.side_effect = partial(review, transport=split)
        with self.service() as api:
            self.assertEqual(api.call("PUT", "/input/0", self.film)[0], 204)
            self.assertEqual(api.run(request()), 202)
            result = api.finish()
            self.assertEqual(
                (result["state"], result["clips"]), ("complete", []), result
            )
            select = table(api.call("GET", "/evidence/select-0")[1])
            self.assertIn("disagreed", [row["outcome"] for row in select])
            reads = table(api.call("GET", "/evidence/reads-0")[1])
            self.assertEqual([row["decision"] for row in reads], [2, 1])

    def test_a_fault_while_writing_leaves_the_review_as_it_was(self) -> None:
        with (
            self.service() as api,
            patch("processor.evidence._write", side_effect=RuntimeError("private")),
        ):
            self.assertEqual(api.call("PUT", "/input/0", self.film)[0], 204)
            self.assertEqual(api.run(request()), 202)
            result = api.finish()
            self.assertEqual(
                (result["state"], len(result["clips"])), ("complete", 1), result
            )
            self.assertNotIn("evidence", result)
            self.assertFalse((api.server.root / "out" / "evidence").exists())


class TableTests(TestCase):
    def test_a_clip_track_keeps_its_color_and_no_number(self) -> None:
        track = {
            "id": "t1-4",
            "sweater": 5,
            "number": "17",
            "observations": [{"at": 1.5}],
        }
        (row,) = evidence._clip_tracks({"id": "c-1", "tracks": [track]})
        self.assertEqual(row, ["c-1", "t1-4", 1.5, 1.5, 1, None, 5])

    def test_an_answer_keeps_numbers_and_known_words_only(self) -> None:
        tables: dict[str, list[list[object]]] = {part: [] for part in evidence.COLUMNS}
        read = {
            "side": "home",
            "metric": "Jane Doe",
            "number": 10**9,
            "kit": ["Jane", 2, True],
        }
        first = {
            "phase": "Jane Doe",
            "quality": float("nan"),
            "relevance": 80,
            "reads": [read, "Jane Doe"],
            "control": {"state": ["home", "Jane Doe"], "same": [False, "Jane"]},
        }
        evidence._answers(
            [{"clip": "c-1", "times": [0.0, 0.5], "first": first, "second": None}],
            tables,
        )
        self.assertNotIn("Jane", json.dumps(tables, allow_nan=False))
        self.assertEqual(
            tables["review"], [["c-1", 1, None, None, 80, None, None, None]]
        )
        self.assertEqual(tables["reads"][0][2:4], ["home", None])
        self.assertEqual([row[4] for row in tables["control"]], ["home", None])

    def test_a_path_keeps_its_span_and_no_number(self) -> None:
        def seen(serial: int, number: int, quality: int, color: int) -> list[int]:
            # The last value is the finder's kind.
            return [serial, 0, 0, 10, 10, 0, 0, number, quality, color, 3]

        rows = evidence._tracks(
            [
                (0, 1.0, [seen(1, -1, 1, 0), seen(2, -1, 1, 0)], False),
                (0, 1.1, [seen(1, 17, 2, 3), seen(2, -1, 1, 4)], False),
                (1, 1.1, [seen(1, -1, 1, 0)], False),
            ]
        )
        self.assertEqual(
            rows,
            [
                [0, 1, 1.0, 1.1, 2, 2, 3],
                [0, 2, 1.0, 1.1, 2, 1, 4],
                [1, 1, 1.1, 1.1, 1, 1, 0],
            ],
        )

    def test_a_path_of_a_place_alone_has_no_number_and_no_color(self) -> None:
        # A scrimmage or a scouted game is not followed for the replay map.
        rows = evidence._tracks([(0, 1.0, [[1, 40, 16, 10, 12]], False)])
        self.assertEqual(rows, [[0, 1, 1.0, 1.0, 1, 0, 0]])

    def test_files_stay_inside_both_limits(self) -> None:
        clips = [
            {
                "id": f"c-{i}",
                "angle": "rink",
                "start": 0,
                "end": 1,
                "at": 0.5,
                "tracks": [],
            }
            for i in range(60)
        ]
        with (
            TemporaryDirectory() as folder,
            patch.object(evidence, "BYTES", 400),
            patch.object(evidence, "FILES", 5),
        ):
            files = evidence._write(Path(folder) / "evidence", {}, [], clips, [], [])
            self.assertEqual(
                [f["name"] for f in files],
                [*(f"select-{i}" for i in range(4)), "cut-0"],
            )
            self.assertEqual(
                {f["name"] for f in files},
                {p.name for p in (Path(folder) / "evidence").iterdir()},
            )
            (cut,) = table((Path(folder) / "evidence" / "cut-0").read_bytes())
            self.assertEqual((cut["part"], cut["kept"]), ("select", 4))
            self.assertGreater(cut["files"], 5)
            for file in files:
                body = (Path(folder) / "evidence" / file["name"]).read_bytes()
                self.assertLessEqual(len(body), 400)
                table(body)
