"""Verify release isolation using local property lists only."""

import plistlib
import tempfile
import unittest
from pathlib import Path

from apple import verify_widget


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
