"""Offline verification of the public Android downloads and signed index."""

import hashlib
import io
import json
import os
import subprocess
from pathlib import Path
from unittest import TestCase, mock
from urllib.error import HTTPError
from urllib.request import Request
from zipfile import ZipFile

import apk
import verify_android as android

VERSION = "1.2.3"
CODE = 1042
RELEASE = "https://github.com/vladzaharia/sharpen/releases/download/android-v1.2.3"
DIRECT = apk.BASE + "/android"
ENTRY = apk.REPO + "/entry.jar"
INDEX = apk.REPO + "/index-v2.json"
SWITCHES = ((), ("stride",), ("rally",), ("stride", "rally"))


def digest(data):
    return hashlib.sha256(data).hexdigest()


def signer(app):
    return apk.CERTIFICATES[app].replace(":", "").lower()


def certificate(app):
    return f"Signer #1 certificate SHA-256 digest: {signer(app)}\n"


class VerifyAndroid(TestCase):
    def setUp(self):
        self.enterContext(mock.patch.dict(os.environ, {"ANDROID_HOME": "/mock"}))
        opener = self.enterContext(mock.patch.object(android, "build_opener"))
        self.requests = opener.return_value.open
        self.requests.side_effect = self.open
        self.tools = self.enterContext(
            mock.patch("subprocess.check_output", side_effect=self.tool)
        )
        self.repo_certificate = certificate("fdroid")
        self.verified = []
        self.files = {}
        self.packages = {}
        self.repo = {"address": apk.REPO, "timestamp": 123456}
        lines = []
        for app in ("stride", "rally"):
            package = "here.sharpen." + app
            direct = f"{app}-{CODE}.apk"
            alternate = f"{app}-fdroid-{CODE}.apk"
            for name, base in ((direct, DIRECT), (alternate, apk.REPO)):
                data = name.encode()
                self.files[f"{base}/{name}"] = data
                self.files[f"{RELEASE}/{name}"] = data
                lines.append(f"{digest(data)}  {name}\n")
            self.files[f"{DIRECT}/{app}.json"] = json.dumps(
                {
                    "versionCode": CODE,
                    "versionName": VERSION,
                    "channel": "direct",
                    "packageName": package,
                    "url": f"{DIRECT}/{direct}",
                    "size": len(direct),
                    "sha256": digest(direct.encode()),
                }
            ).encode()
            checksum = digest(alternate.encode())
            self.packages[package] = {
                "metadata": {"preferredSigner": signer(app)},
                "versions": {
                    checksum: {
                        "file": {
                            "name": "/" + alternate,
                            "size": len(alternate),
                            "sha256": checksum,
                        },
                        "manifest": {
                            "versionCode": CODE,
                            "versionName": VERSION,
                            "signer": {"sha256": [signer(app)]},
                            "usesPermission": [
                                {"name": "android.permission.ACCESS_NETWORK_STATE"},
                                {"name": "android.permission.INTERNET"},
                                {"name": "android.permission.POST_NOTIFICATIONS"},
                                {"name": "android.permission.POST_PROMOTED_NOTIFICATIONS"},
                                {"name": "android.permission.READ_CALENDAR"},
                                {"name": "android.permission.RECEIVE_BOOT_COMPLETED"},
                                {"name": "android.permission.WRITE_CALENDAR"},
                                *(
                                    [
                                        {"name": "android.permission.health.WRITE_EXERCISE"},
                                        {"name": "com.android.alarm.permission.SET_ALARM"},
                                    ]
                                    if app == "stride"
                                    else []
                                ),
                                {
                                    "name": package
                                    + ".DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION"
                                },
                            ],
                        },
                    }
                },
            }
        self.sums = "".join(sorted(lines)).encode()
        for base in (DIRECT, RELEASE):
            self.files[base + "/SHA256SUMS"] = self.sums
        self.index()

    def index(self, **changes):
        payload = json.dumps({"repo": self.repo, "packages": self.packages}).encode()
        self.files[INDEX] = payload
        entry = {
            "timestamp": 123456,
            "version": 20002,
            "index": {
                "name": "/index-v2.json",
                "size": len(payload),
                "sha256": digest(payload),
                "numPackages": 2,
                **changes,
            },
        }
        jar = io.BytesIO()
        with ZipFile(jar, "w") as archive:
            archive.writestr("entry.json", json.dumps(entry))
            for file in ("MANIFEST.MF", "FDROID.SF", "FDROID.RSA"):
                archive.writestr("META-INF/" + file, b"fixture")
        self.files[ENTRY] = jar.getvalue()

    def open(self, url, timeout):
        self.assertIn(url, self.files)
        response = io.BytesIO(self.files[url])
        response.status = 200
        return response

    def tool(self, args, text):
        path = args[-1]
        if path.suffix == ".jar":
            self.assertEqual(Path(args[0]).name, "apksigner")
            self.assertEqual(args[1], "verify")
            self.assertIn("-Werr", args)
            for flag in ("--min-sdk-version", "--max-sdk-version"):
                self.assertEqual(args[args.index(flag) + 1], "23")
            self.assertIn("--print-certs", args)
            return self.repo_certificate
        app = path.name.split("-")[0]
        if Path(args[0]).name == "aapt":
            info = (
                f"package: name='here.sharpen.{app}' versionCode='{CODE}' "
                f"versionName='{VERSION}'\n"
            )
            if app == "stride":
                info += "uses-permission: name='android.permission.health.WRITE_EXERCISE'\n"
            if "-fdroid-" not in path.name:
                info += "uses-permission: name='android.permission.REQUEST_INSTALL_PACKAGES'\n"
            return info
        self.assertEqual(args[1], "verify")
        self.verified.append(path)
        return certificate(app)

    def test_checks_only_named_assets_and_all_four_signed_apks(self):
        self.assertEqual(android.verify(VERSION), (CODE, self.sums.decode()))
        self.assertCountEqual(
            [c.args[0] for c in self.requests.call_args_list], self.files
        )
        self.assertCountEqual(
            [p.name for p in self.verified],
            [
                "stride-1042.apk",
                "stride-fdroid-1042.apk",
                "rally-1042.apk",
                "rally-fdroid-1042.apk",
            ],
        )
        self.assertFalse(any(p.exists() for p in self.verified))

    def switch_to_play(self, *products):
        for app in products:
            self.files[f"{DIRECT}/{app}.json"] = json.dumps(
                {
                    "channel": "play",
                    "versionCode": CODE,
                    "versionName": VERSION,
                    "packageName": "here.sharpen." + app,
                }
            ).encode()

    def publication(self):
        paths = (
            "android/stride.json",
            "android/rally.json",
            "android/SHA256SUMS",
            "fdroid/repo/entry.jar",
            "fdroid/repo/index-v2.json",
        )
        return "\n".join(
            f"{digest(self.files[apk.BASE + '/' + path])}  {path}" for path in paths
        )

    def test_repeatable_play_flags_keep_all_release_and_pages_checks(self):
        for play in SWITCHES:
            with self.subTest(play=play), mock.patch.dict(self.files):
                self.switch_to_play(*play)
                self.requests.reset_mock()
                self.verified.clear()
                argv = ["verify_android.py", "--version", VERSION]
                for app in play:
                    argv.extend(["--play", app])
                argv.extend(["--wait-for-pages", self.publication()])
                with (
                    mock.patch("sys.argv", argv),
                    mock.patch("sys.stdout", io.StringIO()) as output,
                ):
                    android.main()
                self.assertIn(self.sums.decode(), output.getvalue())
                self.assertEqual(len(self.verified), 4)
                self.assertCountEqual(
                    [c.args[0] for c in self.requests.call_args_list], self.files
                )

    def test_each_product_must_use_its_expected_channel(self):
        for observed in SWITCHES:
            with mock.patch.dict(self.files):
                self.switch_to_play(*observed)
                for approved in SWITCHES:
                    if approved == observed:
                        continue
                    with (
                        self.subTest(observed=observed, approved=approved),
                        self.assertRaisesRegex(ValueError, "feed"),
                    ):
                        android.verify(VERSION, approved)

    def test_play_feed_refuses_installer_fields_stale_and_wrong_identities(self):
        url = DIRECT + "/stride.json"
        installer = json.loads(self.files[url])
        self.switch_to_play("stride")
        feed = json.loads(self.files[url])
        for change in (
            {"url": installer["url"]},
            {"size": installer["size"]},
            {"sha256": installer["sha256"]},
            {"packageName": "here.sharpen.rally"},
            {"versionName": "1.0.0"},
            {"versionCode": CODE - 1},
        ):
            with (
                self.subTest(change=change),
                self.assertRaisesRegex(ValueError, "feed"),
            ):
                self.files[url] = json.dumps({**feed, **change}).encode()
                android.verify(VERSION, ["stride"])

    def test_play_handoff_cannot_hide_a_changed_direct_apk(self):
        self.switch_to_play("rally")
        self.files[DIRECT + "/rally-1042.apk"] = b"wrong"
        with self.assertRaisesRegex(ValueError, "Pages download"):
            android.verify(VERSION, ["rally"])

    def test_unknown_play_choices_and_incomplete_metadata_never_download(self):
        with self.assertRaises(ValueError):
            android.verify(VERSION, ["other"])
        for invalid in ("", self.publication().replace("rally.json", "other.json")):
            with self.assertRaisesRegex(ValueError, "Pages metadata"):
                android.verify(VERSION, published=invalid)
        self.requests.assert_not_called()

    def test_waits_only_for_the_deployed_metadata(self):
        published = self.publication()
        missing = DIRECT + "/stride.json"
        attempts = []
        not_found = io.BytesIO()

        def propagating(url, timeout):
            if url == ENTRY and url not in attempts:
                attempts.append(url)
                with mock.patch.dict(self.files, {url: b"previous deployment"}):
                    return self.open(url, timeout)
            if url == missing and url not in attempts:
                attempts.append(url)
                raise HTTPError(url, 404, "Not found", {}, not_found)
            return self.open(url, timeout)

        self.requests.side_effect = propagating
        with mock.patch("time.sleep") as sleep, mock.patch("sys.stdout", io.StringIO()):
            self.assertEqual(android.verify(VERSION, published=published)[0], CODE)
        self.assertTrue(not_found.closed)
        self.assertEqual(sleep.call_count, 2)
        self.assertCountEqual(
            [c.args[0] for c in self.requests.call_args_list],
            [*self.files, ENTRY, missing],
        )

    def test_propagation_budget_is_finite_and_integrity_failures_are_final(self):
        published = self.publication()
        with mock.patch("time.sleep") as sleep, mock.patch("sys.stdout", io.StringIO()):
            with (
                mock.patch.dict(self.files, {ENTRY: b"old"}),
                self.assertRaisesRegex(ValueError, "did not publish"),
            ):
                android.verify(VERSION, published=published)
            self.assertEqual(sleep.call_count, 20)
            sleep.reset_mock()
            with self.assertRaisesRegex(ValueError, "feed"):
                android.verify(VERSION, ["stride"], published=published)
            self.repo_certificate = certificate("stride")
            with self.assertRaisesRegex(ValueError, "signing certificate"):
                android.verify(VERSION, published=published)
            unavailable = io.BytesIO()
            self.requests.side_effect = HTTPError(ENTRY, 500, "Error", {}, unavailable)
            with self.assertRaisesRegex(ValueError, "HTTP 500"):
                android.verify(VERSION, published=published)
            self.assertTrue(unavailable.closed)
            sleep.assert_not_called()

    def test_malformed_version_cannot_select_a_download(self):
        with self.assertRaises(ValueError):
            android.verify("1.0.0/elsewhere")
        self.requests.assert_not_called()

    def test_stale_substituted_and_mixed_direct_feeds(self):
        url = DIRECT + "/rally.json"
        feed = json.loads(self.files[url])
        for field, value in [
            ("channel", "play"),
            ("versionName", "1.2.2"),
            ("versionCode", CODE + 1),
            ("versionCode", float(CODE)),
            ("packageName", "here.sharpen.stride"),
            ("size", 1),
            ("sha256", "0" * 64),
            ("url", "https://example.org/"),
        ]:
            with self.subTest(field=field, value=value), self.assertRaises(ValueError):
                self.files[url] = json.dumps({**feed, field: value}).encode()
                android.verify(VERSION)

    def test_missing_extra_and_substituted_release_checksums(self):
        lines = self.sums.splitlines(keepends=True)
        for changed in (lines[:-1], lines + lines[:1], lines[:-1] + lines[:1]):
            for base in (DIRECT, RELEASE):
                self.files[base + "/SHA256SUMS"] = b"".join(changed)
            with self.assertRaisesRegex(ValueError, "checksum"):
                android.verify(VERSION)
        self.files[DIRECT + "/SHA256SUMS"] = self.sums
        with self.assertRaisesRegex(ValueError, "checksums"):
            android.verify(VERSION)

    def test_pages_and_release_bytes_must_match(self):
        for url in (
            DIRECT + "/stride-1042.apk",
            apk.REPO + "/rally-fdroid-1042.apk",
            RELEASE + "/stride-fdroid-1042.apk",
        ):
            with (
                mock.patch.dict(self.files, {url: b"changed"}),
                self.assertRaises(ValueError),
            ):
                android.verify(VERSION)

    def test_unsigned_duplicate_or_wrong_repository_signer(self):
        for output in ("", certificate("rally"), certificate("fdroid") * 2):
            self.repo_certificate = output
            with self.assertRaisesRegex(ValueError, "signing certificate"):
                android.verify(VERSION)
        self.assertTrue(all(c.args[0] == ENTRY for c in self.requests.call_args_list))

    def test_a_bad_jar_signature_stops_before_reading_the_index(self):
        self.tools.side_effect = subprocess.CalledProcessError(1, "apksigner")
        with self.assertRaises(subprocess.CalledProcessError):
            android.verify(VERSION)
        self.requests.assert_called_once()
        self.assertEqual(self.requests.call_args.args[0], ENTRY)

    def test_never_accepts_an_extra_unsigned_jar_payload(self):
        jar = io.BytesIO(self.files[ENTRY])
        with ZipFile(jar, "a") as archive:
            archive.writestr("other.json", b"{}")
        self.files[ENTRY] = jar.getvalue()
        with self.assertRaisesRegex(ValueError, "entry archive"):
            android.verify(VERSION)
        self.tools.assert_not_called()

    def test_signed_reference_must_bind_the_exact_index(self):
        for change in (
            {"name": "/other.json"},
            {"sha256": "0" * 64},
            {"numPackages": 3},
            {"size": 1},
        ):
            self.index(**change)
            with self.assertRaisesRegex(ValueError, "signed entry"):
                android.verify(VERSION)
        self.index()
        self.files[INDEX] = self.files[INDEX].replace(b"rally", b"other")
        with self.assertRaisesRegex(ValueError, "signed entry"):
            android.verify(VERSION)

    def test_stale_or_wrong_repository_and_unexpected_apps(self):
        for change in ({"timestamp": 123455}, {"address": "https://example.org/"}):
            with mock.patch.dict(self.repo, change), self.assertRaises(ValueError):
                self.index()
                android.verify(VERSION)
        self.packages["extra.app"] = {}
        self.index()
        with self.assertRaisesRegex(ValueError, "packages"):
            android.verify(VERSION)

    def test_fdroid_allows_only_stride_to_write_exercise(self):
        for app in apk.APPS:
            package = self.packages[f"here.sharpen.{app}"]
            manifest = next(iter(package["versions"].values()))["manifest"]
            expected = manifest["usesPermission"]
            write = {"name": "android.permission.health.WRITE_EXERCISE"}
            self.assertEqual(write in expected, app == "stride")
            for permissions in (
                [p for p in expected if p != write] if app == "stride" else [*expected, write],
                [*expected, {"name": "android.permission.health.READ_EXERCISE"}],
            ):
                with (
                    self.subTest(app=app, permissions=permissions),
                    mock.patch.dict(manifest, usesPermission=permissions),
                    self.assertRaisesRegex(ValueError, f"capabilities for {app}"),
                ):
                    self.index()
                    android.verify(VERSION)

    def test_fdroid_binds_every_file_and_manifest_to_its_release(self):
        package = self.packages["here.sharpen.stride"]
        versions = package["versions"]
        release = next(iter(versions.values()))
        other = signer("rally")
        for field, change in [
            (versions, {"extra": {}}),
            (package["metadata"], {"preferredSigner": other}),
            (release["file"], {"name": "/wrong.apk"}),
            (release["file"], {"size": 9}),
            (release["file"], {"sha256": "0" * 64}),
            (release["manifest"], {"versionCode": CODE - 1}),
            (release["manifest"], {"versionName": "1.2.2"}),
            (release["manifest"], {"signer": {"sha256": [other]}}),
            (
                release["manifest"],
                {
                    "usesPermission": [
                        {"name": "android.permission.REQUEST_INSTALL_PACKAGES"}
                    ]
                },
            ),
        ]:
            with (
                self.subTest(change=change),
                mock.patch.dict(field, change),
                self.assertRaises(ValueError),
            ):
                self.index()
                android.verify(VERSION)

    def test_duplicate_metadata_and_oversize_downloads(self):
        with self.assertRaises(ValueError):
            android.metadata(b'{"versionCode":1,"versionCode":2}')
        with self.assertRaises(ValueError):
            android.metadata(b'{"versionCode":NaN}')
        with self.assertRaises(ValueError):
            android.fetch(INDEX, 32)

    def test_redirects_only_for_github_release_storage(self):
        handler = android.ReleaseRedirect()
        github = Request(RELEASE + "/SHA256SUMS")
        asset = "https://release-assets.githubusercontent.com/sample"
        redirected = handler.redirect_request(github, None, 302, "", {}, asset)
        self.assertEqual(redirected.full_url, asset)
        for request, target in (
            (github, "https://example.org/"),
            (github, asset.replace("https", "http")),
            (Request(ENTRY), asset),
        ):
            with self.assertRaises(ValueError):
                handler.redirect_request(request, None, 302, "", {}, target)
