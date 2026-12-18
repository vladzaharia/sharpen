"""Sign one Play upload from the Android release workflow's verified artifact."""

import argparse
import hashlib
import io
import os
import re
import subprocess
import tempfile
import zipfile
from pathlib import Path
from xml.etree import ElementTree

import apk
import refresh
from apk import require

# google/bundletool, bundletool-all-1.18.3.jar
TOOL_SHA = "a099cfa1543f55593bc2ed16a70a7c67fe54b1747bb7301f37fdfd6d91028e29"
BUNDLES = {app: f"{app}PlayRelease/app-{app}-play-release.aab" for app in apk.APPS}
LIMIT = refresh.MAX_ARCHIVE


def fetch(code, source):
    build, data = refresh.release_artifact("unsigned-play-aabs")
    require(build == code, "Unexpected Android build")
    with source.open("xb") as file:
        file.write(data)
    return "sha256:" + hashlib.sha256(data).hexdigest()


def unpack(source, digest, app, target):
    require(app in BUNDLES, "Unknown app")
    require(
        source.is_file()
        and not source.is_symlink()
        and 0 < source.stat().st_size <= LIMIT,
        "Invalid release archive",
    )
    data = source.read_bytes()
    require(
        digest == "sha256:" + hashlib.sha256(data).hexdigest(), "Wrong artifact digest"
    )
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        require(
            sorted(archive.namelist()) == sorted(BUNDLES.values()),
            "Unexpected artifact contents",
        )
        record = archive.getinfo(BUNDLES[app])
        require(0 < record.file_size <= LIMIT, "Invalid bundle size")
        bundle = archive.read(record)
    with zipfile.ZipFile(io.BytesIO(bundle)) as z:
        names = z.namelist()
        require(len(set(names)) == len(names), "Duplicate bundle entry")
        require(
            sum(entry.file_size for entry in z.infolist()) <= LIMIT,
            "Expanded bundle is too large",
        )
        require(
            not any(
                re.fullmatch(r"META-INF/(SIG-.*|.*\.(SF|RSA|DSA|EC))", n, re.IGNORECASE)
                for n in names
            ),
            "Unexpected bundle signature",
        )
    with target.open("xb") as file:
        file.write(bundle)


def check_manifest(xml, app, code, name):
    manifest = ElementTree.fromstring(xml)
    android = "{http://schemas.android.com/apk/res/android}"
    require(
        manifest.get("package") == "here.sharpen." + app
        and manifest.get(android + "versionName") == name
        and manifest.get(android + "versionCode") == str(code),
        "Unexpected bundle identity or version",
    )
    application = manifest.find("application")
    require(
        application is not None
        and all(
            application.get(android + k, "false") == "false"
            for k in ("debuggable", "testOnly")
        ),
        "Development build",
    )
    forbidden = {
        "REQUEST_INSTALL_PACKAGES",
        "INSTALL_PACKAGES",
        "QUERY_ALL_PACKAGES",
        "MANAGE_EXTERNAL_STORAGE",
    }
    for entry in manifest:
        if entry.tag.startswith("uses-permission"):
            require(
                entry.get(android + "name", "").removeprefix("android.permission.")
                not in forbidden,
                "Unexpected installer privilege",
            )


def sign(app, code, name, source, digest, tool, output):
    apk.check_version(code, name)
    require(
        app in BUNDLES and output.is_dir() and not output.is_symlink(),
        "Invalid app or output directory",
    )
    destination = output / f"{app}-play-{code}.aab"
    require(not os.path.lexists(destination), "Upload already exists")
    require(
        tool.is_file() and not tool.is_symlink() and apk.sha(tool) == TOOL_SHA,
        "Unexpected bundletool",
    )
    with tempfile.TemporaryDirectory(dir=output) as folder:
        work = Path(folder)
        unsigned = work / "unsigned.aab"
        signed = work / "signed.aab"
        unpack(source, digest, app, unsigned)
        runner = ["java", "-jar", tool]
        # Bundle validation has no reason to access any signing credentials.
        env = {
            k: os.environ[k]
            for k in ("JAVA_HOME", "HOME", "PATH", "TMPDIR")
            if k in os.environ
        }
        subprocess.check_output([*runner, "validate", f"--bundle={unsigned}"], env=env)
        xml = subprocess.check_output(
            [*runner, "dump", "manifest", f"--bundle={unsigned}"], env=env
        )
        check_manifest(xml, app, code, name)

        # The original application key is also this app's registered Play upload key.
        key = apk.materialize(app, work)
        store = ["-keystore", key, "-storepass:env", "STORE_PASSWORD"]
        env["STORE_PASSWORD"] = os.environ["STORE_PASSWORD"]
        subprocess.check_output(
            [
                "jarsigner",
                *store,
                "-keypass:env",
                "KEY_PASSWORD",
                "-sigalg",
                "SHA256withRSA",
                "-digestalg",
                "SHA-256",
                "-signedjar",
                signed,
                unsigned,
                app,
            ],
            env={**env, "KEY_PASSWORD": os.environ["KEY_PASSWORD"]},
        )
        subprocess.check_output(
            ["jarsigner", "-verify", "-strict", *store, signed, app], env=env
        )
        # Publish the fully verified file once, even with competing invocations.
        signed.chmod(0o600)
        os.link(signed, destination)
    return destination


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    actions = parser.add_subparsers(required=True)
    download = actions.add_parser(
        "fetch", help="Download the latest successful main release before loading keys"
    )
    upload = actions.add_parser("sign", help="Sign one verified bundle offline")
    for command, function in ((download, fetch), (upload, sign)):
        command.set_defaults(function=function)
        command.add_argument("--code", type=int, required=True)
        command.add_argument(
            "--source", type=Path, required=True, help="Raw unsigned-play-aabs ZIP"
        )
    upload.add_argument("--app", choices=apk.APPS, required=True)
    upload.add_argument("--name", required=True)
    upload.add_argument("--digest", required=True, help="Expected SHA-256 from fetch")
    upload.add_argument(
        "--tool", type=Path, required=True, help="bundletool-all-1.18.3.jar"
    )
    upload.add_argument("--output", type=Path, required=True)
    args = vars(parser.parse_args())
    result = args.pop("function")(**args)
    print(result if isinstance(result, str) else f"{apk.sha(result)}  {result}")
