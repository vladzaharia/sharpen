"""Bodies in a game's record: the good file passes, the broken ones do not."""

import base64
import json
import math
import unittest
from unittest import mock

import record_made_up_body
from vision.record import body
from vision.record.form import PARTS, check_head, check_parts, pack, unpack
from vision.record.judge import GameRecord, open_record

FOLDER = record_made_up_body.FOLDER


class BodyTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.fixture = json.loads((FOLDER / "body.json").read_text())
        record = json.loads((FOLDER / "made-up.json").read_text())
        cls.head = cls.fixture["head"]
        cls.others = {
            name: {0: unpack(name, base64.b64decode(record["files"][name]["0"]), cls.head)}
            for name in ("places", "paths")
        }
        cls.good = unpack("body", base64.b64decode(cls.fixture["good"]), cls.head)

    def beside(self, value, **others):
        return check_parts(self.others | others | {"body": {0: value}}, self.head)

    def test_the_good_file_passes(self):
        check_head(self.head)
        self.beside(self.good)
        self.assertEqual([row["id"] for row in self.good["rows"]], [1, 2, 5, 7])

    def test_a_mark_may_stand_still_with_nothing_claimed(self):
        value = json.loads(json.dumps(self.good))
        row = value["rows"][0]
        # The right skate and the head, at the second moment.
        for mark, lists in ((14, row["skates"][:2]), (16, row["head"])):
            self.assertNotEqual(row["how"][mark][1], "-")
            for one in lists:
                one[2] += one[1]
                one[1] = 0
            row["sure"][mark] = row["sure"][mark][0] + "0" + row["sure"][mark][2:]
        self.beside(unpack("body", pack(value), self.head))

    def test_the_broken_files_are_refused(self):
        cases = self.fixture["bad"]
        self.assertEqual(len({case["name"] for case in cases}), 42)
        for case in cases:
            with self.subTest(case["name"]):
                data = base64.b64decode(case["gz"])
                if case.get("fit"):
                    value = unpack("body", data, self.head)
                    with self.assertRaises(ValueError):
                        self.beside(value)
                else:
                    with self.assertRaises(ValueError):
                        unpack("body", data, self.head)

    def test_a_path_of_kind_other_has_no_body(self):
        rows = [[r[0], "other" if r[0] == 2 else r[1], *r[2:]] for r in self.others["paths"][0]]
        with self.assertRaises(ValueError):
            self.beside(self.good, paths={0: rows})

    def test_nothing_fits_without_its_paths_and_places(self):
        for name in ("places", "paths"):
            with self.subTest(name), self.assertRaises(ValueError):
                check_parts(
                    {k: v for k, v in self.others.items() if k != name} | {"body": {0: self.good}},
                    self.head,
                )

    def test_a_head_names_what_its_bodies_fit(self):
        for name in ("places", "paths"):
            head = json.loads(json.dumps(self.head))
            del head["parts"]["body"]["from"][name]
            with self.subTest(name), self.assertRaises(ValueError):
                check_head(head)

    def test_only_a_drawing_opens_bodies(self):
        for opener in (open_record, GameRecord):
            with self.subTest(opener.__name__), self.assertRaisesRegex(ValueError, "drawing"):
                opener(self.head, self.others | {"body": {0: self.good}})
        self.assertTrue(PARTS["body"].drawing)
        self.assertEqual([name for name, part in PARTS.items() if part.drawing], ["body"])
        open_record(self.head, {"places": self.others["places"]})

    def test_another_version_is_one_line(self):
        later = {**self.good, "v": 2}
        with self.assertRaises(ValueError):
            unpack("body", pack(later), self.head)
        with mock.patch.dict(body.BODIES, {2: body.BODIES[1]}):
            self.assertEqual(unpack("body", pack(later), self.head), later)

    def test_the_one_usual_size(self):
        self.assertEqual([list(bone) for bone in body.USUAL], self.fixture["usual"])
        self.assertEqual(body.STICKS, self.fixture["sticks"])
        drawn = {tuple(sorted(bone[:2])) for bone in body.USUAL}
        self.assertLessEqual(
            {tuple(sorted(line)) for line in body.LINES} - drawn, {(2, 10), (3, 11)}
        )
        self.assertTrue(all(math.isfinite(length) and length > 0 for _, _, length in body.USUAL))


if __name__ == "__main__":
    unittest.main()
