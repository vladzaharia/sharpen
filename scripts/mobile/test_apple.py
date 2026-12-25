"""Verify release isolation with local property lists and simulated Xcode output."""

import io
import plistlib
import re
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest.mock import patch

from apple import (
    HEALTH_UNREAD, PROJECT, verify_health, verify_plans, verify_watch, verify_widget, xcode,
)


@patch.dict("os.environ", clear=True)
class SigningWarnings(unittest.TestCase):
    def test_fixed_reasons_stop_before_error_output_or_retry(self):
        for stdout, stderr, status, expected in (
            ("HTTP status: 401", "", 0, "HTTP 401"),
            ("", "http 403", 1, "HTTP 403"),
            ("", "HTTP status code: 401", 1, "HTTP 401"),
            ("HTTP status:", "401", 1, "HTTP 401"),
            ("HTTP/1.1 401 Unauthorized", "HTTP/2 403", 1, "HTTP 401, HTTP 403"),
            ("", "Revoke a certificate?", 0, "revocation warning"),
            ("", "Certificate revoked", 1, "revocation warning"),
            (
                "Revoking a certificate",
                "HTTP 403: HTTP 403",
                1,
                "HTTP 403, revocation warning",
            ),
        ):
            with self.subTest(expected=expected), patch("apple.subprocess.run") as run:
                run.return_value.returncode = status
                run.return_value.stdout = f"error: private detail {stdout}"
                run.return_value.stderr = stderr
                output = io.StringIO()
                with (
                    redirect_stdout(output),
                    redirect_stderr(output),
                    self.assertRaises(SystemExit) as stopped,
                ):
                    xcode(["archive"], [])
                self.assertEqual(
                    stopped.exception.code,
                    f"Signing authorization needs attention ({expected}). "
                    "Stopped without changing credentials.",
                )
                self.assertEqual(output.getvalue(), "")
                run.assert_called_once()

    @patch("apple.subprocess.run")
    def test_clean_build(self, run):
        run.return_value.returncode = 0
        run.return_value.stdout = "HTTP 200, build 401, HTTP 4030"
        run.return_value.stderr = ""
        xcode(["archive"], [])
        run.assert_called_once()

    @patch("apple.subprocess.run")
    def test_unrelated_failure_still_stops(self, run):
        run.return_value.returncode = 1
        run.return_value.stdout = "Build failed"
        run.return_value.stderr = ""
        with self.assertRaisesRegex(SystemExit, "Xcode signing or distribution failed"):
            xcode(["archive"], [])
        run.assert_called_once()


class WorkoutAccess(unittest.TestCase):
    def test_only_stride_exports_health_workouts(self):
        enabled = {"com.apple.developer.healthkit": True}
        write = {"NSHealthUpdateUsageDescription": "Save workout"}
        read = {"NSHealthShareUsageDescription": "Read workouts"}
        unread = {"NSHealthShareUsageDescription": HEALTH_UNREAD}
        stride, rally = "here.sharpen.stride", "here.sharpen.rally"
        verify_health(stride, {**write, **unread}, enabled)
        verify_health(rally, {}, {})
        for bundle, info, entitlements in (
            (stride, {}, enabled), (stride, write, enabled), (stride, unread, enabled),
            (stride, {**write, **unread}, {}), (stride, {**write, **read}, enabled),
            (stride, {**write, **unread}, {**enabled, "com.apple.developer.healthkit.background-delivery": True}),
            (stride, {**write, **unread}, {**enabled, "com.apple.developer.healthkit.access": ["health-records"]}),
            (rally, write, {}), (rally, {}, enabled), (rally, read, {}), (rally, unread, {}),
            (rally, {}, {"com.apple.developer.healthkit.access": []}),
        ):
            with self.subTest(bundle=bundle, info=info, entitlements=entitlements):
                with self.assertRaises(SystemExit):
                    verify_health(bundle, info, entitlements)

    def test_no_code_asks_to_read_health(self):
        with (PROJECT.parent / "Stride/Info.plist").open("rb") as file:
            self.assertEqual(plistlib.load(file)["NSHealthShareUsageDescription"], HEALTH_UNREAD)
        ios = PROJECT.parent
        # One file touches Health. A second one has to be named here on purpose.
        touching = {
            path.relative_to(ios).as_posix(): path.read_text()
            for path in ios.rglob("*.swift")
            if path.relative_to(ios).parts[0] != "Tests"
            and re.search(r"HealthKit|\bHK[A-Z]", path.read_text())
        }
        self.assertEqual(list(touching), ["Shared/HealthWorkout.swift"])
        [source] = touching.values()
        self.assertEqual(
            re.findall(r"requestAuthorization\(.*?\)", source, re.DOTALL),
            ["requestAuthorization(toShare: [type], read: [])"],
        )
        reading = re.compile(
            r"HK\w*Query|\.execute\(|earliestPermitted|HKObjectType\.(?!workoutType\(\))"
            r"|readTypes|dateOfBirth|biologicalSex|bloodType|fitzpatrickSkinType|wheelchairUse"
        )
        self.assertIsNone(reading.search(source))


class PlanAccess(unittest.TestCase):
    def test_calendar_for_both_and_personal_trip_permissions_for_stride(self):
        calendar = {"NSCalendarsFullAccessUsageDescription": "Sync events"}
        trip = {
            "NSLocationWhenInUseUsageDescription": "Estimate drive",
            "NSAlarmKitUsageDescription": "Set alarm",
            "NSRemindersFullAccessUsageDescription": "Keep duties",
        }
        stride, rally = "here.sharpen.stride", "here.sharpen.rally"
        verify_plans(stride, {**calendar, **trip})
        verify_plans(rally, calendar)
        for bundle in (stride, rally):
            with self.assertRaisesRegex(SystemExit, "calendar"):
                verify_plans(bundle, {})
        for key in trip:
            with self.subTest(key=key):
                incomplete = {**calendar, **trip}
                del incomplete[key]
                with self.assertRaisesRegex(SystemExit, key):
                    verify_plans(stride, incomplete)
                with self.assertRaisesRegex(SystemExit, key):
                    verify_plans(rally, {**calendar, key: trip[key]})


class WatchArchive(unittest.TestCase):
    def test_companion_required_for_stride_and_absent_from_rally(self):
        with tempfile.TemporaryDirectory() as name:
            parent = Path(name)
            verify_watch(parent, "here.sharpen.rally", {})
            with self.assertRaisesRegex(SystemExit, "one Apple Watch"):
                verify_watch(parent, "here.sharpen.stride", {})
            (parent / "Watch" / "RallyWatch.app").mkdir(parents=True)
            with self.assertRaisesRegex(SystemExit, "Only Stride"):
                verify_watch(parent, "here.sharpen.rally", {})

    def test_rejects_wrong_companion_version_identity_or_permissions(self):
        with tempfile.TemporaryDirectory() as name:
            parent = Path(name)
            child = parent / "Watch" / "StrideWatch.app"
            child.mkdir(parents=True)
            bundle = "here.sharpen.stride"
            shared = {"CFBundleVersion": "1", "CFBundleShortVersionString": "1.0", "CFBundleDisplayName": "Stride"}
            info = {
                **shared, "CFBundleIdentifier": bundle + ".watchkitapp", "WKApplication": True,
                "WKCompanionAppBundleIdentifier": bundle, "UIDeviceFamily": [4],
            }
            identity = {"application-identifier": "TEAM." + info["CFBundleIdentifier"]}

            def validate(plist, entitlements):
                (child / "Info.plist").write_bytes(plistlib.dumps(plist))
                verify_watch(parent, bundle, shared, "TEAM", lambda _: entitlements)

            validate(info, identity)
            for delta in ({"CFBundleVersion": "2"}, {"WKCompanionAppBundleIdentifier": "here.sharpen.rally"}):
                with self.assertRaises(SystemExit):
                    validate({**info, **delta}, identity)
            for delta in ({"application-identifier": "wrong"}, {"com.apple.developer.healthkit": True}):
                with self.assertRaises(SystemExit):
                    validate(info, {**identity, **delta})


class WidgetArchive(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.host = Path(folder.name)
        self.widget = self.host / "PlugIns" / "Game.appex"
        self.widget.mkdir(parents=True)
        self.bundle = "here.sharpen.stride"
        self.identity = f"TEAM.{self.bundle}"
        self.group = self.identity + ".glance"
        self.info = {
            "SharpenGlanceGroup": self.group,
            "NSSupportsLiveActivities": True,
            "CFBundleVersion": "1002",
            "CFBundleShortVersionString": "1.0.0",
        }
        self.child = {
            **self.info,
            "CFBundleIdentifier": self.bundle + ".widgets",
            "NSExtension": {"NSExtensionPointIdentifier": "com.apple.widgetkit-extension"},
        }
        self.app_values = self.values(self.identity)
        self.app_values["aps-environment"] = "development"
        self.extension = self.values(self.identity + ".widgets")

    def values(self, name):
        return {"application-identifier": name, "keychain-access-groups": [name, self.group]}

    def verify(self):
        (self.widget / "Info.plist").write_bytes(plistlib.dumps(self.child))
        verify_widget(
            self.host, self.bundle, "TEAM", self.info, self.app_values,
            lambda path: self.extension if path == self.widget else {},
        )

    def test_isolated_extension(self):
        self.verify()

    def test_widget_cannot_export_workouts(self):
        self.extension["com.apple.developer.healthkit"] = True
        with self.assertRaisesRegex(SystemExit, "Only Stride"):
            self.verify()

    def test_activity_updates_belong_to_the_host(self):
        self.app_values["aps-environment"] = "production"
        self.verify()
        del self.app_values["aps-environment"]
        with self.assertRaisesRegex(SystemExit, "parent app"):
            self.verify()
        self.app_values["aps-environment"] = "production"
        self.extension["aps-environment"] = "production"
        with self.assertRaisesRegex(SystemExit, "parent app"):
            self.verify()

    def test_foreign_or_extra_extension(self):
        self.child["CFBundleIdentifier"] = "here.sharpen.rally.widgets"
        with self.assertRaisesRegex(SystemExit, "identity"):
            self.verify()
        (self.widget.parent / "Extra.appex").mkdir()
        with self.assertRaisesRegex(SystemExit, "one widget"):
            self.verify()

    def test_unequal_versions(self):
        self.child["CFBundleVersion"] = "1"
        with self.assertRaisesRegex(SystemExit, "version"):
            self.verify()

    def test_foreign_read_access(self):
        for entitlement in (self.extension, self.app_values):
            entitlement["keychain-access-groups"].append("TEAM.here.sharpen.rally.glance")
            with self.assertRaisesRegex(SystemExit, "group"):
                self.verify()
            entitlement["keychain-access-groups"].pop()
