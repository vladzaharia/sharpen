"""A camera that restarts leaves a hole in its half hour. Drawn film only, and no network."""

from __future__ import annotations

import json
import shutil
import subprocess
import tempfile
import unittest
from datetime import UTC, timedelta
from pathlib import Path
from unittest.mock import patch

from livebarn import Block, LiveBarn, LiveBarnError, plan_blocks
from livebarn.catalog import Location, select
from livebarn.planning import EPOCH, HALF_HOUR, milliseconds
from processor.cut import cut as piece_cut
from vision.paths import ContactPoint
from vision.replay_tracker import Segment

SHEET = Location(1, 12, "America/Los_Angeles")
HALF = milliseconds("2026-12-06T22:00:00")
HOLE_FROM = milliseconds("2026-12-06T22:17:51.249")
HOLE_TO = milliseconds("2026-12-06T22:18:09.989")
FIRST = milliseconds("2026-12-06T21:59:54.892")
# As LiveBarn listed them for one game, after a regular half hour before.
LISTED = [
    ("2026-12-06T20:59:54.900", 1800.0),
    ("2026-12-06T21:29:54.892", 1800.0),
    ("2026-12-06T21:59:54.892", 1076.357),
    ("2026-12-06T22:18:09.989", 706.0),
    ("2026-12-06T22:29:55.989", 1800.0),
]
GAME = ("2026-12-06T21:05:00", "2026-12-06T22:20:00")


def rows(listed):
    return [
        {
            "beginDate": start,
            "duration": round(seconds * 1000),
            "feedModeId": 4,
            "url": f"https://playback.invalid/amlst:asset-{number}",
        }
        for number, (start, seconds) in enumerate(listed)
    ]


def stamp(ms: int) -> str:
    local = EPOCH.astimezone(UTC) + timedelta(milliseconds=ms)
    return local.isoformat(timespec="milliseconds")


class Selected(unittest.TestCase):
    def pick(self, listed, game=GAME):
        return select(rows(listed), SHEET, 4, plan_blocks(*game))

    def test_the_half_hour_of_the_restart_is_two_recordings(self):
        media = self.pick(LISTED)
        self.assertEqual([len(item.parts) for item in media], [1, 1, 2])
        self.assertEqual(media[2].block.start_ms, FIRST)
        self.assertEqual(media[2].block.end_ms, HOLE_TO + 706_000)
        self.assertEqual([block.start_ms for block, _ in media[2].parts], [FIRST, HOLE_TO])

    def test_a_half_hour_is_bought_whole_also_when_one_part_is_asked_for(self):
        media = self.pick(LISTED, ("2026-12-06T22:19:00", "2026-12-06T22:20:00"))
        self.assertEqual([len(item.parts) for item in media], [2])

    def test_evenings_without_a_hole_are_one_recording_for_each_half_hour(self):
        listed = [LISTED[0], LISTED[1], ("2026-12-06T21:59:54.892", 1800.0)]
        media = self.pick(listed)
        self.assertEqual([item.parts[0][0] for item in media], [
            Block(i.block.start_ms, i.block.end_ms, 0, i.block.end_ms - i.block.start_ms)
            for i in media
        ])  # fmt: skip
        self.assertTrue(all(len(item.parts) == 1 for item in media))

    def test_a_long_hole_or_one_over_a_full_half_hour_stays_incomplete(self):
        for listed in (
            # 61 seconds.
            [*LISTED[:3], ("2026-12-06T22:18:52.249", 663.0), LISTED[4]],
            # From before 22:00 until after it.
            [LISTED[0], ("2026-12-06T21:29:54.892", 1780.0), ("2026-12-06T22:00:10", 1785.0)],
        ):
            with self.assertRaisesRegex(LiveBarnError, "incomplete"):
                self.pick(listed)

    def test_at_most_three_parts_and_never_parts_that_could_cost_more(self):
        start = [LISTED[0], LISTED[1], ("2026-12-06T21:59:54.892", 600.0)]
        three = [*start, ("2026-12-06T22:10:10", 400.0), ("2026-12-06T22:17:00", 775.0)]
        self.assertEqual(len(self.pick(three)[2].parts), 3)
        four = [*start, ("2026-12-06T22:10:10", 390.0), ("2026-12-06T22:17:00", 290.0),
                ("2026-12-06T22:22:00", 475.0)]  # fmt: skip
        with self.assertRaisesRegex(LiveBarnError, "incomplete"):
            self.pick(four)
        # 18:30 and 12:30 may be charged as 19 and 13 minutes.
        dear = [LISTED[0], LISTED[1], ("2026-12-06T21:59:54.892", 1110.0),
                ("2026-12-06T22:18:40", 750.0)]  # fmt: skip
        with self.assertRaisesRegex(LiveBarnError, "unsupported"):
            self.pick(dear)


class Barn:
    """LiveBarn's answers, with drawn recordings."""

    def __init__(self, films, debits, fail_at=None):
        self.films, self.debits, self.fail_at = films, iter(debits), fail_at
        self.used = 0
        self.charges = 0

    def api(self, path, charge=False):
        if path == "/staticdata/venues":
            sheet = {"name": "North", "id": 12, "venueId": 1}
            zone = {"name": "America/Los_Angeles"}
            return [{"name": "Arena", "id": 1, "zoneIds": zone, "surfaces": [sheet]}]
        if path == "/user/getAccount":
            plan = {"name": "Premium Monthly", "minutes": 30}
            return {"downloadProfileType": plan, "downloadProfile": {"used": self.used}}
        if charge:
            self.charges += 1
            if self.charges == self.fail_at:
                raise LiveBarnError("unavailable")
            self.used += next(self.debits)
            return {}
        return rows(LISTED[2:4])

    def link(self, path):
        return path

    def save(self, link, file, _most, _limits):
        data = self.films[int(link.split("asset-")[1].split("/")[0])]
        file.write(data)
        file.flush()
        return len(data), str(hash(data))


def pictures(path: Path) -> list[float]:
    said = subprocess.run(
        ["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
         "packet=pts_time", "-of", "json", str(path)],
        check=True, stdout=subprocess.PIPE,
    ).stdout  # fmt: skip
    return sorted(float(row["pts_time"]) for row in json.loads(said)["packets"])


@unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "ffmpeg is missing")
class Bought(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        root = Path(tempfile.mkdtemp())
        cls.addClassCleanup(shutil.rmtree, root)
        cls.films = []
        for number, (colour, seconds) in enumerate((("red", 1076.357), ("blue", 706))):
            path = root / f"{number}.mp4"
            subprocess.run(
                ["ffmpeg", "-nostdin", "-v", "error", "-f", "lavfi", "-i",
                 f"color={colour}:s=64x64:r=10:d={seconds}", "-c:v", "libx264", "-g", "10",
                 "-pix_fmt", "yuv420p", str(path)],
                check=True,
            )  # fmt: skip
            cls.films.append(path.read_bytes())

    def buy(self, barn):
        folder = Path(self.enterContext(tempfile.TemporaryDirectory()))
        with patch("livebarn.client.Transport", return_value=barn):
            client = LiveBarn(None)
        quote = client.quote(
            "Arena", "North", HALF + 30_000, HALF + HALF_HOUR - 30_000, view="pano"
        )
        self.told = []
        with patch("livebarn.client.sleep"):
            files = client.download(quote, folder, max_minutes=30, charged=self.told.append)
        return client, files, folder

    def test_one_file_with_the_hole_in_it_and_thirty_minutes_in_all(self):
        client, (film,), _ = self.buy(Barn(self.films, [18, 12]))
        self.assertEqual((client.charged_minutes, film.charged_minutes, self.told), (30, 30, [30]))
        self.assertEqual([path.name for path in film.path.parent.iterdir()], ["1.mp4"])
        at = pictures(film.path)
        later = (HOLE_TO - FIRST) / 1000
        # Nothing lies in the hole, and what comes after it is where it was in the day.
        self.assertFalse([t for t in at if (HOLE_FROM - FIRST) / 1000 + 0.1 < t < later - 0.001])
        self.assertAlmostEqual(min(t for t in at if t > 1080), later, delta=0.002)
        self.assertAlmostEqual(at[-1], later + 705.9, delta=0.002)

        game_end = milliseconds("2026-12-06T22:20:00")
        part = Block(
            film.block.start_ms, film.block.end_ms, 5108, game_end - film.block.start_ms
        )
        piece = film.path.parent / "piece.mp4"
        piece_cut(film.path, part, piece)
        kept = pictures(piece)
        # A picture of the game's own time is as far from the start as it was.
        self.assertAlmostEqual(min(t for t in kept if t > 1080) - kept[0], later - 6.0, delta=0.11)

    def test_a_stop_between_the_parts_leaves_what_was_charged_and_no_file(self):
        with self.assertRaises(LiveBarnError) as caught:
            self.buy(Barn(self.films, [18], fail_at=2))
        self.assertEqual((caught.exception.charged_minutes, caught.exception.uncertain), (18, True))
        self.assertEqual(self.told, [])


class Followed(unittest.TestCase):
    def test_a_path_ends_at_the_hole_and_begins_again(self):
        seen = []
        segment = Segment(0, (3840, 1920), lambda *row: seen.append(row))
        later = (HOLE_TO - HOLE_FROM) / 1000
        for i in range(20):
            point = ContactPoint(
                i, (500, 820, 60, 120), 0.99, True, (0.2, 0.4, 0.6), (0.4, 0.5, 0.6, 0.3), None
            )
            segment.add(i / 5 + (later if i >= 10 else 0), False, [point])
        segment.finish()
        self.assertEqual([i for i, (*_, cut) in enumerate(seen) if cut], [10])
        ids = [{row[0] for row in drawn} for _, _, drawn, _ in seen]
        self.assertFalse(set().union(*ids[:10]) & set().union(*ids[10:]))


if __name__ == "__main__":
    unittest.main()
