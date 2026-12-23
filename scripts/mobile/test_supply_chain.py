"""Checks on how CI installs tools and verifies dependencies. Text only, no network."""

import json
import re
import unittest
from pathlib import Path
from xml.etree import ElementTree

ROOT = Path(__file__).resolve().parents[2]
GITHUB = ROOT / ".github"
WORKFLOWS = [*GITHUB.glob("workflows/*.yml"), *GITHUB.glob("actions/*/action.yml")]


def text(path):
    return (ROOT / path).read_text()


class SupplyChain(unittest.TestCase):
    def test_every_action_is_pinned_to_a_commit(self):
        for file in WORKFLOWS:
            for use in re.findall(r"\buses:\s*(.+)", file.read_text()):
                if not use.startswith("./"):
                    self.assertRegex(use, r"^\S+@[0-9a-f]{40} # v\d", file.name)

    def test_the_repository_key_reaches_only_the_last_tool_step(self):
        feeds = text(".github/workflows/android.yml")
        feeds = feeds.split("\n  feeds:\n")[1].split("\n  release:\n")[0]
        before, after = feeds.split("secrets.FDROID_KEYSTORE_B64")
        self.assertIn("uses: ./.github/actions/fdroid-tools", before)
        self.assertIn("uses: ./.github/actions/setup", before)
        self.assertNotRegex(after, r"uses: \./|pip install|npm (ci|install)")
        self.assertEqual(after.count("secrets."), 1)

    def test_python_tools_install_only_from_hashed_locks(self):
        for file in WORKFLOWS:
            for line in re.findall(r".*\bpip install\b.*", file.read_text()):
                self.assertIn("--require-hashes", line, file.name)
                self.assertIn("--only-binary=:all:", line, file.name)
        for name in ("fdroid-requirements", "fdroid-build-requirements"):
            lock = text(f"scripts/mobile/{name}.txt").replace("\\\n", " ")
            pins = [x for x in lock.splitlines() if re.match(r"\s*[A-Za-z0-9]", x)]
            self.assertTrue(pins)
            for pin in pins:
                self.assertRegex(pin, r"^\S+==\S+ .*--hash=sha256:[0-9a-f]{64}")

    def test_npm_runs_only_the_allowed_install_scripts(self):
        installs = [
            line
            for file in WORKFLOWS
            for line in re.findall(r".*\bnpm (?:ci|install)\b.*", file.read_text())
        ]
        self.assertTrue(installs)
        for line in installs:
            self.assertIn("--ignore-scripts", line)
        allowed = json.loads(text("package.json"))["allowScripts"]
        for path, package in json.loads(text("package-lock.json"))["packages"].items():
            if package.get("hasInstallScript"):
                self.assertTrue(allowed.get(path.split("node_modules/")[-1]), path)

    def test_dependabot_watches_every_ecosystem_with_a_cooldown(self):
        config = text(".github/dependabot.yml")
        blocks = config.split("- package-ecosystem: ")[1:]
        self.assertEqual(
            sorted(block.split("\n")[0] for block in blocks),
            ["docker", "github-actions", "gradle", "npm", "pip"],
        )
        for block in blocks:
            self.assertIn("default-days: 7", block)
            self.assertIn("groups:", block)

    def test_gradle_verifies_checksums_on_both_build_hosts(self):
        ns = {"g": "https://schema.gradle.org/dependency-verification"}
        root = ElementTree.parse(ROOT / "android/gradle/verification-metadata.xml")
        self.assertEqual(root.findtext(".//g:verify-metadata", namespaces=ns), "true")
        names = [a.get("name") for a in root.iterfind(".//g:artifact", ns)]
        for host in ("linux", "osx"):
            self.assertTrue(
                any(re.fullmatch(rf"aapt2-.*-{host}\.jar", n) for n in names), host
            )


if __name__ == "__main__":
    unittest.main()
