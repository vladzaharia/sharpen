"""Read the public Android release and verify the APKs and both update channels."""

import argparse
import hashlib
import json
import os
import re
import subprocess
import tempfile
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
        # Do not log a redirected URL with its temporary query parameters.
        raise ValueError(f"HTTP {error.code} for {url}") from error
    except (OSError, HTTPException) as error:
        raise ValueError(f"Download failed for {url}") from error
    require(0 < len(data) <= limit, f"Unexpected file size for {url}")
    return data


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


def signed_entry(path):
    path.write_bytes(fetch(apk.REPO + "/entry.jar"))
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


def repository(directory):
    entry = signed_entry(directory / "entry.jar")
    payload = fetch(apk.REPO + "/index-v2.json")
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
            "android.permission.INTERNET",
            f"here.sharpen.{app}.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION",
        ],
        f"Wrong F-Droid capabilities for {app}",
    )


def verify(version):
    apk.check_version(1, version)
    release = RELEASE + version
    with tempfile.TemporaryDirectory() as work:
        directory = Path(work)
        packages = repository(directory)
        feeds = {app: metadata(fetch(f"{DIRECT}/{app}.json")) for app in apk.APPS}
        code = feeds[apk.APPS[0]]["versionCode"]
        require(type(code) is int, "Invalid version code")
        apk.check_version(code, version)
        for app, feed in feeds.items():
            require(
                feed["channel"] == "direct"
                and feed["versionName"] == version
                and type(feed["versionCode"]) is int
                and feed["versionCode"] == code
                and type(feed["size"]) is int,
                f"Wrong or stale direct feed for {app}",
            )
        sums = fetch(release + "/SHA256SUMS")
        lines = sums.splitlines()
        require(
            fetch(DIRECT + "/SHA256SUMS") == sums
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
                    expected = apk.manifest(app, code, version, path, channel)
                    require(feeds[app] == expected, f"Wrong direct feed for {app}")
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


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--version", required=True)
    args = parser.parse_args()
    if not os.environ.get("ANDROID_HOME"):
        parser.error("Set ANDROID_HOME to the Android SDK directory.")
    try:
        build, checksums = verify(args.version)
    except (KeyError, TypeError, BadZipFile, json.JSONDecodeError) as error:
        parser.exit(1, f"Invalid Android publication metadata: {error}\n")
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        parser.exit(1, f"Android verification failed: {error}\n")
    print(
        f"Verified Android {args.version} (build {build}) on GitHub, direct and F-Droid"
    )
    print(checksums, end="")
