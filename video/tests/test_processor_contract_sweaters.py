"""Private job links bind one sweater to one number for this session only."""

from __future__ import annotations

import json
import unittest
from pathlib import Path

from test_processor import EMPTY, FEED, request

from processor.contract import JobError, validate
from reviewer.contract import ReviewError
from vision.rinkmap import read


# The job the app's tests take from its runner, and the status it was sent on.
SHEETED = json.loads((Path(__file__).parents[2] / "test/fixtures/sheets/job.json").read_bytes())


class SweaterContractTests(unittest.TestCase):
    def test_the_job_the_app_sends_with_sheets_is_taken(self) -> None:
        job = dict(SHEETED["job"])
        # The server takes it off before the contract sees the job.
        job.pop("fetch")
        validate(job)
        self.assertEqual(len(job["sheets"]), 2)
        self.assertTrue(read(job["rink"]).go)
        # `test_processor` holds that the program says this in `/status`.
        self.assertLessEqual(SHEETED["status"].items(), EMPTY.items())

    def test_a_kept_map_comes_with_a_recording_and_has_an_end(self) -> None:
        job = {k: v for k, v in SHEETED["job"].items() if k != "fetch"}
        validate({**job, "rink": "not a map"})  # Whether it is one, only the search asks.
        sent = {k: v for k, v in job.items() if k != "recording"} | {"downloads": 0}
        for wrong in ({**job, "rink": "x" * 16385}, {**job, "rink": {}}, {**sent, "feeds": [FEED]}):
            with self.subTest(rink=str(wrong["rink"])[:9]), self.assertRaises(JobError) as no:
                validate(wrong)
            self.assertEqual(no.exception.code, "invalid_rink")

    def test_palette_is_optional_for_legacy_sessions_and_never_defaults(self) -> None:
        for kind in ("practice", "scrimmage"):
            self.assertFalse(validate(request(kind=kind, jerseyColors=None)).links)
            for color in range(1, 17):
                links = [
                    {"number": 0, "goalie": False, "color": color},
                    {"number": 99, "goalie": False},
                ]
                scope = validate(request(kind=kind, numbers=links, jerseyColors=None))
                self.assertTrue(scope.assigned(0, False, color))
                self.assertFalse(scope.assigned(0, True, color))
                self.assertFalse(scope.assigned(0, False))
                self.assertFalse(scope.assigned(99, False))
        goalie = {"number": 0, "goalie": True, "color": 16}
        self.assertTrue(
            validate(request(kind="practice", numbers=[goalie])).assigned(0, True, 16)
        )
        with self.assertRaisesRegex(JobError, "invalid_numbers"):
            validate(request(kind="scrimmage", numbers=[goalie]))

    def test_only_positive_palette_codes_and_no_additional_fields(self) -> None:
        link = {"number": 0, "goalie": False}
        color: object
        for color in (None, True, False, 0, -1, 17, 1.0, "1", [], {}):
            with (
                self.subTest(color=color),
                self.assertRaisesRegex(ReviewError, "invalid_numbers"),
            ):
                validate(request(kind="practice", numbers=[dict(link, color=color)]))
        colored = dict(link, color=8)
        for links in (
            [dict(colored, personId="local")],
            [dict(colored, name="local")],
            [colored, link],
            [link, colored],
            [colored, dict(colored)],
            [colored, dict(colored, goalie=True)],
        ):
            with self.subTest(links=links), self.assertRaisesRegex(JobError, "invalid_numbers"):
                validate(request(kind="practice", numbers=links))

    def test_roles_are_per_sweater_and_number_and_all_links_count(self) -> None:
        dark = {"number": 0, "goalie": False, "color": 9}
        light = dict(dark, color=1, goalie=True)
        for links in ([dark, light], [light, dark]):
            scope = validate(request(kind="practice", numbers=links))
            self.assertTrue(scope.assigned(0, True, 1))
            self.assertTrue(scope.assigned(0, False, 9))
            self.assertFalse(scope.assigned(0, False, 1))
            self.assertFalse(scope.assigned(0, True, 9))
            self.assertFalse(scope.assigned(0, False, 2))
            with self.assertRaisesRegex(JobError, "invalid_numbers"):
                validate(request(kind="scrimmage", numbers=links))
        many = [dict(dark, number=i // 2, color=1 + i % 2) for i in range(51)]
        validate(request(kind="scrimmage", numbers=many[:50]))
        with self.assertRaisesRegex(JobError, "invalid_numbers"):
            validate(request(kind="scrimmage", numbers=many))

    def test_games_keep_side_kits_and_scouts_never_accept_links(self) -> None:
        link = {"number": 0, "goalie": False}
        for kind in ("game", "playoff"):
            self.assertTrue(validate(request(kind=kind, numbers=[link])).assigned(0, False))
            with self.assertRaisesRegex(ReviewError, "invalid_numbers"):
                validate(request(kind=kind, numbers=[dict(link, color=1)]))
            for level in ("medium", "deep"):
                with self.assertRaisesRegex(JobError, "invalid_numbers"):
                    validate(request(kind=kind, level=level, numbers=[link]))

    def test_two_whole_sheets_of_numbers_or_none(self) -> None:
        one = {"skaters": [4, 8, 99], "goalies": [30]}
        for sheets in (
            [one, one],
            [one, {"skaters": [], "goalies": []}],
            [one, {"skaters": [0] * 30, "goalies": [1] * 4}],
        ):
            validate(request(kind="game", sheets=sheets))
        for sheets in (
            None,
            {},
            [],
            [one],
            [one, one, one],
            [one, None],
            [one, {"skaters": [4]}],
            [one, dict(one, name="local")],
            [one, dict(one, skaters=[0] * 31)],
            [one, dict(one, goalies=[1] * 5)],
            [one, dict(one, skaters=[100])],
            [one, dict(one, skaters=["4"])],
            [one, dict(one, goalies=30)],
        ):
            with self.subTest(sheets=sheets), self.assertRaisesRegex(JobError, "invalid_sheets"):
                validate(request(kind="game", sheets=sheets))
