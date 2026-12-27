"""The head's figure of the puck, and the drawn game the player's layers are tested on."""

from __future__ import annotations

import json
import unittest
from typing import Any

import player_layers_made_up as drawn
from vision.record.steady import puck_figure

# The same drawn sheet, with every part as made.
HEAD: Any = drawn.made_up()[0]


def figure(*runs: tuple[int, int], clock: Any = None, ice: tuple[int, int] = (0, 100)) -> Any:
    """Runs of the puck there, by first moment and length. Somebody is on the ice for `ice`."""
    start, size = ice
    places = {0: [{"id": 1, "from": start, "how": "s" * size}]}
    puck = {
        0: {
            "runs": [
                {
                    "from": first,
                    "x": [1000] + [0] * (n - 1),
                    "y": [400] + [0] * (n - 1),
                    "how": "s" * n,
                    "sure": [90] * n,
                    "speed": [None] * n,
                    "free": [0] * n,
                }
                for first, n in runs
            ],
            "who": [],
            "bends": [],
        }
    }
    return puck_figure(HEAD, {"places": places, "paths": {0: []}, "puck": puck}, clock)


class Figure(unittest.TestCase):
    def test_steady_is_half_of_play_in_pieces_that_last(self) -> None:
        self.assertEqual(figure((0, 50)), {"there": 0.5, "steady": True})
        self.assertEqual(figure((0, 49)), {"there": 0.49, "steady": False})

    def test_half_of_the_pieces_last_two_seconds(self) -> None:
        self.assertEqual(figure((0, 20), (30, 19), (60, 19))["steady"], False)
        self.assertEqual(figure((0, 20), (30, 20), (60, 19))["steady"], True)

    def test_play_is_the_clocks_without_its_stoppages(self) -> None:
        clock = {
            "periods": [{"from": 0, "to": 99, "left": "a"}],
            "stops": [{"from": 50, "to": 99, "dot": None, "why": None, "sure": 80}],
        }
        self.assertEqual(figure((0, 25), (60, 30), clock=clock)["there"], 0.5)

    def test_without_a_clock_it_is_the_time_anybody_is_on_the_ice(self) -> None:
        self.assertEqual(figure((0, 25), (60, 30), ice=(0, 50))["there"], 0.5)
        empty = {"periods": [], "stops": []}
        self.assertEqual(figure((0, 25), clock=empty, ice=(0, 50))["there"], 0.5)

    def test_without_play_nothing_is_said(self) -> None:
        self.assertIsNone(figure((0, 25), ice=(0, 0)))


class Drawn(unittest.TestCase):
    def test_the_committed_file_is_the_scripts(self) -> None:
        self.assertEqual(json.loads(drawn.FILE.read_text()), json.loads(json.dumps(drawn.game())))


if __name__ == "__main__":
    unittest.main()
