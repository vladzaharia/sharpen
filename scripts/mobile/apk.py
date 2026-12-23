"""Package only the signed, independently verified builds of Stride and Rally."""

import argparse
import base64
import hashlib
import json
import os
import re
import shutil
import subprocess
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CERTIFICATES = json.loads((ROOT / "src/native-certificates.json").read_text())
APPS = ("stride", "rally")
CHANNELS = ("direct", "fdroid")
HEALTH_PERMISSIONS = {
    "stride": ["android.permission.health.WRITE_EXERCISE"],
    "rally": [],
}
BASE = "https://vladzaharia.github.io/sharpen"
REPO = BASE + "/fdroid/repo"
FINGERPRINT = CERTIFICATES["fdroid"].replace(":", "")


def require(condition, message):
    if not condition:
        raise ValueError(message)


def sha(path):
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def tool(name):
    return str(Path(os.environ["ANDROID_HOME"]) / "build-tools/36.0.0" / name)


def check_version(code, name):
    require(1 <= code <= 2_100_000_000, "Invalid version code")
    require(
        len(name) <= 64
        and re.fullmatch(r"(0|[1-9][0-9]*)(\.(0|[1-9][0-9]*)){2}", name),
        "Expected X.Y.Z",
    )


def inspect(apk, app, channel, code, name, signed):
    require(app in APPS and channel in CHANNELS, "Unknown Android variant")
    check_version(code, name)
    require(
        apk.is_file()
        and not apk.is_symlink()
        and 0 < apk.stat().st_size <= 128 * 1024**2,
        "Invalid APK or size",
    )
    info = subprocess.check_output([tool("aapt"), "dump", "badging", apk], text=True)
    package = re.search(
        r"^package: name='([^']+)' versionCode='([0-9]+)' versionName='([^']+)'", info
    )
    require(
        package and package.groups() == ("here.sharpen." + app, str(code), name),
        "Unexpected APK identity or version",
    )
    require(
        "application-debuggable" not in info and "application-testOnly" not in info,
        "Development build",
    )
    require(
        ("android.permission.REQUEST_INSTALL_PACKAGES" in info)
        == (channel == "direct"),
        "Wrong installer capability",
    )
    require(
        not any(
            permission in info
            for permission in [
                "android.permission.INSTALL_PACKAGES",
                "android.permission.QUERY_ALL_PACKAGES",
                "android.permission.MANAGE_EXTERNAL_STORAGE",
            ]
        ),
        "Unexpected installer privilege",
    )
    health = re.findall(
        r"^uses-permission(?:-sdk-\d+)?: name='(android\.permission\.health\.[^']+)'",
        info,
        re.MULTILINE,
    )
    require(
        sorted(health) == HEALTH_PERMISSIONS[app],
        f"Wrong health permissions for {app}",
    )
    if signed:
        cert = subprocess.check_output(
            [
                tool("apksigner"),
                "verify",
                "--print-certs",
                "--min-sdk-version",
                "26",
                apk,
            ],
            text=True,
        )
        digests = re.findall(
            r"^Signer #\d+ certificate SHA-256 digest: ([0-9a-f]{64})$",
            cert,
            re.MULTILINE,
        )
        require(
            digests == [CERTIFICATES[app].replace(":", "").lower()],
            "Wrong signing certificate",
        )


def materialize(alias, directory):
    """Accept one scoped Actions secret or an existing local signing path."""
    if "KEYSTORE_B64" not in os.environ:
        require(
            os.environ.get("SHARPEN_ANDROID_KEY_ALIAS") == alias,
            "Unexpected signing alias",
        )
        file = Path(os.environ["SHARPEN_ANDROID_KEYSTORE"])
        os.environ["STORE_PASSWORD"] = os.environ.pop("SHARPEN_ANDROID_STORE_PASSWORD")
        os.environ["KEY_PASSWORD"] = os.environ.pop("SHARPEN_ANDROID_KEY_PASSWORD")
    else:
        file = directory / "release.jks"
        file.write_bytes(
            base64.b64decode(os.environ.pop("KEYSTORE_B64"), validate=True)
        )
        file.chmod(0o600)
    cert = subprocess.check_output(
        [
            "keytool",
            "-exportcert",
            "-alias",
            alias,
            "-keystore",
            file,
            "-storepass:env",
            "STORE_PASSWORD",
        ]
    )
    require(
        hashlib.sha256(cert).hexdigest()
        == CERTIFICATES[alias].replace(":", "").lower(),
        "The public certificate does not match this release",
    )
    return file


def filename(app, channel, code):
    return f"{app}{'-fdroid' if channel == 'fdroid' else ''}-{code}.apk"


def sign(app, code, name, source, dest):
    require(app in APPS, "Unknown Android app")
    dest.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as directory:
        key = materialize(app, Path(directory))
        for channel in CHANNELS:
            variant = app + channel.capitalize()
            apk = (
                source
                / variant
                / "release"
                / f"app-{app}-{channel}-release-unsigned.apk"
            )
            inspect(apk, app, channel, code, name, False)
            signed = dest / filename(app, channel, code)
            subprocess.run(
                [
                    tool("apksigner"),
                    "sign",
                    "--ks",
                    key,
                    "--ks-key-alias",
                    app,
                    "--ks-pass",
                    "env:STORE_PASSWORD",
                    "--key-pass",
                    "env:KEY_PASSWORD",
                    "--v4-signing-enabled",
                    "false",
                    "--out",
                    signed,
                    apk,
                ],
                check=True,
            )
            inspect(signed, app, channel, code, name, True)


def manifest(app, code, name, path, channel):
    check_version(code, name)
    require(app in APPS and channel in ("direct", "play"), "Invalid update channel")
    data = {
        "channel": channel,
        "versionName": name,
        "versionCode": code,
        "packageName": "here.sharpen." + app,
    }
    if channel == "direct":
        require(path.name == filename(app, "direct", code), "Wrong APK name")
        data.update(
            size=path.stat().st_size,
            sha256=sha(path),
            url=BASE + "/android/" + path.name,
        )
    return data


def publish_index(code, name, source, site):
    # Neither the release checksums nor the signed repository trust an APK filename.
    android = site / "android"
    android.mkdir(parents=True)
    checksums = []
    with tempfile.TemporaryDirectory() as directory:
        private = Path(directory)
        index = private / "repo"
        metadata = private / "metadata"
        index.mkdir()
        metadata.mkdir()
        shutil.copyfile(
            ROOT / "public/app-icons/launcher/512.png", private / "icon.png"
        )
        for app in APPS:
            for channel in CHANNELS:
                apk = source / filename(app, channel, code)
                inspect(apk, app, channel, code, name, True)
                checksums.append(f"{sha(apk)}  {apk.name}\n")
                if channel == "direct":
                    shutil.copyfile(apk, android / apk.name)
                    distribution = os.getenv(app.upper() + "_UPDATES") or "direct"
                    data = manifest(app, code, name, apk, distribution)
                    (android / f"{app}.json").write_text(
                        json.dumps(data, indent=2) + "\n"
                    )
                else:
                    shutil.copyfile(apk, index / apk.name)
                    app_id = "here.sharpen." + app
                    summary = (
                        "Game days and attendance for players"
                        if app == "stride"
                        else ("Lineups and availability for captains and alternates")
                    )
                    locale = metadata / app_id / "en-US"
                    locale.mkdir(parents=True)
                    product = "player" if app == "stride" else "gameday"
                    shutil.copyfile(
                        ROOT / f"public/app-icons/{product}/512.png",
                        locale / "icon.png",
                    )
                    # JSON strings are also YAML scalars. Avoid implicit booleans and dates.
                    (metadata / f"{app_id}.yml").write_text(
                        f"Name: {app.title()}\nSummary: {summary}\n"
                        f"WebSite: {BASE}/\nCategories:\n  - Sports & Health\n"
                        f"CurrentVersion: '{name}'\nCurrentVersionCode: {code}\n"
                    )
        (source / "SHA256SUMS").write_text("".join(sorted(checksums)))
        shutil.copyfile(source / "SHA256SUMS", android / "SHA256SUMS")
        key = materialize("fdroid", private)
        config = {
            "repo_url": REPO,
            "repo_name": "Sharpen",
            "repo_icon": "icon.png",
            "repo_description": "Stride and Rally",
            "archive_older": 0,
            "make_current_version_link": False,
            "keystore": str(key),
            "repo_keyalias": "fdroid",
            "keystorepass": os.environ.pop("STORE_PASSWORD"),
            "keydname": "CN=Sharpen fdroid, O=Sharpen",
        }
        config["keypass"] = config["keystorepass"]
        os.environ.pop("KEY_PASSWORD", None)
        (private / "config.yml").write_text(
            "".join(f"{key}: {json.dumps(value)}\n" for key, value in config.items())
        )
        (private / "config.yml").chmod(0o600)
        # Keep the repository keystore/config out of Pages and out of logs.
        result = subprocess.run(
            ["fdroid", "update"],
            cwd=private,
            capture_output=True,
            text=True,
            check=False,
        )
        if result.returncode:
            tail = (result.stdout + result.stderr).replace(config["keypass"], "***")[
                -1600:
            ]
            raise RuntimeError(tail)
        for jar in ("entry.jar", "index-v1.jar"):
            subprocess.run(
                ["jarsigner", "-verify", index / jar],
                check=True,
                stdout=subprocess.DEVNULL,
            )
        packages = json.loads((index / "index-v2.json").read_text())["packages"]
        require(
            set(packages) == {"here.sharpen." + app for app in APPS},
            "Missing app in F-Droid index",
        )
        for app in APPS:
            versions = packages["here.sharpen." + app]["versions"]
            require(
                set(versions) == {sha(index / filename(app, "fdroid", code))},
                "F-Droid published unexpected releases",
            )
        require(
            not any(
                file.is_symlink() or file.suffix in (".env", ".jks", ".p8", ".yml")
                for file in index.rglob("*")
            ),
            "Unexpected output in public feed",
        )
        shutil.copytree(
            index, site / "fdroid/repo", ignore=shutil.ignore_patterns("status")
        )
    (site / ".nojekyll").touch()


def check_published(code, name, signed, release, pages):
    """Every APK about to be published is the signed build, under its pinned certificate."""

    def apks(folder):
        return {
            file.relative_to(folder).as_posix(): file
            for file in folder.rglob("*")
            if file.suffix.lower() == ".apk"
        }

    variants = {
        filename(app, channel, code): (app, channel)
        for app in APPS
        for channel in CHANNELS
    }
    built = apks(signed)
    require(set(built) == set(variants), "Unexpected signed APKs")
    digests = {file: sha(path) for file, path in built.items()}
    sums = "".join(sorted(f"{digest}  {file}\n" for file, digest in digests.items()))
    folders = {"direct": "android/", "fdroid": "fdroid/repo/"}
    for folder, listing, layout in (
        (release, "SHA256SUMS", {file: file for file in variants}),
        (
            pages,
            "android/SHA256SUMS",
            {folders[channel] + file: file for file, (_, channel) in variants.items()},
        ),
    ):
        found = apks(folder)
        require(set(found) == set(layout), "Unexpected APKs to publish")
        for path, file in layout.items():
            inspect(found[path], *variants[file], code, name, True)
            require(sha(found[path]) == digests[file], "An APK differs from its build")
        require((folder / listing).read_text() == sums, "Wrong checksum list")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("task", choices=["sign", "index", "verify"])
    parser.add_argument("--app", choices=APPS)
    parser.add_argument("--code", type=int, required=True)
    parser.add_argument("--name", required=True)
    parser.add_argument("--source", type=Path, required=True)
    parser.add_argument("--dest", type=Path, required=True)
    parser.add_argument("--pages", type=Path)
    args = parser.parse_args()
    os.umask(0o077)
    check_version(args.code, args.name)
    if args.task == "sign":
        sign(args.app, args.code, args.name, args.source, args.dest)
    elif args.task == "verify":
        check_published(args.code, args.name, args.source, args.dest, args.pages)
    else:
        publish_index(args.code, args.name, args.source, args.dest)
