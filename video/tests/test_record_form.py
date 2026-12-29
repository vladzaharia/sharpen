"""The form of a game's record: good files pass, everything else is refused."""

import base64
import json
import re
import tempfile
import unittest
import zlib
from pathlib import Path

import record_made_up
from vision.record import form
from vision.record.form import (
    HEAD_BYTES,
    MAX_OF,
    PARTS,
    _json,
    check_head,
    check_part,
    made,
    pack,
    read_maps,
    record_file,
    unpack,
)

FOLDER = record_made_up.FOLDER


def as_it_lies(data: bytes):
    """head.json as a file: its size first, as the page reads it."""
    if len(data) > HEAD_BYTES:
        raise ValueError
    return check_head(_json(data))


def plain(data: str):
    """What is in a file, as far as it goes: packing may differ, content not."""
    stream = zlib.decompressobj(31)
    try:
        return stream.decompress(base64.b64decode(data))
    except zlib.error:
        return data


def opened(value):
    if isinstance(value, dict):
        return {k: opened(v) for k, v in value.items()}
    if isinstance(value, list):
        return [opened(v) for v in value]
    return plain(value) if isinstance(value, str) and value.startswith("H4sI") else value


class FormTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.head, cls.parts = record_made_up.made_up()
        cls.cases = json.loads((FOLDER / "cases.json").read_text())

    def test_the_committed_files_are_the_scripts(self):
        for name, value in record_made_up.files().items():
            with self.subTest(name):
                old = opened(json.loads((FOLDER / name).read_text()))
                new = opened(json.loads(json.dumps(value)))
                # A cut file ends where its packing happened to be.
                for one in (old, new):
                    if name == "cases.json":
                        one["files"] = [f for f in one["files"] if f["name"] != "a cut file"]
                self.assertTrue(old == new, f"run record_made_up.py: {name} is old")

    def test_heads(self):
        for case in self.cases["heads"]:
            with self.subTest(case["name"]):
                if case["good"]:
                    as_it_lies(case["text"].encode())
                else:
                    with self.assertRaises(ValueError):
                        as_it_lies(case["text"].encode())

    def test_a_sides_true_color_is_a_hex_beside_a_known_code(self):
        head = {**self.head, "sides": {"a": 14, "b": 11}}
        for kits in ({}, {"a": "#72b2d5", "b": "#6a4d99"}):
            self.assertEqual(check_head({**head, "kits": kits})["kits"], kits)
        wrong = [None, {"c": "#72b2d5"}, {"a": "#72B2D5"}, {"a": "#72b2d"}, {"a": 14}]
        for kits in wrong:
            with self.assertRaises(ValueError):
                check_head({**head, "kits": kits})
        with self.assertRaises(ValueError):
            check_head({**head, "sides": {"a": None, "b": None}, "kits": {"a": "#72b2d5"}})

    def test_the_head_may_say_whether_the_graphics_form_ran(self):
        for forms in ({"numbers": True}, {"numbers": False}):
            self.assertEqual(check_head({**self.head, "forms": forms})["forms"], forms)
        for forms in ({"puck-judge": True}, {"numbers": 1}, {}, None):
            with self.assertRaises(ValueError):
                check_head({**self.head, "forms": forms})

    def test_files(self):
        for case in self.cases["files"]:
            with self.subTest(f"{case['part']}: {case['name']}"):
                data = base64.b64decode(case["gz"])
                if case["good"]:
                    unpack(case["part"], data, self.head)
                else:
                    with self.assertRaises(ValueError):
                        unpack(case["part"], data, self.head)

    def test_a_part_s_number_counts_its_raises(self):
        listed = json.loads((Path(__file__).parents[1] / "record-versions.json").read_text())
        parts = ("places", "puck", "answers", "skeletons")
        self.assertEqual(form.versions_now(), {name: len(listed[name]) for name in parts})

    def test_the_made_up_record_passes(self):
        self.assertEqual(check_head(self.head), self.head)
        for name, minutes in self.parts.items():
            for value in minutes.values():
                self.assertEqual(unpack(name, pack(value), self.head), value)

    def test_packed_size_comes_before_content(self):
        for name, part in PARTS.items():
            with self.assertRaises(ValueError):
                unpack(name, bytes(part.packed + 1), self.head)

    def test_paths_of_a_game(self):
        rows = [[n + 1, "skater", 90, None, 0, 0, 1] for n in range(20_001)]
        check_part("paths", rows[:-1], self.head)
        with self.assertRaises(ValueError):
            check_part("paths", rows, self.head)

    def test_scoreboards(self):
        cases = json.loads((FOLDER / "scoreboard.json").read_text())
        places = self.head["parts"]["places"] | {"files": cases["seconds"] // 60}
        head = {**self.head, "seconds": cases["seconds"], "parts": {"places": places}}
        for name in ("known", "none"):
            check_part("scoreboard", cases[name], head)
        for case in cases["bad"]:
            with self.subTest(case["name"]), self.assertRaises(ValueError):
                check_part("scoreboard", cases["known"] | case["with"], head)

    def test_a_part_nobody_knows_is_not_read(self):
        for name in ("facing", "joins", "../places", ""):
            with self.assertRaises(ValueError):
                check_part(name, [], self.head)

    def test_a_files_place_is_built_from_checked_words(self):
        make = "0123456789ab"
        self.assertEqual(record_file("places", make, 239, 240), f"places-{make}/239.gz")
        self.assertEqual(record_file("plays", make, 0, 1), f"plays-{make}/0.gz")
        for wrong in (
            ("../places", make, 0, 2),
            ("facing", make, 0, 2),
            ("places", "../../../../", 0, 2),
            ("places", make.upper(), 0, 2),
            ("places", make + "\n", 0, 2),
            ("places", make, 2, 2),
            ("places", make, -1, 2),
            ("places", make, "0", 2),
            ("places", make, True, 2),
            ("places", make, 0, 241),
            ("plays", make, 1, 2),
        ):
            with self.subTest(wrong), self.assertRaises(ValueError):
                record_file(*wrong)

    def test_a_make_hangs_on_what_it_was_made_of(self):
        places = made({"code": "one", "map": "two"}, {}, 2)
        self.assertEqual(places, made({"map": "two", "code": "one"}, {}, 2))
        self.assertNotEqual(places["make"], made({"code": "one"}, {}, 2)["make"])
        self.assertRegex(places["make"], r"\A[0-9a-f]{12}\Z")
        with self.assertRaises(ValueError):
            made({"code": "a free sentence"}, {}, 2)


class MapsTest(unittest.TestCase):
    def read(self, index, *files):
        with tempfile.TemporaryDirectory() as name:
            for n, value in enumerate(files):
                if value is not None:
                    (Path(name) / f"{n}.json").write_text(value)
            return read_maps(index, Path(name))

    def test_looks_in_seconds_of_the_game(self):
        spots = [[100, 200, 3, None]]
        looks = self.read(
            {"parts": [{"start": 0}, {"start": 60}]},
            json.dumps([[0, 0, 1, 0, spots], [0, 0, 1, 0, None]]),
            json.dumps([[0, 0, 1, 0, spots, 250_000]]),
        )
        self.assertEqual(looks, [(0, spots), (0.2, None), (60.25, spots)])

    def test_a_flat_part_may_have_no_map(self):
        self.assertEqual(self.read({"parts": [{"start": 0, "plain": True}]}), [])
        with self.assertRaises(OSError):
            self.read({"parts": [{"start": 0}]})

    def test_nonsense_is_refused(self):
        for text in ("{}", "[1]", "[[1,2]]", "[[0,0,1,0,7]]", "[", " " * (512 * 1024 + 1)):
            with self.subTest(text[:12]), self.assertRaises(ValueError):
                self.read({"parts": [{"start": 0}]}, text)


class LimitTests(unittest.TestCase):
    def test_both_sides_name_as_many_versions(self) -> None:
        source = Path(__file__).parents[2] / "src/team/coaching/record/form.ts"
        found = re.search(r"const maxOf = (\d+);", source.read_text())
        assert found
        self.assertEqual(int(found[1]), MAX_OF)
        self.assertEqual(MAX_OF, 16)
        of = {f"k{i}": "v" for i in range(MAX_OF)}
        self.assertEqual(len(made(of, {}, 1)["of"]), 16)
        with self.assertRaises(ValueError):
            made({**of, "more": "v"}, {}, 1)


if __name__ == "__main__":
    unittest.main()
