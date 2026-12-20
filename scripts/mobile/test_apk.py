"""Offline checks for the APK publication boundary. Android tools are mocked."""

import base64
import hashlib
import os
import tempfile
from pathlib import Path
from unittest import TestCase, mock

import apk


class Publication(TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.folder = Path(temp.name)
        self.file = self.folder / "stride-1001.apk"
        self.file.write_bytes(b"test-apk")
        self.write = "uses-permission: name='android.permission.health.WRITE_EXERCISE'\n"
        self.pkg = (
            "package: name='here.sharpen.stride' versionCode='1001' versionName='1.0.0'\n"
            + self.write
        )
        self.install = (
            "uses-permission: name='android.permission.REQUEST_INSTALL_PACKAGES'\n"
        )
        digest = apk.CERTIFICATES["stride"].replace(":", "").lower()
        self.signer = f"Signer #1 certificate SHA-256 digest: {digest}\n"

    def inspect(self, info, signer, channel="direct", app="stride"):
        with (
            mock.patch.dict(os.environ, {"ANDROID_HOME": "/mock"}, clear=True),
            mock.patch("subprocess.check_output", side_effect=[info, signer]),
        ):
            apk.inspect(self.file, app, channel, 1001, "1.0.0", True)

    def test_direct_update_is_bound_to_the_expected_artifact(self):
        self.assertEqual(
            apk.manifest("stride", 1001, "1.0.0", self.file, "direct"),
            {
                "versionCode": 1001,
                "versionName": "1.0.0",
                "channel": "direct",
                "packageName": "here.sharpen.stride",
                "size": 8,
                "sha256": hashlib.sha256(b"test-apk").hexdigest(),
                "url": "https://vladzaharia.github.io/sharpen/android/stride-1001.apk",
            },
        )
        for app, code in [("rally", 1001), ("stride", 1002), ("unknown", 1001)]:
            with self.subTest(app=app, code=code), self.assertRaises(ValueError):
                apk.manifest(app, code, "1.0.0", self.file, "direct")

    def test_play_switch_never_supplies_an_installer_or_url(self):
        self.assertEqual(
            apk.manifest("rally", 1100, "1.5.0", None, "play"),
            {
                "packageName": "here.sharpen.rally",
                "versionCode": 1100,
                "versionName": "1.5.0",
                "channel": "play",
            },
        )

    def test_only_official_channels_and_release_versions(self):
        for code, name, channel in [
            (0, "1.0.0", "play"),
            (2100000001, "1.0.0", "play"),
            (1001, "1.0.0-beta", "direct"),
            (1001, "01.0.0", "direct"),
            (1001, "1.0.0", "fdroid"),
            (1001, "1.0.0", "https://example.org/"),
        ]:
            with (
                self.subTest(code=code, name=name, channel=channel),
                self.assertRaises(ValueError),
            ):
                apk.manifest("stride", code, name, self.file, channel)

    def test_inspects_both_channels_and_rejects_wrong_install_permissions(self):
        self.inspect(self.pkg + self.install, self.signer)
        self.inspect(self.pkg, self.signer, "fdroid")
        with self.assertRaisesRegex(ValueError, "installer capability"):
            self.inspect(self.pkg, self.signer)
        with self.assertRaisesRegex(ValueError, "installer capability"):
            self.inspect(self.pkg + self.install, self.signer, "fdroid")

    def test_each_product_requires_its_own_health_permissions_and_signer(self):
        for app in apk.APPS:
            package = self.pkg.replace("stride", app).replace(self.write, "")
            expected = self.write if app == "stride" else ""
            digest = apk.CERTIFICATES[app].replace(":", "").lower()
            signer = f"Signer #1 certificate SHA-256 digest: {digest}\n"
            other = next(product for product in apk.APPS if product != app)
            wrong = apk.CERTIFICATES[other].replace(":", "").lower()
            for channel in apk.CHANNELS:
                info = package + (self.install if channel == "direct" else "")
                self.inspect(info + expected, signer, channel, app)
                with (
                    self.subTest(app=app, channel=channel),
                    self.assertRaisesRegex(ValueError, "signing certificate"),
                ):
                    self.inspect(info + expected, signer.replace(digest, wrong), channel, app)
                for permissions in (
                    "" if app == "stride" else self.write,
                    expected + self.write.replace("WRITE", "READ"),
                    expected + self.write.replace("WRITE_EXERCISE", "WRITE_HEART_RATE"),
                ):
                    with (
                        self.subTest(app=app, channel=channel, permissions=permissions),
                        self.assertRaisesRegex(ValueError, "health permissions"),
                    ):
                        self.inspect(info + permissions, signer, channel, app)

    def test_unsigned_extra_and_wrong_signers(self):
        wrong = apk.CERTIFICATES["rally"].replace(":", "").lower()
        for signer in (
            "",
            self.signer + self.signer.replace("#1", "#2"),
            "Signer #1 certificate SHA-256 digest: " + wrong,
        ):
            with (
                self.subTest(signer=signer),
                self.assertRaisesRegex(ValueError, "signing certificate"),
            ):
                self.inspect(self.pkg + self.install, signer)

    def test_no_debug_privileged_or_substituted_release(self):
        for header in (
            self.pkg.replace("stride", "rally"),
            self.pkg.replace("1001", "1002"),
            self.pkg.replace("1.0.0", "1.0.1"),
            self.pkg + "application-debuggable\n",
            self.pkg + "application-testOnly\n",
            self.pkg + "android.permission.INSTALL_PACKAGES\n",
            self.pkg + "android.permission.MANAGE_EXTERNAL_STORAGE\n",
            self.pkg + "android.permission.QUERY_ALL_PACKAGES\n",
        ):
            with self.subTest(header=header), self.assertRaises(ValueError):
                self.inspect(header + self.install, self.signer)

    def test_rejects_links_and_empty_files_before_invoking_android_tools(self):
        for linked in (False, True):
            self.file.unlink()
            if linked:
                target = self.folder / "target.apk"
                target.write_bytes(b"apk")
                self.file.symlink_to(target)
            else:
                self.file.touch()
            with (
                self.subTest(linked=linked),
                self.assertRaisesRegex(ValueError, "size"),
            ):
                self.inspect(self.pkg + self.install, self.signer)

    def test_wrong_repository_certificate_stops_index_signing(self):
        with (
            mock.patch.dict(
                os.environ,
                {"KEYSTORE_B64": base64.b64encode(b"fixture").decode()},
                clear=True,
            ),
            mock.patch("subprocess.check_output", return_value=b"a different key"),
            self.assertRaisesRegex(ValueError, "certificate"),
        ):
            apk.materialize("fdroid", self.folder)
