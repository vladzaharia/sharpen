"""What was counted in a game: the size of its file, and the one list."""

import base64
import json
import unittest

import record_made_up
from vision.record.form import PARTS, read_stats, unpack


def longer(file: bytes, size: int) -> bytes:
    """The same file with a name of `size` more bytes in its header."""
    return file[:3] + b"\x08" + file[4:10] + b"a" * (size - 1) + b"\0" + file[10:]


class TallyFormTest(unittest.TestCase):
    def test_512_kb_as_it_is_sent_and_not_a_byte_more(self):
        head, parts = record_made_up.made_up()
        made = json.loads((record_made_up.FOLDER / "made-up.json").read_text())
        file = base64.b64decode(made["files"]["tally"]["0"])
        room = PARTS["tally"].packed - len(file)
        self.assertEqual(PARTS["tally"].packed, 512 * 1024)
        self.assertEqual(unpack("tally", longer(file, room), head), parts["tally"][0])
        with self.assertRaises(ValueError):
            unpack("tally", longer(file, room + 1), head)

    def test_the_list_names_everything_once(self):
        found = read_stats()
        ids = [one["id"] for one in found["stats"]]
        keys = [one["key"] for one in found["sums"]]
        self.assertEqual(len(ids), len(set(ids)))
        self.assertEqual(len(keys), len(set(keys)))
        for one in found["stats"]:
            self.assertLessEqual(set(one["sums"]), set(keys), one["id"])
            self.assertLessEqual(set(one["needs"]), set(PARTS), one["id"])


if __name__ == "__main__":
    unittest.main()
