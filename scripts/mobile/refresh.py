"""Re-render Pages only from the successful Android release still served there."""

import argparse
import hashlib
import io
import json
import os
import re
import subprocess
import sys
import tarfile
from pathlib import Path
from urllib.parse import quote
from zipfile import ZipFile

import apk
import verify_android as android
from apk import require

REPOSITORY = "vladzaharia/sharpen"
SITE = Path("_site")
MAX_ARCHIVE = 128 * 1024**2


def gh(path):
    return subprocess.check_output(["gh", "api", f"repos/{REPOSITORY}/actions/{path}"])


def release_artifact(name):
    """Verify the source, size and digest before opening a release archive."""
    require(name in {"github-pages", "unsigned-play-aabs"}, "Unexpected artifact name")
    runs = gh(
        "workflows/android.yml/runs?branch=main&event=workflow_dispatch"
        "&status=success&per_page=1"
    )
    candidates = json.loads(runs)["workflow_runs"]
    require(len(candidates) == 1, "No successful Android release on main")
    run = candidates[0]
    require(
        run["path"] == ".github/workflows/android.yml"
        and run["event"] == "workflow_dispatch"
        and run["head_branch"] == "main"
        and run["head_repository"]["full_name"] == REPOSITORY
        and run["conclusion"] == "success"
        and run["status"] == "completed"
        and re.fullmatch("[0-9a-f]{40}", run["head_sha"]),
        "Expected a successful Android release on main",
    )
    subprocess.run(
        ["git", "merge-base", "--is-ancestor", run["head_sha"], "HEAD"], check=True
    )
    listing = gh(f"runs/{run['id']}/artifacts?name={name}")
    artifacts = json.loads(listing)["artifacts"]
    require(
        len(artifacts) == 1 and not artifacts[0]["expired"],
        f"Latest Android {name} artifact is missing or expired",
    )
    artifact = artifacts[0]
    owner = artifact["workflow_run"]
    require(
        artifact["name"] == name
        and owner["id"] == run["id"]
        and owner["head_sha"] == run["head_sha"]
        and owner["head_branch"] == "main"
        and owner["head_repository_id"] == owner["repository_id"]
        and 0 < artifact["size_in_bytes"] <= MAX_ARCHIVE,
        f"Unexpected {name} artifact",
    )
    data = gh(f"artifacts/{artifact['id']}/zip")
    require(
        len(data) == artifact["size_in_bytes"]
        and "sha256:" + hashlib.sha256(data).hexdigest() == artifact["digest"],
        f"{name} artifact checksum mismatch",
    )
    code = 1000 + run["run_number"]
    print(
        f"Android build {code}, run {run['id']}, artifact {artifact['id']}",
        file=sys.stderr,
    )
    return code, data


def recover(site):
    code, data = release_artifact("github-pages")
    with ZipFile(io.BytesIO(data)) as archive:
        require(
            archive.namelist() == ["artifact.tar"]
            and archive.getinfo("artifact.tar").file_size <= MAX_ARCHIVE,
            "Unexpected Pages archive",
        )
        with (
            archive.open("artifact.tar") as raw,
            tarfile.open(fileobj=raw, mode="r:") as tar,
        ):
            require(all(m.isreg() or m.isdir() for m in tar), "Link or device in Pages")
            site.mkdir()
            tar.extractall(site, filter="data")
    return code


def inventory(site):
    return {
        path.relative_to(site).as_posix(): apk.sha(path)
        for path in sorted(site.rglob("*"))
        if path.is_file()
    }


def release(files):
    return {
        path: digest
        for path, digest in files.items()
        if path.startswith(("android/", "fdroid/")) and path != "fdroid/repo/index.html"
    }


def compare_live(files):
    for path, digest in files.items():
        limit = android.MAX_APK if path.endswith(".apk") else android.MAX_METADATA
        data = android.fetch(apk.BASE + "/" + quote(path), limit)
        require(hashlib.sha256(data).hexdigest() == digest, f"Pages differs at {path}")


def source(site):
    code = recover(site)
    files = release(inventory(site))
    require(
        {"fdroid/repo/entry.jar", "fdroid/repo/index-v2.json"} <= files.keys(),
        "Incomplete signed repository",
    )
    checksums = (site / "android/SHA256SUMS").read_text().splitlines()
    for app in apk.APPS:
        feed = android.metadata((site / f"android/{app}.json").read_bytes())
        require(feed["versionCode"] == code, f"Wrong Android build for {app}")
        for channel, folder in (("direct", "android"), ("fdroid", "fdroid/repo")):
            name = apk.filename(app, channel, code)
            digest = files[f"{folder}/{name}"]
            require(f"{digest}  {name}" in checksums, f"Bad checksum for {name}")
    compare_live(files)
    return files


def check(site, original):
    files = inventory(site)
    require(
        {"index.html", "fdroid/repo/index.html"} <= files.keys(),
        "Missing download page",
    )
    require(release(files) == original, "Rendering changed the Android release")
    return files


def verify(files):
    # The exact HTML contains the two TestFlight links checked by downloads.mjs.
    unchanged = release(files)
    expected = {
        apk.BASE + "/" + quote(path.removesuffix("index.html")): digest
        for path, digest in files.items()
        if path not in unchanged
    }
    read = android.waiting_reader(expected)
    for url in expected:
        read(url)
    compare_live(unchanged)
    print(f"Verified {len(files)} deployed files")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("step", choices=["source", "check", "verify"])
    task = parser.parse_args().step
    if task == "verify":
        verify(json.loads(os.environ["FILES"]))
    else:
        files = (
            source(SITE)
            if task == "source"
            else check(SITE, json.loads(os.environ["RELEASE"]))
        )
        with open(os.environ["GITHUB_OUTPUT"], "a") as output:
            print("files=" + json.dumps(files), file=output)
