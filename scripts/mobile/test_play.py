"""Offline tests for the two Play uploads. No real keystores or network calls."""

import hashlib
import os
import tempfile
import zipfile
from pathlib import Path
from unittest import TestCase, mock

import play


class PlayBundles(TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.source = self.root / "unsigned-play-aabs.zip"
        self.tool = self.root / "bundletool.jar"
        self.tool.write_bytes(b"fixture")
        self.bundle = self.root / "unsigned.aab"
        with zipfile.ZipFile(self.bundle, "w") as z:
            z.writestr("base/dex/classes.dex", b"test")
        self.pack()
        self.xml = b"""
          <manifest xmlns:android="http://schemas.android.com/apk/res/android"
           package="here.sharpen.stride" android:versionCode="1004" android:versionName="1.2.0">
            <application android:debuggable="false"/>
          </manifest>"""

    def pack(self):
        with zipfile.ZipFile(self.source, "w") as z:
            for product in ["stride", "rally"]:
                z.write(
                    self.bundle, f"{product}PlayRelease/app-{product}-play-release.aab"
                )
        self.digest = "sha256:" + hashlib.sha256(self.source.read_bytes()).hexdigest()

    def test_refuse_wrong_product_version_or_installer(self):
        play.check_manifest(self.xml, "stride", 1004, "1.2.0")
        for old, new in [
            (b"stride", b"rally"),
            (b"1004", b"1003"),
            (b"1.2.0", b"1.1.0"),
            (b"false", b"true"),
            (b'debuggable="false"', b'testOnly="true"'),
            (
                b"<application",
                b'<uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES"/><application',
            ),
        ]:
            with self.subTest(new=new), self.assertRaises(ValueError):
                play.check_manifest(self.xml.replace(old, new), "stride", 1004, "1.2.0")

    def test_archive_digest_contents_and_earlier_signatures(self):
        target = self.root / "copy.aab"
        play.unpack(self.source, self.digest, "stride", target)
        self.assertEqual(target.read_bytes(), self.bundle.read_bytes())
        with self.assertRaisesRegex(ValueError, "digest"):
            play.unpack(self.source, "sha256:" + "0" * 64, "stride", target)
        with zipfile.ZipFile(self.source, "a") as z:
            z.writestr("../elsewhere.aab", b"not an app")
        digest = "sha256:" + hashlib.sha256(self.source.read_bytes()).hexdigest()
        with self.assertRaisesRegex(ValueError, "contents"):
            play.unpack(self.source, digest, "stride", target)
        with zipfile.ZipFile(self.bundle, "a") as z:
            z.writestr("META-INF/OLD.SF", b"pre-signed")
        self.pack()
        with self.assertRaisesRegex(ValueError, "signature"):
            play.unpack(self.source, self.digest, "rally", self.root / "bad.aab")
        self.assertFalse((self.root / "bad.aab").exists())

    def sign(self):
        return play.sign(
            "stride", 1004, "1.2.0", self.source, self.digest, self.tool, self.root
        )

    @mock.patch("play.apk.materialize")
    def test_never_use_a_key_for_an_unchecked_tool_or_replace_a_release(self, key):
        with self.assertRaisesRegex(ValueError, "bundletool"):
            self.sign()
        destination = self.root / "stride-play-1004.aab"
        destination.write_bytes(b"already signed")
        with self.assertRaisesRegex(ValueError, "exists"):
            self.sign()
        key.assert_not_called()
        self.assertEqual(destination.read_bytes(), b"already signed")

    @mock.patch.dict(
        os.environ,
        {"STORE_PASSWORD": "fixture-pass", "KEY_PASSWORD": "fixture-key"},
        clear=True,
    )
    @mock.patch("play.apk.materialize", return_value=Path("stride.jks"))
    def test_wrong_identity_and_verification_failure_never_leave_a_signed_file(
        self, key
    ):
        with mock.patch.object(play, "TOOL_SHA", play.apk.sha(self.tool)):
            with (
                mock.patch(
                    "play.subprocess.check_output",
                    return_value=self.xml.replace(b"stride", b"rally"),
                ),
                self.assertRaisesRegex(ValueError, "identity"),
            ):
                self.sign()
            key.assert_not_called()
            calls = []

            def fake(argv, **kwargs):
                calls.append(argv)
                if "-signedjar" in argv:
                    Path(argv[argv.index("-signedjar") + 1]).write_bytes(b"signed")
                if "-verify" in argv:
                    self.assertIn("-strict", argv)
                    self.assertEqual(argv[-1], "stride")
                    raise ValueError("invalid signature")
                return self.xml

            with (
                mock.patch("play.subprocess.check_output", side_effect=fake),
                self.assertRaisesRegex(ValueError, "invalid signature"),
            ):
                self.sign()
            key.assert_called_once()
            self.assertNotIn("fixture-pass", str(calls))
            self.assertNotIn("fixture-key", str(calls))
            self.assertFalse((self.root / "stride-play-1004.aab").exists())

    @mock.patch.dict(
        os.environ,
        {"STORE_PASSWORD": "test-store", "KEY_PASSWORD": "test-key"},
        clear=True,
    )
    @mock.patch("play.apk.materialize", return_value=Path("stride.jks"))
    def test_signs_only_the_selected_bundle_and_never_overwrites_it(self, key):
        def invoke(argv, **kwargs):
            if argv[0] == "java":
                self.assertNotIn("STORE_PASSWORD", kwargs["env"])
                self.assertNotIn("KEY_PASSWORD", kwargs["env"])
                return self.xml
            if "-signedjar" in argv:
                self.assertEqual(Path(argv[-2]).read_bytes(), self.bundle.read_bytes())
                self.assertEqual(argv[-1], "stride")
                Path(argv[argv.index("-signedjar") + 1]).write_bytes(b"signed")
            else:
                self.assertIn("-strict", argv)
                self.assertNotIn("KEY_PASSWORD", kwargs["env"])
            return b""

        with (
            mock.patch.object(play, "TOOL_SHA", play.apk.sha(self.tool)),
            mock.patch("play.subprocess.check_output", side_effect=invoke),
        ):
            upload = self.sign()
            self.assertEqual(upload.name, "stride-play-1004.aab")
            self.assertEqual(upload.read_bytes(), b"signed")
            self.assertEqual(upload.stat().st_mode & 0o777, 0o600)
            with self.assertRaisesRegex(ValueError, "exists"):
                self.sign()
            key.assert_called_once()

    @mock.patch("play.refresh.release_artifact")
    def test_fetch_checks_the_workflow_build_number_and_returns_the_verified_digest(
        self, release
    ):
        data = self.source.read_bytes()
        release.return_value = (1004, data)
        target = self.root / "input.zip"
        with self.assertRaisesRegex(ValueError, "build"):
            play.fetch(1003, target)
        self.assertFalse(target.exists())
        self.assertEqual(play.fetch(1004, target), self.digest)
        release.assert_called_with("unsigned-play-aabs")
        self.assertEqual(target.read_bytes(), data)
        with self.assertRaises(FileExistsError):
            play.fetch(1004, target)
