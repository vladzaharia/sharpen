"""A camera that restarts leaves a hole in its half hour. Drawn film only, and no network."""

from __future__ import annotations

import json
import shutil
import subprocess
import tempfile
import unittest
from datetime import UTC, timedelta
from itertools import count
from pathlib import Path
from typing import ClassVar
from unittest.mock import MagicMock, patch

from livebarn import Block, Limits, LiveBarn, LiveBarnError, plan_blocks
from livebarn.catalog import Location, select
from livebarn.planning import EPOCH, HALF_HOUR, middle_of, milliseconds
from processor.contract import JobError
from processor.cut import cut as piece_cut
from processor.media import _HANDED_APART, Usage, _authorize, _parted, _placed, _trim
from vision.paths import ContactPoint
from vision.replay_tracker import Segment

SHEET = Location(1, 12, "America/Los_Angeles")
HALF = milliseconds("2026-12-06T22:00:00")
HOLE_FROM = milliseconds("2026-12-06T22:17:51.249")
HOLE_TO = milliseconds("2026-12-06T22:18:09.989")
FIRST = milliseconds("2026-12-06T21:59:54.892")
MIDDLE = middle_of(HALF)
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

    def __init__(self, films, debits, fail_at=None, lose=(), listed=LISTED[2:4]):
        self.films, self.debits, self.fail_at = films, iter(debits), fail_at
        # The connection breaks at these asks: ("account", 5) is the fifth read of the balance.
        self.lose, self.asked, self.listed = set(lose), {"account": 0, "link": 0}, listed
        self.used = 0
        self.charges = 0

    def api(self, path, charge=False):
        if path == "/staticdata/venues":
            sheet = {"name": "North", "id": 12, "venueId": 1}
            zone = {"name": "America/Los_Angeles"}
            return [{"name": "Arena", "id": 1, "zoneIds": zone, "surfaces": [sheet]}]
        if path == "/user/getAccount":
            self._ask("account")
            plan = {"name": "Premium Monthly", "minutes": 60}
            return {"downloadProfileType": plan, "downloadProfile": {"used": self.used}}
        if charge:
            self.charges += 1
            if self.charges == self.fail_at:
                raise LiveBarnError("unavailable")
            self.used += next(self.debits)
            return {}
        return rows(self.listed)

    def _ask(self, what):
        self.asked[what] += 1
        if (what, self.asked[what]) in self.lose:
            raise LiveBarnError("unavailable")

    def link(self, path):
        self._ask("link")
        return path

    def save(self, link, file, _most, _limits):
        data = self.films[int(link.split("asset-")[1].split("/")[0])]
        file.write(data)
        file.flush()
        return len(data), str(hash(data))


def drawn(root: Path, colour: str, seconds: float, scale: int = 0, rate: int = 10) -> bytes:
    path = root / f"{colour}-{seconds}-{scale}.mp4"
    clock = ["-video_track_timescale", str(scale)] if scale else []
    subprocess.run(
        ["ffmpeg", "-nostdin", "-v", "error", "-f", "lavfi", "-i",
         f"color={colour}:s=64x64:r={rate}:d={seconds}", "-c:v", "libx264", "-g", "10",
         "-pix_fmt", "yuv420p", *clock, str(path)],
        check=True,
    )  # fmt: skip
    return path.read_bytes()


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
        cls.films = [drawn(root, "red", 1076.357), drawn(root, "blue", 706)]
        cls.finer = drawn(root, "blue", 706, 90000)

    def buy(self, barn, game=MIDDLE, limits=None, **how):
        folder = Path(self.enterContext(tempfile.TemporaryDirectory()))
        with patch("livebarn.client.Transport", return_value=barn):
            client = LiveBarn(None, limits=limits or Limits())
        quote = client.quote("Arena", "North", *game, view="pano")
        self.told = []
        with patch("livebarn.client.sleep"):
            files = client.download(
                quote, folder, max_minutes=30, charged=self.told.append, **how
            )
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
        error = caught.exception
        self.assertEqual((error.charged_minutes, error.uncertain), (18, True))
        self.assertEqual(self.told, [])
        # The job counts the half hour, keeps its hold and says what stopped it.
        usage = Usage()
        usage.debited(18, 1, True, error.parted)
        self.assertEqual((usage.downloads, usage.buying, usage.committed), (1, True, True))

    def test_every_part_may_be_rounded_down_or_up_and_no_further(self):
        for debits in ([17, 11], [18, 12]):
            _, files, _ = self.buy(Barn(self.films, debits))
            usage = Usage()
            usage.debited(sum(debits), 1, parted=_parted(files))
            self.assertEqual((usage.downloads, files[0].charged_minutes), (1, sum(debits)))
        for debits in ([16], [19], [17, 10], [18, 13]):
            with self.assertRaisesRegex(LiveBarnError, "charge_unconfirmed"):
                self.buy(Barn(self.films, debits))
        # A half hour in one recording is counted as before.
        with self.assertRaisesRegex(JobError, "charge_unconfirmed"):
            Usage().debited(28, 1)

    def test_a_cut_never_has_an_edge_in_the_hole(self):
        for game, since, until in (
            ((HALF + 30_000, HOLE_FROM + 14_000), HALF + 30_000, HOLE_FROM),
            ((HOLE_FROM + 9_000, HALF + HALF_HOUR - 30_000), HOLE_TO, HALF + HALF_HOUR - 30_000),
        ):
            with self.subTest(until=until):
                _, (film,), _ = self.buy(Barn(self.films, [18, 12]), game)
                part = film.filmed(film.block)
                self.assertAlmostEqual(FIRST + part.trim_start_ms, since, delta=1)
                self.assertAlmostEqual(FIRST + part.trim_end_ms, until, delta=1)
                wanted = (part.trim_end_ms - part.trim_start_ms) / 1000
                asked = film.filmed(
                    Block(
                        film.block.start_ms,
                        film.block.end_ms,
                        game[0] - film.block.start_ms,
                        game[1] - film.block.start_ms,
                    )
                )
                self.assertEqual(asked, part)
                _, length = piece_cut(film.path, asked, film.path.parent / "piece.mp4")
                self.assertAlmostEqual(length, wanted, delta=1.2)
                whole = film.path.parent / "job.mp4"
                _trim(film, whole, game[0], 1 << 30, pano=False)
                at = pictures(whole)
                self.assertAlmostEqual(at[-1] - at[0], wanted, delta=0.3)

    def test_a_game_that_starts_in_the_hole_is_placed_where_its_film_is(self):
        # A container that is lost is given these times back, beside the film cut there.
        game = (HOLE_FROM + 9_000, HALF + HALF_HOUR - 30_000)
        with patch("livebarn.client.Transport", return_value=Barn(self.films, [18, 12])):
            client = LiveBarn(None)
        quote = client.quote("Arena", "North", *game, view="pano")
        folder = Path(self.enterContext(tempfile.TemporaryDirectory()))
        (film,) = client.download(quote, folder, max_minutes=30)
        record = _trim(film, folder / "job.mp4", game[0], 1 << 30, pano=False)
        (row,) = _placed(quote, game[0])
        self.assertAlmostEqual(row["offset"], record["offset"], delta=_HANDED_APART)
        at = pictures(folder / "job.mp4")
        self.assertAlmostEqual(row["seconds"], at[-1] - at[0], delta=_HANDED_APART)

    def test_a_lost_connection_between_the_parts_is_tried_again(self):
        for lose in (("account", 5), ("link", 4)):
            with self.subTest(lose=lose), patch("livebarn.client.monotonic", count(0, 100).__next__):
                barn = Barn(self.films, [18, 12], lose=[lose])
                client, _, _ = self.buy(barn, limits=Limits(waits=(1,)))
                self.assertEqual((client.charged_minutes, barn.charges), (30, 2))

    def test_a_review_asks_again_between_the_parts_too(self):
        barn = Barn(self.films, [18, 12], lose=[("account", 5)])
        job = {
            "recording": {"view": "pano", "venue": "Arena", "surface": "North"},
            "startsAt": MIDDLE[0] // 1000,
            "endsAt": MIDDLE[1] // 1000,
            "downloads": 1,
            "livebarnEmail": "mock-account",
            "livebarnPassword": "mock-password",
        }
        folder = Path(self.enterContext(tempfile.TemporaryDirectory()))
        with (
            patch("processor.media.sign_in"),
            patch("livebarn.client.Transport", return_value=barn),
            patch("livebarn.client.sleep"),
        ):
            gate = MagicMock(**{"request_recording.return_value": True})
            client, quote = _authorize(job, 1 << 30, gate)
            client.download(quote, folder, max_minutes=30)
        self.assertEqual((client.charged_minutes, barn.charges), (30, 2))
        # A paid file on a bad line has as long as a saver gives it, and no longer.
        self.assertEqual(client._limits.paid_seconds, 45 * 60)

    def test_parts_that_count_time_differently_keep_their_places(self):
        _, (film,), _ = self.buy(Barn([self.films[0], self.finer], [18, 12]))
        at = pictures(film.path)
        later = (HOLE_TO - FIRST) / 1000
        self.assertAlmostEqual(min(t for t in at if t > 1080), later, delta=0.002)
        self.assertAlmostEqual(at[-1], later + 705.9, delta=0.002)

    def test_nothing_more_is_paid_for_which_there_is_no_room(self):
        barn = Barn(self.films, [18, 12])
        with self.assertRaisesRegex(LiveBarnError, "too_large"):
            self.buy(barn, max_bytes=len(self.films[0]) + 1000)
        self.assertEqual(barn.charges, 1)


@unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "ffmpeg is missing")
class Whole(unittest.TestCase):
    """A half hour without a hole is checked, counted and saved as it was before."""

    ONE: ClassVar = [("2026-12-06T21:59:54.892", 1800.0)]

    def buy(self, short_ms, debit=30, game=MIDDLE):
        root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        film = drawn(root, "red", 1800 - short_ms / 1000, rate=20)
        barn = Barn([film], [debit], listed=self.ONE)
        with patch("livebarn.client.Transport", return_value=barn):
            client = LiveBarn(None)
        quote = client.quote("Arena", "North", *game, view="pano")
        which = shutil.which
        # No ffmpeg is needed: nothing is joined.
        with patch(
            "shutil.which", lambda name, **how: None if name == "ffmpeg" else which(name, **how)
        ):
            (file,) = client.download(quote, root, max_minutes=30)
        self.assertEqual(file.path.read_bytes(), film)
        self.assertEqual((file.holes, file.filmed(file.block)), ((), file.block))
        return file

    def test_a_file_a_moment_short_is_taken_when_the_asked_time_is_in_it(self):
        for short in (0, 150, 900):
            with self.subTest(short=short):
                self.buy(short)

    def test_what_was_refused_before_is_refused_still(self):
        for short, game in ((1100, MIDDLE), (150, (HALF, HALF + HALF_HOUR))):
            # To its listed end, 1,794,892 ms after the half hour began.
            game = (game[0], min(game[1], FIRST + HALF_HOUR))
            with self.subTest(short=short), self.assertRaisesRegex(LiveBarnError, "incomplete"):
                self.buy(short, game=game)
        for debit in (29, 31):
            with self.subTest(debit=debit), self.assertRaisesRegex(LiveBarnError, "charge_"):
                self.buy(0, debit)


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
