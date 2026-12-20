"""Read the public Android release and verify the APKs and both update channels."""

import argparse
import hashlib
import json
import os
import re
import subprocess
import tempfile
import time
from http.client import HTTPException
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, build_opener
from zipfile import BadZipFile, ZipFile

import apk
from apk import require

RELEASE = "https://github.com/vladzaharia/sharpen/releases/download/android-v"
DIRECT = apk.BASE + "/android"
MAX_APK = 128 * 1024**2
MAX_METADATA = 1024**2


class ReleaseRedirect(HTTPRedirectHandler):
    """GitHub redirects public release downloads to its temporary asset URLs."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        target = urlsplit(newurl)
        require(
            req.full_url.startswith(RELEASE)
            and target.scheme == "https"
            and target.netloc
            in (
                "release-assets.githubusercontent.com",
                "objects.githubusercontent.com",
            ),
            "Unexpected download redirect",
        )
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def fetch(url, limit=MAX_METADATA):
    # Every URL here is constructed locally. Never follow a link from a feed.
    try:
        with build_opener(ReleaseRedirect()).open(url, timeout=30) as response:
            require(response.status == 200, f"Unexpected response for {url}")
            data = response.read(limit + 1)
    except HTTPError as error:
        error.close()
        # Do not log a redirected URL with its temporary query parameters.
        if error.code == 404:
            raise FileNotFoundError(f"HTTP 404 for {url}") from error
        raise ValueError(f"HTTP {error.code} for {url}") from error
    except (OSError, HTTPException) as error:
        raise ValueError(f"Download failed for {url}") from error
    require(0 < len(data) <= limit, f"Unexpected file size for {url}")
    return data


def pages_reader(checksums):
    """Wait only for the exact metadata uploaded by this Pages deployment."""
    if checksums is None:
        return fetch
    expected = {}
    for line in checksums.splitlines():
        digest, _, path = line.partition("  ")
        require(re.fullmatch("[0-9a-f]{64}", digest), "Invalid Pages digest")
        url = apk.BASE + "/" + path
        require(url not in expected, "Duplicate Pages file")
        expected[url] = digest
    require(
        set(expected)
        == {
            *(f"{DIRECT}/{app}.json" for app in apk.APPS),
            DIRECT + "/SHA256SUMS",
            apk.REPO + "/entry.jar",
            apk.REPO + "/index-v2.json",
        },
        "Unexpected Pages metadata",
    )
    return waiting_reader(expected)


def waiting_reader(expected):
    # Share ten minutes of polling across all files. A failed signature,
    # wrong channel, APK mismatch or transport error is never retried.
    remaining = 20

    def read(url):
        nonlocal remaining
        digest = expected[url]
        while True:
            try:
                data = fetch(url)
            except FileNotFoundError:
                pass
            else:
                if hashlib.sha256(data).hexdigest() == digest:
                    return data
            require(remaining, f"Pages did not publish the expected {url}")
            remaining -= 1
            print(f"Waiting for Pages to publish {url}", flush=True)
            time.sleep(30)

    return read


def metadata(data):
    def unique(pairs):
        result = dict(pairs)
        require(len(result) == len(pairs), "Duplicate feed key")
        return result

    def invalid_number(_):
        raise ValueError("Invalid JSON number")

    value = json.loads(
        data.decode("utf-8"), object_pairs_hook=unique, parse_constant=invalid_number
    )
    require(isinstance(value, dict), "Expected a JSON object")
    return value


def signed_entry(path, data):
    path.write_bytes(data)
    with ZipFile(path) as jar:
        # Only the signed index reference and its signing metadata belong here.
        names = {
            "entry.json",
            "META-INF/MANIFEST.MF",
            "META-INF/FDROID.SF",
            "META-INF/FDROID.RSA",
        }
        require(
            len(jar.namelist()) == len(names)
            and set(jar.namelist()) == names
            and sum(item.file_size for item in jar.infolist()) <= MAX_METADATA,
            "Unexpected F-Droid entry archive",
        )
        # API 23 checks the JAR signature and every payload digest without
        # requiring an AndroidManifest.xml. An unsigned entry must fail here.
        result = subprocess.check_output(
            [
                apk.tool("apksigner"),
                "verify",
                "--min-sdk-version",
                "23",
                "--max-sdk-version",
                "23",
                "-Werr",
                "--print-certs",
                path,
            ],
            text=True,
        )
        signers = re.findall(
            r"^Signer #\d+ certificate SHA-256 digest: (.+)$",
            result,
            re.MULTILINE,
        )
        require(
            signers == [apk.FINGERPRINT.lower()], "Wrong F-Droid signing certificate"
        )
        return metadata(jar.read("entry.json"))


def repository(directory, read):
    entry = signed_entry(directory / "entry.jar", read(apk.REPO + "/entry.jar"))
    payload = read(apk.REPO + "/index-v2.json")
    index = entry["index"]
    require(
        type(entry["version"]) is int
        and 20000 <= entry["version"] < 30000
        and type(index["size"]) is int
        and type(index["numPackages"]) is int
        and index["name"] == "/index-v2.json"
        and index["sha256"] == hashlib.sha256(payload).hexdigest()
        and index["size"] == len(payload)
        and index["numPackages"] == len(apk.APPS),
        "F-Droid index does not match the signed entry",
    )
    data = metadata(payload)
    repo = data["repo"]
    require(
        repo["address"] == apk.REPO
        and type(entry["timestamp"]) is int
        and type(repo["timestamp"]) is int
        and repo["timestamp"] == entry["timestamp"] > 0,
        "Wrong or stale F-Droid repository",
    )
    packages = data["packages"]
    require(
        set(packages) == {"here.sharpen." + app for app in apk.APPS},
        "Unexpected F-Droid packages",
    )
    return packages


def verify_fdroid(package, app, path, digest, code, version):
    signer = apk.CERTIFICATES[app].replace(":", "").lower()
    versions = package["versions"]
    require(set(versions) == {digest}, f"Unexpected F-Droid releases for {app}")
    release = versions[digest]
    file = release["file"]
    manifest = release["manifest"]
    require(
        type(file["size"]) is int
        and file["size"] == path.stat().st_size
        and file["name"] == "/" + path.name
        and file["sha256"] == digest
        and type(manifest["versionCode"]) is int
        and manifest["versionCode"] == code
        and manifest["versionName"] == version
        and manifest["signer"]["sha256"] == [signer]
        and package["metadata"]["preferredSigner"] == signer,
        f"Wrong F-Droid file, version or signer for {app}",
    )
    permissions = sorted(item["name"] for item in manifest["usesPermission"])
    require(
        permissions
        == [
            "android.permission.ACCESS_NETWORK_STATE",
            "android.permission.INTERNET",
            "android.permission.POST_NOTIFICATIONS",
            "android.permission.POST_PROMOTED_NOTIFICATIONS",
            "android.permission.READ_CALENDAR",
            "android.permission.RECEIVE_BOOT_COMPLETED",
            "android.permission.WRITE_CALENDAR",
            "android.permission.health.WRITE_EXERCISE",
            *(["com.android.alarm.permission.SET_ALARM"] if app == "stride" else []),
            f"here.sharpen.{app}.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION",
        ],
        f"Wrong F-Droid capabilities for {app}",
    )


def verify(version, play=(), *, published=None):
    apk.check_version(1, version)
    play = frozenset(play)
    require(play.issubset(apk.APPS), "Unknown Google Play product")
    channels = {app: "play" if app in play else "direct" for app in apk.APPS}
    read = pages_reader(published)
    release = RELEASE + version
    with tempfile.TemporaryDirectory() as work:
        directory = Path(work)
        packages = repository(directory, read)
        feeds = {app: metadata(read(f"{DIRECT}/{app}.json")) for app in apk.APPS}
        code = feeds[apk.APPS[0]]["versionCode"]
        require(type(code) is int, "Invalid version code")
        apk.check_version(code, version)
        for app, feed in feeds.items():
            require(
                feed["channel"] == channels[app]
                and feed["versionName"] == version
                and type(feed["versionCode"]) is int
                and feed["versionCode"] == code
                and (channels[app] == "play" or type(feed["size"]) is int),
                f"Wrong or stale {channels[app]} feed for {app}",
            )
        sums = fetch(release + "/SHA256SUMS")
        lines = sums.splitlines()
        require(
            read(DIRECT + "/SHA256SUMS") == sums
            and len(lines) == len(apk.APPS) * len(apk.CHANNELS),
            "Missing or different release checksums",
        )
        for app in apk.APPS:
            for channel in apk.CHANNELS:
                name = apk.filename(app, channel, code)
                path = directory / name
                path.write_bytes(fetch(f"{release}/{name}", MAX_APK))
                digest = apk.sha(path)
                require(
                    f"{digest}  {name}".encode() in lines,
                    f"Release checksum mismatch for {name}",
                )
                apk.inspect(path, app, channel, code, version, True)
                if channel == "direct":
                    # A Play handoff only changes the update feed. The signed
                    # direct installer must still match GitHub and Pages.
                    expected = apk.manifest(app, code, version, path, channels[app])
                    require(
                        feeds[app] == expected, f"Wrong {channels[app]} feed for {app}"
                    )
                    base = DIRECT
                else:
                    package = packages["here.sharpen." + app]
                    verify_fdroid(package, app, path, digest, code, version)
                    base = apk.REPO
                mirrored = fetch(f"{base}/{name}", path.stat().st_size)
                require(
                    hashlib.sha256(mirrored).hexdigest() == digest,
                    f"Different Pages download for {name}",
                )
        return code, sums.decode("ascii")


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("--version", required=True)
    parser.add_argument(
        "--play",
        action="append",
        choices=apk.APPS,
        default=[],
        help="Expect Google Play updates for this app. Repeat for both apps.",
    )
    parser.add_argument(
        "--wait-for-pages",
        metavar="CHECKSUMS",
        help="Wait for the Pages metadata checksums from the release workflow.",
    )
    args = parser.parse_args()
    if not os.environ.get("ANDROID_HOME"):
        parser.error("Set ANDROID_HOME to the Android SDK directory.")
    try:
        build, checksums = verify(
            args.version, args.play, published=args.wait_for_pages
        )
    except (KeyError, TypeError, BadZipFile, json.JSONDecodeError) as error:
        parser.exit(1, f"Invalid Android publication metadata: {error}\n")
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        parser.exit(1, f"Android verification failed: {error}\n")
    print(f"Verified Android {args.version} (build {build}) on GitHub and Pages")
    for app in apk.APPS:
        channel = "Google Play" if app in args.play else "direct"
        print(f"{app.title()} · {channel} update feed and F-Droid")
    print(checksums, end="")


if __name__ == "__main__":
    main()
