"""The page's script, run by node on stand-ins: which answer goes to which item."""

from __future__ import annotations

import json
import subprocess
import unittest
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent
DOTS = "3"


def press(*keys: str) -> Any:
    """Three pictures to put dots on. The second cannot be read."""
    page = HERE.parent / "page.html"
    ran = subprocess.run(
        ["node", str(HERE / "page.mjs"), str(page), json.dumps([DOTS, *keys])],
        capture_output=True,
        text=True,
        timeout=60,
        check=True,
    )
    return json.loads(ran.stdout)


class PageTest(unittest.TestCase):
    def test_no_answer_goes_to_a_picture_that_is_not_drawn(self) -> None:
        got = press("click", "Enter", "click", "Enter", "n")
        self.assertEqual(got["steps"][1]["drawn"], ["good"])
        self.assertEqual(got["steps"][2]["drawn"], [])
        self.assertEqual([item for item, _ in got["sent"]], ["good"])

    def test_empty_ice_and_an_unreadable_picture_have_an_answer(self) -> None:
        got = press("n", "x", "x")
        self.assertEqual(
            got["sent"], [["good", {"dots": []}], ["bad", {"dots": None}], ["last", {"dots": None}]]
        )


if __name__ == "__main__":
    unittest.main()
