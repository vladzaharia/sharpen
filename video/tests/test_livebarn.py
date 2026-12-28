"""Synthetic Watch API, signed download and local media probe. No network."""

from __future__ import annotations

import hashlib
import http.client
import io
import itertools
import json
import tempfile
import traceback
import unittest
from concurrent.futures import ThreadPoolExecutor
from dataclasses import asdict, replace
from pathlib import Path
from unittest.mock import MagicMock, patch

from livebarn import Limits, LiveBarn, LiveBarnError, Quote, plan_blocks
from livebarn.catalog import Location, select
from livebarn.planning import milliseconds
from livebarn.transport import API_BASE, API_HOST, Session, _chunks
from watch_stub import BEARER, Verifier, signed_in

FILE = b"\x00\x00\x00\x18ftypisom" + bytes(64)
START = "2026-06-30T23:20"
END = "2026-07-01T00:20"
VENUE = "Test Arena"
SURFACE = "North"
CDN = "livebarn-prod-vod-media.s3.amazonaws.com"
LINK = (
    f"https://{CDN}/test.mp4?response-content-type=application%2Fforce-download"
    "&X-Amz-Security-Token=one-file&X-Amz-Signature=private-link"
)
ACCOUNT = "/user/getAccount"
MEDIA = "/media/surfaceid/12/feedmodeid/5/begindate/2026-06-30T22:00/enddate/2026-07-01T01:30"


def response(
    body: object, status: int = 200, *, mime: str = "application/json", length: int | None = None
) -> http.client.HTTPResponse:
    raw = body if isinstance(body, bytes) else json.dumps(body).encode()
    length = len(raw) if length is None else length
    wire = (
        f"HTTP/1.1 {status} private-response\r\nContent-Type: {mime}\r\n"
        f"Content-Length: {length}\r\n\r\n"
    ).encode() + raw
    sock = MagicMock()
    sock.makefile.return_value = io.BytesIO(wire)
    reply = http.client.HTTPResponse(sock)
    reply.begin()
    return reply


def source(key: int, date: str, feed: int = 5) -> dict[str, object]:
    return {
        "beginDate": date,
        "duration": 1_800_000,
        "feedModeId": feed,
        "surfaceId": 12,
        "url": f"https://playback.invalid/path/amlst:asset-{key}?private-playback",
    }


class LiveBarnTests(unittest.TestCase):
    def setUp(self) -> None:
        self.enterContext(patch("socket.create_connection", side_effect=AssertionError("network")))
        self.enterContext(patch("socket.getaddrinfo", side_effect=AssertionError("network")))
        self.https = self.enterContext(patch("http.client.HTTPSConnection"))
        self.https.return_value.getresponse.side_effect = self.reply
        self.which = self.enterContext(patch("shutil.which", return_value="/test/ffprobe"))
        self.probe = self.enterContext(patch("subprocess.run"))
        self.probe.return_value.stdout = (
            b'{"streams":[{"duration":"1800","nb_read_packets":"54000"}]}'
        )
        self.folder = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.client = LiveBarn(signed_in())
        self.verifier = Verifier()
        self.usage: dict[str, object] = {"used": 210}
        self.plan: dict[str, object] = {"name": "Premium Monthly", "minutes": 300}
        self.sheets: list[dict[str, object]] = [{"name": SURFACE, "id": 12, "venueId": 1}]
        self.venues: list[dict[str, object]] = [
            {
                "name": VENUE,
                "id": 1,
                "zoneIds": {"name": "America/Los_Angeles"},
                "surfaces": self.sheets,
            }
        ]
        self.media = [
            source(3, "2026-07-01T00:00:00-07:00[America/Los_Angeles]"),
            source(1, "2026-06-30T23:00:00-07:00"),
            source(7, "2026-06-30T23:00:00", 4),
            source(2, "2026-07-01T06:30:00.000Z"),
        ]
        self.log: list[tuple[str, str]] = []
        self.link = LINK
        self.overrides: dict[int, str] = {}
        self.debit = 30
        self.put_error: Exception | None = None
        self.file_response: http.client.HTTPResponse | None = None
        self.broken_file = 1
        self.file_count = 0

    def reply(self) -> http.client.HTTPResponse:
        host = self.https.call_args.args[0]
        request = self.https.return_value.request.call_args
        method, path = request.args
        headers = request.kwargs["headers"]
        self.assertNotIn(BEARER, path)
        self.assertNotIn("private-playback", path)
        if host != API_HOST:
            self.assertEqual(host, CDN)
            self.assertEqual(set(headers), {"Accept"})
            self.assertEqual(method, "GET")
            self.assertRegex(path, r"^/test-\d+\.mp4\?.*X-Amz-Signature=private-link$")
            self.log.append(("GET", "file"))
            self.file_count += 1
            if self.file_count == self.broken_file and self.file_response is not None:
                return self.file_response
            return response(FILE[:-1] + bytes([self.file_count]), mime="application/force-download")
        self.assertTrue(path.startswith(API_BASE))
        path = path.removeprefix(API_BASE)
        self.log.append((method, path))
        if path == "/staticdata/venues":
            self.assertEqual(method, "GET")
            self.assertEqual(set(headers), {"Accept"})
            return response(self.venues)
        self.assertEqual(headers["Authorization"], "Bearer " + BEARER)
        self.assertIsNone(
            self.verifier.refusal(headers["DPoP"], method, API_BASE + path, token=BEARER)
        )
        if path == ACCOUNT:
            self.assertEqual(method, "GET")
            return response({"downloadProfileType": self.plan, "downloadProfile": self.usage})
        if path.startswith("/media/surfaceid/"):
            self.assertEqual(method, "GET")
            return response(self.media)
        self.assertRegex(path, r"^/media/download/mediaid/asset-\d+/feedmodeid/[45]$")
        if method == "GET":
            key = int(path.split("asset-")[1].split("/")[0])
            link = self.link.replace("test.mp4", f"test-{key}.mp4")
            return response({"url": self.overrides.get(key, link)})
        self.assertEqual(method, "PUT")
        if self.put_error:
            raise self.put_error
        used = self.usage["used"]
        assert type(used) is int
        self.usage["used"] = used + self.debit
        return response(b"", status=204)

    def quote(self) -> Quote:
        return self.client.quote(VENUE, SURFACE, START, END)

    def limited(self, limits: Limits) -> LiveBarn:
        self.verifier = Verifier()
        return LiveBarn(signed_in(), limits=limits)

    def download_error(
        self, quote: Quote, code: str, *, limit: int = 90, max_bytes: int = 4096
    ) -> LiveBarnError:
        with self.assertRaisesRegex(LiveBarnError, code) as caught:
            self.client.download(quote, self.folder, max_minutes=limit, max_bytes=max_bytes)
        self.assertEqual(caught.exception.code, code)
        self.assertEqual(list(self.folder.iterdir()), [])
        return caught.exception

    def test_readonly_quote_and_metered_download(self) -> None:
        quote = self.client.quote("TEST   Arena ", "north", START, END)
        self.assertEqual(
            self.log, [("GET", "/staticdata/venues"), ("GET", ACCOUNT), ("GET", MEDIA)]
        )
        self.assertEqual(quote.blocks, plan_blocks(START, END))
        self.assertEqual((quote.venue_id, quote.surface_id, quote.view), (1, 12, "auto"))
        self.assertTrue(quote.affordable)
        self.assertEqual((quote.required_minutes, quote.remaining_minutes), (90, 90))
        for value in (BEARER, "private-playback", "private-link", "asset-"):
            self.assertNotIn(value, repr(self.client) + json.dumps(asdict(quote)))
        results = self.client.download(quote, self.folder, max_minutes=90)
        self.assertEqual(tuple(r.block for r in results), quote.blocks)
        self.assertEqual(len(results), 3)
        expected = [("GET", MEDIA), ("GET", ACCOUNT)]
        expected.extend(
            ("GET", f"/media/download/mediaid/asset-{i}/feedmodeid/5") for i in range(1, 4)
        )
        for index, item in enumerate(results, 1):
            path = f"/media/download/mediaid/asset-{index}/feedmodeid/5"
            expected.extend([("GET", ACCOUNT), ("PUT", path), ("GET", ACCOUNT), ("GET", "file")])
            content = FILE[:-1] + bytes([index])
            self.assertEqual((item.path.read_bytes(), item.byte_count), (content, len(content)))
            self.assertEqual(item.sha256, hashlib.sha256(content).hexdigest())
            self.assertEqual(item.charged_minutes, 30)
            self.assertEqual(item.path.parent.stat().st_mode & 0o077, 0)
            self.assertEqual(item.path.stat().st_mode & 0o077, 0)
        self.assertEqual(self.log[3:], expected)
        self.assertEqual(self.usage["used"], 300)
        self.assertEqual(self.probe.call_count, 3)
        self.assertEqual(self.probe.call_args.kwargs["env"], {})
        self.assertNotIn("https:", str(self.probe.call_args))
        self.assertNotIn(BEARER, str(self.probe.call_args))

    def test_half_hours_that_are_here_are_neither_asked_for_nor_paid(self) -> None:
        quote = self.quote()
        for skip in (-1, 3, True):
            with self.assertRaisesRegex(LiveBarnError, "incomplete"):
                self.client.download(quote, self.folder, max_minutes=90, skip=skip)
            quote = self.quote()
        self.log.clear()
        files = self.client.download(quote, self.folder, max_minutes=60, skip=1)
        self.assertEqual([f.block for f in files], list(quote.blocks[1:]))
        self.assertEqual(self.client.charged_minutes, sum(f.charged_minutes for f in files))
        self.assertEqual(self.usage["used"], 270)
        self.assertEqual(sum(method == "PUT" for method, _ in self.log), 2)
        self.assertEqual(self.probe.call_count, 2)

    def test_pano_view(self) -> None:
        quote = self.client.quote(1, 12, START, "2026-06-30T23:30", "pano")
        self.assertEqual(quote.required_minutes, 30)
        files = self.client.download(quote, self.folder, max_minutes=30)
        self.assertEqual(len(files), 1)
        self.assertIn(("PUT", "/media/download/mediaid/asset-7/feedmodeid/4"), self.log)

    def test_location_requires_unique_exact_match(self) -> None:
        for venue, surface in (("Test", SURFACE), (VENUE, "Nor"), (2, 12), (1, 13)):
            with self.assertRaisesRegex(LiveBarnError, "location_not_found"):
                self.client.quote(venue, surface, START, END)
        self.sheets.append({"name": "NORTH ", "id": 14, "venueId": 1})
        with self.assertRaisesRegex(LiveBarnError, "ambiguous_location"):
            self.quote()
        self.venues.append(dict(self.venues[0], id=2))
        with self.assertRaisesRegex(LiveBarnError, "ambiguous_location"):
            self.quote()
        self.assertEqual(set(self.log), {("GET", "/staticdata/venues")})

    def test_profile_must_grant_minutes(self) -> None:
        for minutes in (None, True, -3, "300", 0, 150):
            self.plan["minutes"] = minutes
            with self.assertRaisesRegex(LiveBarnError, "allowance_unknown"):
                self.quote()
        self.plan.update(minutes=300, name="Standard")
        with self.assertRaisesRegex(LiveBarnError, "unsupported"):
            self.quote()
        self.plan.update(name="Premium")
        self.usage.clear()
        with self.assertRaisesRegex(LiveBarnError, "allowance_unknown"):
            self.quote()
        self.assertFalse(any("/media/" in path for _, path in self.log))

    def test_all_coverage_must_exist_before_spend(self) -> None:
        for key, value, code in [
            ("blackOut", True, "restricted"),
            ("privateSession", {"id": 55}, "restricted"),
            ("privateSession", {}, "restricted"),
            ("downloadable", False, "restricted"),
            ("feedModeId", 4, "incomplete"),
            ("duration", 1_799_999, "incomplete"),
            ("surfaceId", 99, "invalid_location"),
            ("venueId", 11, "invalid_location"),
            ("url", "https://invalid/amlst:..%2Fbad?query", "unsupported"),
            ("url", "https://invalid/playlist.m3u8", "unsupported"),
            ("beginDate", "2026-06-30T23:30:01", "incomplete"),
        ]:
            with (
                self.subTest(key=key),
                patch.dict(self.media[-1], {key: value}),
                self.assertRaisesRegex(LiveBarnError, code),
            ):
                self.quote()
        self.media.append(source(42, "2026-06-30T23:30:00"))
        with self.assertRaisesRegex(LiveBarnError, "ambiguous_media"):
            self.quote()
        self.assertFalse(any("/download/" in path for _, path in self.log))

    def test_a_recording_not_listed_yet_has_its_own_word(self) -> None:
        del self.media[0]  # The last half hour of the game.
        with self.assertRaisesRegex(LiveBarnError, "not_ready"):
            self.quote()
        self.media.clear()
        with self.assertRaisesRegex(LiveBarnError, "not_ready"):
            self.quote()
        self.assertFalse(any("/download/" in path for _, path in self.log))

    def test_a_recording_has_another_name_in_every_answer(self) -> None:
        quote = self.quote()
        for row, key in zip(self.media, (13, 11, 17, 12)):
            row["url"] = f"https://playback.invalid/path/amlst:asset-{key}?private-playback"
        results = self.client.download(quote, self.folder, max_minutes=90)
        self.assertEqual(tuple(item.block for item in results), quote.blocks)
        self.assertEqual(
            [path for method, path in self.log if method == "PUT"],
            [f"/media/download/mediaid/asset-{key}/feedmodeid/5" for key in (11, 12, 13)],
        )

    def test_a_half_hour_may_overrun_by_a_moment(self) -> None:
        # As LiveBarn lists them: 1,800,543 ms and 1,799,476 ms, one after the other.
        self.media[1].update(beginDate="2026-06-30T22:59:59.900-07:00", duration=1_800_543)
        self.media[3].update(beginDate="2026-07-01T06:30:00.443Z", duration=1_799_476)
        self.media[0].update(beginDate="2026-06-30T23:59:59.919", duration=1_800_543)
        quote = self.quote()
        self.assertEqual((len(quote.blocks), quote.required_minutes), (3, 90))
        # An early clock, and a longer half hour than most, as some sheets have them.
        self.media[0].update(beginDate="2026-06-30T23:59:45.090", duration=1_805_403)
        self.media[1].update(beginDate="2026-06-30T22:59:45.226-07:00", duration=1_799_864)
        self.media[3].update(beginDate="2026-07-01T06:29:45.090Z", duration=1_800_000)
        self.assertEqual(len(self.quote().blocks), 3)
        self.media[0]["duration"] = 1_830_001
        with self.assertRaisesRegex(LiveBarnError, "unsupported"):
            self.quote()

    def test_a_half_hour_is_charged_as_livebarn_rounds_it(self) -> None:
        kept = Path(self.enterContext(tempfile.TemporaryDirectory()))
        for duration, charged, refused in [
            (1_799_476, (29, 30), (28, 31)),
            (1_800_000, (30,), (29, 31)),
            (1_800_543, (30, 31), (29, 32)),
        ]:
            self.media[1]["duration"] = duration
            self.probe.return_value.stdout = json.dumps(
                {"streams": [{"duration": str(duration / 1000), "nb_read_packets": "54000"}]}
            ).encode()
            for minutes in charged + refused:
                with self.subTest(duration=duration, minutes=minutes):
                    self.usage["used"] = 100
                    self.debit = minutes
                    quote = self.client.quote(VENUE, SURFACE, START, "2026-06-30T23:29:50")
                    if minutes in refused:
                        self.download_error(quote, "charge_unconfirmed")
                    else:
                        (item,) = self.client.download(quote, kept, max_minutes=30)
                        self.assertEqual(item.charged_minutes, minutes)

    def test_source_skew_is_preserved_and_overlap_is_counted_once(self) -> None:
        self.media[-1]["beginDate"] = "2026-06-30T23:29:57"
        self.media[0]["beginDate"] = "2026-06-30T23:59:57"
        blocks = self.quote().blocks
        self.assertEqual(blocks[1].trim_start_ms, 3000)
        self.assertEqual(blocks[2].trim_end_ms, 1_203_000)
        self.assertEqual(sum(b.trim_end_ms - b.trim_start_ms for b in blocks), 3_600_000)

    def test_dst_fold_requires_provider_offsets(self) -> None:
        self.media = [source(1, "2026-11-01T01:30-07:00"), source(2, "2026-11-01T01:00-08:00")]
        args = ("2026-11-01T01:30-07:00", "2026-11-01T01:30-08:00")
        self.assertEqual(self.client.quote(1, 12, *args).blocks, plan_blocks(*args))
        self.media[-1]["beginDate"] = "2026-11-01T01:00"
        with self.assertRaisesRegex(LiveBarnError, "invalid_interval"):
            self.client.quote(1, 12, *args)

    def test_both_budget_and_live_balance_are_required(self) -> None:
        self.download_error(self.quote(), "insufficient_allowance", limit=89)
        self.download_error(self.quote(), "insufficient_allowance", limit=True)
        already_quoted = self.quote()
        self.usage["used"] = 211
        self.download_error(already_quoted, "insufficient_allowance")
        quote = self.quote()
        self.assertFalse(quote.affordable)
        self.download_error(quote, "insufficient_allowance")
        self.assertFalse(any("/download/" in path for _, path in self.log))

    def test_stale_or_changed_quote_rejected_before_download(self) -> None:
        original = self.quote()
        self.download_error(replace(original, remaining_minutes=3_000), "stale_quote")
        second = self.quote()
        self.download_error(original, "stale_quote")
        self.media[0]["duration"] = 1_799_999
        self.download_error(second, "stale_quote")
        self.assertFalse(any("/download/" in path for _, path in self.log))

    def test_concurrent_duplicate_gets_no_second_charge(self) -> None:
        quote = self.quote()

        def spend() -> str:
            try:
                self.client.download(quote, self.folder, max_minutes=90)
            except LiveBarnError as error:
                return error.code
            return "complete"

        with ThreadPoolExecutor(max_workers=2) as pool:
            runs = [pool.submit(spend) for _ in range(2)]
        self.assertCountEqual([run.result() for run in runs], ["complete", "stale_quote"])
        self.assertEqual(sum(method == "PUT" for method, _ in self.log), 3)

    def test_link_validation_precedes_the_debit(self) -> None:
        for link in [
            f"http://{CDN}/file",
            f"https://{CDN}.bad.example/file",
            "https://export.livebarn.com/file",
            "https://other.s3.amazonaws.com/file",
            "https://s3.amazonaws.com/livebarn-prod-vod-media/file",
            "https://x" + CDN + "/file",
            "https://127.0.0.1/file",
            "https://[::1]/file",
            f"https://{CDN}:444/file",
            f"https://user@{CDN}/file",
            f"https://{CDN}/path\n",
            f"https://example.com\\@{CDN}/file",
            "https://unknown.cloudfront.net/file",
            f"https://{CDN}//example.com",
            LINK + "&password=test",
            LINK + "&access%5ftoken=test",
            LINK + "&other=" + BEARER,
            LINK + "&refreshToken=test",
            LINK + "&email=test",
        ]:
            with self.subTest(link=link):
                self.link = link
                error = self.download_error(self.quote(), "unsafe_url")
                self.assertEqual((error.charged_minutes, error.uncertain), (0, False))
        self.assertFalse(any(method == "PUT" for method, _ in self.log))

    def test_reconcile_unknown_debit_without_replay_or_file(self) -> None:
        self.put_error = OSError(f"private {BEARER} {LINK}")
        quote = self.quote()
        try:
            self.client.download(quote, self.folder, max_minutes=90)
        except LiveBarnError as error:
            self.assertEqual(
                (error.code, error.charged_minutes, error.uncertain), ("unavailable", 0, True)
            )
            report = traceback.format_exc() + repr(error) + repr(vars(error))
            for secret in [BEARER, LINK, "private-link"]:
                self.assertNotIn(secret, report)
        else:
            self.fail("missing transport failure")
        self.download_error(quote, "stale_quote")
        self.assertEqual(sum(method == "PUT" for method, _ in self.log), 1)
        self.assertEqual(self.file_count, 0)

    def test_unconfirmed_or_excess_debit_blocks_file_retrieval(self) -> None:
        for change in [0, -1, 1, 29, 31]:
            self.usage["used"] = 210
            self.debit = change
            error = self.download_error(self.quote(), "charge_unconfirmed")
            self.assertTrue(error.uncertain)
        self.assertEqual(self.file_count, 0)

    def test_incomplete_batch_retains_only_the_debit_count(self) -> None:
        self.broken_file = 2
        self.file_response = response(FILE, mime="video/mp4", length=len(FILE) + 1)
        error = self.download_error(self.quote(), "incomplete")
        self.assertEqual((error.charged_minutes, error.uncertain), (60, False))
        self.assertEqual(self.file_count, 2)
        self.assertEqual(sum(method == "PUT" for method, _ in self.log), 2)

    def test_media_limits_and_redirects(self) -> None:
        for delivery, code in [
            (response(b"partial", status=206), "invalid_response"),
            (response(b"", status=302), "unsafe_url"),
            (response(b"html", mime="text/html"), "unsupported"),
            (response(b"#EXTM3U\n", mime="video/mp4"), "unsupported"),
            (response(b"#EXTM3U\n", mime="application/force-download"), "unsupported"),
            (response(FILE, mime="application/octet-stream", length=5000), "too_large"),
        ]:
            self.usage["used"] = 210
            self.file_count = 0
            self.file_response = delivery
            error = self.download_error(self.quote(), code)
            self.assertEqual((error.charged_minutes, error.uncertain), (30, False))
            self.assertEqual(self.file_count, 1)

    def test_total_byte_limit_and_short_video(self) -> None:
        error = self.download_error(self.quote(), "too_large", max_bytes=len(FILE))
        self.assertEqual(error.charged_minutes, 30)
        self.usage["used"] = 210
        self.probe.return_value.stdout = b'{"streams":[{"duration":"65","nb_read_packets":"1500"}]}'
        self.assertEqual(self.download_error(self.quote(), "incomplete").charged_minutes, 30)
        self.usage["used"] = 210
        self.probe.return_value.stdout = (
            b'{"streams":[{"duration":"1800","nb_read_packets":"3000","nb_frames":"54000"}]}'
        )
        self.assertEqual(self.download_error(self.quote(), "incomplete").charged_minutes, 30)

    def test_a_listed_picture_gives_the_size_before_any_charge(self) -> None:
        self.assertIsNone(self.quote().listed_bytes)
        for listed, rate in [
            ([{"bitrate": 2_560_000}, {"bitrate": 12_144_000}], 12_144_000),
            ([{"bitrate": "12144000"}, {"bitrate": True}, {"bitrate": 10**12}, None], None),
            ({"bitrate": 1}, None),
        ]:
            self.sheets[0]["renditions"] = listed
            self.assertEqual(self.quote().bit_rate, rate)
        self.sheets[0]["renditions"] = [{"bitrate": 12_144_000}]
        self.assertEqual(self.quote().listed_bytes, (2_732_400_000,) * 3)

    def test_another_caller_states_its_own_limits(self) -> None:
        self.assertEqual(Limits(), Limits(2 * 1024**3, 8 * 1024**3, 600, ()))
        big = 3 * 1024**3
        self.file_response = response(FILE, mime="video/mp4", length=big)
        error = self.download_error(self.quote(), "too_large", max_bytes=8 * 1024**3)
        self.assertEqual(error.charged_minutes, 30)
        self.usage["used"] = 210
        self.file_count = 0
        self.file_response = response(FILE, mime="video/mp4", length=big)
        self.client = self.limited(Limits(4 * 1024**3, 16 * 1024**3, None))
        # Its length is accepted now. The stub then ends early.
        self.download_error(self.quote(), "incomplete", max_bytes=16 * 1024**3)
        self.usage["used"] = 210
        self.download_error(self.quote(), "too_large", max_bytes=16 * 1024**3 + 1)

    def test_a_slow_file_ends_only_for_a_caller_with_a_whole_time(self) -> None:
        def read(seconds: int | None) -> bytes:
            with patch("livebarn.transport.time.monotonic", side_effect=itertools.count(0, 601)):
                return b"".join(_chunks(response(FILE), 4096, seconds))

        self.assertEqual(read(None), FILE)
        with self.assertRaisesRegex(LiveBarnError, "unavailable"):
            read(600)

    def test_a_paid_file_is_read_again_and_never_charged_again(self) -> None:
        self.client = self.limited(Limits(waits=(5, 15)))
        for broken in (
            response(FILE, mime="video/mp4", length=len(FILE) + 1),
            response(b"", status=503),
        ):
            self.usage["used"] = 210
            self.log.clear()
            self.file_count = 0
            self.file_response = broken
            with patch("livebarn.client.sleep") as wait:
                files = self.client.download(self.quote(), self.folder, max_minutes=90)
            wait.assert_called_once_with(5)
            self.assertEqual(files[0].path.read_bytes(), FILE[:-1] + bytes([2]))
            self.assertEqual(sum(method == "PUT" for method, _ in self.log), 3)
            self.assertEqual(self.client.charged_minutes, 90)

    def test_all_tries_at_a_paid_file_share_one_deadline(self) -> None:
        self.client = self.limited(Limits(waits=(5, 15, 30, 60), paid_seconds=2700))
        now = [0.0]
        tries: list[int | None] = []
        waits: list[float] = []

        def slow(link, target, remaining, limits):
            tries.append(limits.file_seconds)
            now[0] += 1000
            raise LiveBarnError("unavailable")

        def wait(seconds: float) -> None:
            waits.append(seconds)
            now[0] += seconds

        with (
            patch("livebarn.client.monotonic", lambda: now[0]),
            patch("livebarn.client.sleep", wait),
            patch.object(self.client._http, "save", slow),
        ):
            error = self.download_error(self.quote(), "unavailable")
        self.assertEqual((tries, waits), ([2700, 1695, 680], [5, 15]))
        self.assertEqual((error.charged_minutes, error.uncertain), (30, False))

    def test_an_uncertain_charge_is_never_repeated(self) -> None:
        self.client = self.limited(Limits(waits=(5, 15)))
        self.put_error = OSError()
        with patch("livebarn.client.sleep") as wait:
            self.assertTrue(self.download_error(self.quote(), "unavailable").uncertain)
        wait.assert_not_called()
        self.assertEqual(sum(method == "PUT" for method, _ in self.log), 1)

    def test_each_debit_is_told_before_its_file_is_loaded(self) -> None:
        told: list[tuple[int, int]] = []
        self.client.download(
            self.quote(),
            self.folder,
            max_minutes=90,
            charged=lambda minutes: told.append((minutes, self.file_count)),
        )
        self.assertEqual(told, [(30, 0), (30, 1), (30, 2)])

    def test_the_debit_is_known_after_the_owner_stops_it(self) -> None:
        self.probe.side_effect = KeyboardInterrupt
        with self.assertRaises(KeyboardInterrupt):
            self.client.download(self.quote(), self.folder, max_minutes=90)
        self.assertEqual((self.client.charged_minutes, self.client.uncertain), (30, False))
        self.assertEqual(list(self.folder.iterdir()), [])

    def test_cannot_run_without_local_probe_or_signed_in_session(self) -> None:
        for value in [Session(), BEARER]:
            with self.assertRaisesRegex(LiveBarnError, "unauthorized"):
                LiveBarn(value)  # type: ignore[arg-type]
        self.assertFalse(self.log)
        self.which.return_value = None
        self.download_error(self.quote(), "unsupported")
        self.assertFalse(any("/download/" in path for _, path in self.log))

    def test_http_errors_and_malformed_account_are_redacted(self) -> None:
        for reply, code in [
            (response(BEARER, 401), "unauthorized"),
            (response(BEARER, 403), "restricted"),
            (response(BEARER, 429), "unavailable"),
            (response(BEARER, 502), "unavailable"),
            (response(BEARER, 302), "unsafe_url"),
            (response(BEARER.encode()), "invalid_response"),
            (response(BEARER, length=20_000_000), "too_large"),
        ]:
            self.https.return_value.getresponse.side_effect = [response(self.venues), reply]
            with self.assertRaisesRegex(LiveBarnError, code) as caught:
                self.quote()
            self.assertEqual(caught.exception.step, "account")
            self.assertNotIn(BEARER, str(caught.exception))
            self.assertNotIn("private-response", repr(caught.exception))

    def test_does_not_charge_for_redundant_boundary_file(self) -> None:
        self.media[1]["beginDate"] = "2026-06-30T23:00:03"
        quote = self.client.quote(1, 12, "2026-06-30T23:30", END)
        self.assertEqual(quote.required_minutes, 60)
        self.assertEqual(quote.blocks, plan_blocks("2026-06-30T23:30", END))

    def test_every_link_must_be_valid_and_unique_before_spending(self) -> None:
        for link, code in [
            (f"https://{CDN}/file.m3u8", "unsupported"),
            (f"https://{CDN}/file.mp4?response-content-type=text%2Fhtml", "unsupported"),
            (f"https://{CDN}/file.mp4?response-content-type=", "unsupported"),
            ("https://other.example/manifest", "unsafe_url"),
            (LINK.replace("test.mp4", "test-1.mp4"), "ambiguous_media"),
        ]:
            self.overrides[3] = link
            error = self.download_error(self.quote(), code)
            self.assertEqual(error.charged_minutes, 0)
        self.assertFalse(any(method == "PUT" for method, _ in self.log))
        self.assertEqual(self.file_count, 0)

    def test_a_link_without_a_type_goes_on(self) -> None:
        self.link = LINK.replace("response-content-type=application%2Fforce-download&", "")
        self.assertEqual(len(self.client.download(self.quote(), self.folder, max_minutes=90)), 3)

    def test_failed_batch_with_repeated_content_is_not_coverage(self) -> None:
        self.broken_file = 2
        self.file_response = response(FILE[:-1] + bytes([1]), mime="video/mp4")
        error = self.download_error(self.quote(), "ambiguous_media")
        self.assertEqual((error.charged_minutes, self.file_count), (60, 2))

    def test_link_refresh_does_not_replay_a_debit(self) -> None:
        with patch("livebarn.client.monotonic", side_effect=[0, 0, 0, 0, 60, 120]):
            self.client.download(self.quote(), self.folder, max_minutes=90)
        for key, gets in [(1, 1), (2, 2), (3, 2)]:
            path = f"/media/download/mediaid/asset-{key}/feedmodeid/5"
            self.assertEqual(self.log.count(("GET", path)), gets)
            self.assertEqual(self.log.count(("PUT", path)), 1)

    def test_funded_padding_keeps_game_clock_separate(self) -> None:
        one = self.client.quote(1, 12, "2026-06-30T23:30", "2026-07-01T00:00")
        three = self.client.quote(
            1,
            12,
            "2026-06-30T23:30",
            "2026-07-01T00:00",
            lead_seconds=2,
            tail_seconds=30,
        )
        self.assertEqual(three.required_minutes, 90)
        self.assertEqual(
            (three.game_start_ms, three.game_end_ms), (one.game_start_ms, one.game_end_ms)
        )
        self.assertEqual(three.game_end_ms - three.game_start_ms, 1_800_000)
        self.assertEqual(three.blocks[0].trim_start_ms, 1_798_000)
        self.assertEqual(three.blocks[-1].trim_end_ms, 30_000)

    def test_one_repeated_hour_never_queries_with_an_ambiguous_boundary(self) -> None:
        self.media = [
            source(1, "2026-11-01T01:00-07:00"),
            source(2, "2026-11-01T01:00-08:00"),
        ]
        for offset in ("-07:00", "-08:00"):
            quote = self.client.quote(
                1, 12, "2026-11-01T01:00" + offset, "2026-11-01T01:30" + offset
            )
            self.assertEqual(quote.required_minutes, 30)
            self.assertNotIn("2026-11-01T01:", self.log[-1][1])
            self.assertIn("2026-11-01T00:", self.log[-1][1])
            self.assertIn("2026-11-01T02:", self.log[-1][1])


def evening(*listed: tuple[str, float]) -> list[dict[str, object]]:
    """Made-up recordings of June 30 and after, as (the start, the seconds)."""
    return [
        source(key, f"2026-{start}-07:00") | {"duration": round(seconds * 1000)}
        for key, (start, seconds) in enumerate(listed, 1)
    ]


# A camera that runs 5.4 to 6.5 s early. A recording may run a moment over its half hour.
EARLY = (
    ("06-30T22:59:53.500", 1801.2),
    ("06-30T23:29:54.600", 1800.0),
    ("06-30T23:59:54.000", 1800.0),
)
ON_THE_HOUR = ("2026-06-30T23:00", "2026-07-01T00:00")


class LastSecondsTests(unittest.TestCase):
    """The half hours are whole, the cameras' clocks are not ours: no other is bought for seconds."""

    def pick(self, listed: tuple[tuple[str, float], ...], start: str, end: str) -> tuple:
        rows_ = evening(*listed)
        return select(rows_, Location(1, 12, "America/Los_Angeles"), 5, plan_blocks(start, end))

    def film(self, media: tuple) -> list[tuple[int, int]]:
        """From when to when each half hour bought has the game's film."""
        return [
            (m.block.start_ms + m.block.trim_start_ms, m.block.start_ms + m.block.trim_end_ms)
            for m in media
        ]

    def test_a_game_that_ends_on_the_half_hour_ends_with_its_own_recording(self) -> None:
        for listed, short in ((EARLY, 5_400), (((EARLY[0][0], 1800.0), ("06-30T23:29:45", 1800.0), ("06-30T23:59:45", 1800.0)), 15_000)):  # fmt: skip
            with self.subTest(short=short):
                media = self.pick(listed, *ON_THE_HOUR)
                self.assertEqual(len(media), len(plan_blocks(*ON_THE_HOUR)))
                finish = milliseconds(ON_THE_HOUR[1])
                self.assertEqual(self.film(media)[-1][1], finish - short)
                last = media[-1].block
                self.assertEqual(last.trim_end_ms, last.end_ms - last.start_ms)

    def test_a_late_clock_costs_no_half_hour_before_the_game(self) -> None:
        listed = (
            ("06-30T22:30:05", 1800.0),
            ("06-30T23:00:05", 1800.0),
            ("06-30T23:30:05", 1800.0),
        )
        media = self.pick(listed, *ON_THE_HOUR)
        self.assertEqual(len(media), 2)
        self.assertEqual(media[0].block.trim_start_ms, 0)
        self.assertEqual(self.film(media)[0][0], milliseconds(ON_THE_HOUR[0]) + 5_000)

    def test_a_game_past_the_half_hour_still_needs_the_next_recording(self) -> None:
        media = self.pick(EARLY, "2026-06-30T23:00", "2026-07-01T00:01")
        self.assertEqual(len(media), 3)
        self.assertEqual(media[-1].block.trim_end_ms, 66_000)
        # What the plan has is bought also for a moment: here the half hour after midnight.
        media = self.pick(EARLY, "2026-06-30T23:00", "2026-07-01T00:00:20")
        self.assertEqual(len(media), 3)
        with self.assertRaisesRegex(LiveBarnError, "not_ready"):
            self.pick(EARLY[:2], "2026-06-30T23:00", "2026-07-01T00:00:20")

    def test_games_back_to_back_buy_no_recording_twice(self) -> None:
        listed = (*EARLY, ("07-01T00:29:54", 1800.0), ("07-01T00:59:54", 1800.0))
        first = self.pick(listed, *ON_THE_HOUR)
        second = self.pick(listed, "2026-07-01T00:00", "2026-07-01T01:00")
        self.assertEqual((len(first), len(second)), (2, 2))
        self.assertLess(first[-1].block.start_ms, second[0].block.start_ms)

    def test_a_recording_that_is_not_listed_is_not_the_last_seconds(self) -> None:
        # The next half hour need not be there.
        self.assertEqual(len(self.pick(EARLY[:2], *ON_THE_HOUR)), 2)
        for listed, code in (
            (EARLY[:1], "not_ready"),
            ((EARLY[0], EARLY[2]), "incomplete"),
            ((EARLY[0], ("06-30T23:29:54.600", 1774.0)), "not_ready"),
        ):
            with self.subTest(listed=listed), self.assertRaisesRegex(LiveBarnError, code):
                self.pick(listed, *ON_THE_HOUR)

    def test_what_is_not_bought_is_not_judged(self) -> None:
        rows_ = evening(*EARLY)
        rows_[2]["privateSession"] = {"id": 55}
        media = select(
            rows_, Location(1, 12, "America/Los_Angeles"), 5, plan_blocks(*ON_THE_HOUR)
        )
        self.assertEqual(len(media), 2)
