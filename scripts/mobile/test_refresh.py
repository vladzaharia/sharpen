"""Offline checks for the Pages-only refresh. Nothing here leaves the runner."""

import hashlib
import io
import json
import tarfile
import tempfile
from pathlib import Path
from unittest import TestCase, mock
from urllib.parse import unquote
from zipfile import ZipFile

import apk
import refresh


def digest(data):
    return hashlib.sha256(data).hexdigest()


class Refresh(TestCase):
    def setUp(self):
        self.site = Path(self.enterContext(tempfile.TemporaryDirectory())) / "_site"
        self.api = self.enterContext(mock.patch.object(refresh, "gh"))
        self.git = self.enterContext(mock.patch.object(refresh.subprocess, "run"))
        self.fetch = self.enterContext(mock.patch.object(refresh.android, "fetch"))
        self.fetch.side_effect = self.public
        self.run = {
            "id": 42,
            "run_number": 2,
            "head_sha": "a" * 40,
            "head_branch": "main",
            "path": ".github/workflows/android.yml",
            "event": "workflow_dispatch",
            "head_repository": {"full_name": "vladzaharia/sharpen"},
            "conclusion": "success",
            "status": "completed",
        }
        self.live = {
            "index.html": b"old",
            "fdroid/repo/index.html": b"repository",
            "fdroid/repo/index-v2.json": b"index",
            "fdroid/repo/entry.jar": b"signed",
        }
        sums = []
        for app in ("stride", "rally"):
            self.live[f"android/{app}.json"] = b'{"versionCode":1002}'
            for name, folder in (
                (f"{app}-1002.apk", "android"),
                (f"{app}-fdroid-1002.apk", "fdroid/repo"),
            ):
                self.live[f"{folder}/{name}"] = name.encode()
                sums.append(f"{digest(name.encode())}  {name}\n")
        self.live["android/SHA256SUMS"] = "".join(sums).encode()
        self.stage()

    def public(self, url, *_):
        self.assertTrue(url.startswith(apk.BASE + "/"))
        key = unquote(url[len(apk.BASE) + 1 :])
        return self.live[key + "index.html" if not key or key.endswith("/") else key]

    def stage(self, **changes):
        raw = io.BytesIO()
        with tarfile.open(fileobj=raw, mode="w") as tar:
            for name, data in self.live.items():
                item = tarfile.TarInfo("./" + name)
                item.size = len(data)
                tar.addfile(item, io.BytesIO(data))
        blob = io.BytesIO()
        with ZipFile(blob, "w") as archive:
            archive.writestr("artifact.tar", raw.getvalue())
        data = blob.getvalue()
        artifact = {
            "id": 88,
            "name": "github-pages",
            "expired": False,
            "workflow_run": {
                "id": 42,
                "head_sha": "a" * 40,
                "head_branch": "main",
                "head_repository_id": 1,
                "repository_id": 1,
            },
            "size_in_bytes": len(data),
            "digest": "sha256:" + digest(data),
            **changes,
        }
        self.api.side_effect = [
            json.dumps({"workflow_runs": [self.run]}),
            json.dumps({"artifacts": [artifact]}),
            data,
        ]

    def test_play_uploads_have_their_own_release_archive(self):
        with self.assertRaisesRegex(ValueError, "Unexpected unsigned-play-aabs"):
            refresh.release_artifact("unsigned-play-aabs")
        self.stage(name="unsigned-play-aabs")
        code, data = refresh.release_artifact("unsigned-play-aabs")
        self.assertEqual(code, 1002)
        self.assertTrue(data)
        self.api.assert_any_call("runs/42/artifacts?name=unsigned-play-aabs")
        self.api.assert_called_with("artifacts/88/zip")
        self.fetch.assert_not_called()
        self.assertFalse(self.site.exists())

    def test_render_and_verify(self):
        original = refresh.source(self.site)
        self.git.assert_called_once_with(
            ["git", "merge-base", "--is-ancestor", self.run["head_sha"], "HEAD"],
            check=True,
        )
        self.api.assert_any_call("runs/42/artifacts?name=github-pages")
        self.api.assert_called_with("artifacts/88/zip")
        for path in ("index.html", "fdroid/repo/index.html", "styles.css"):
            self.live[path] = b"new"
            (self.site / path).write_bytes(b"new")
        files = refresh.check(self.site, original)
        refresh.verify(files)
        self.live["android/stride-1002.apk"] = b"replaced"
        with self.assertRaisesRegex(ValueError, "stride-1002"):
            refresh.verify(files)

    def test_forbid_wrong_source_even_if_successful(self):
        for key, value in (
            ("head_branch", "pr"),
            ("head_repository", {"full_name": "fork"}),
        ):
            with self.subTest(key=key), mock.patch.dict(self.run, {key: value}):
                self.stage()
                with self.assertRaisesRegex(ValueError, "on main"):
                    refresh.source(self.site)
        self.git.assert_not_called()
        self.fetch.assert_not_called()

    def test_missing_or_invalid_artifact_stops_before_extraction(self):
        for changes in ({"expired": True}, {"digest": "bad"}, {"name": "unsigned"}):
            with self.subTest(changes=changes):
                self.stage(**changes)
                with self.assertRaises(ValueError):
                    refresh.source(self.site)
                self.assertFalse(self.site.exists())
        self.fetch.assert_not_called()

    def test_reject_path_outside_site(self):
        self.live["../escaped"] = b"outside"
        self.stage()
        with self.assertRaises(tarfile.TarError):
            refresh.source(self.site)
        self.assertFalse((self.site.parent / "escaped").exists())
        self.fetch.assert_not_called()

    def test_reject_changed_original_checksum(self):
        self.live["android/stride-1002.apk"] = b"changed"
        self.stage()
        with self.assertRaisesRegex(ValueError, "Bad checksum"):
            refresh.source(self.site)
        self.fetch.assert_not_called()

    def test_reject_stale_release_and_changed_apk(self):
        self.live["android/rally.json"] = b'{"versionCode":1003}'
        with self.assertRaisesRegex(ValueError, "rally.json"):
            refresh.source(self.site)
        original = refresh.release(refresh.inventory(self.site))
        (self.site / "fdroid/repo/rally-fdroid-1002.apk").unlink()
        with self.assertRaisesRegex(ValueError, "changed"):
            refresh.check(self.site, original)
