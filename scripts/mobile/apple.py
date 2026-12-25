"""Sign a product archive on this Mac or in the TestFlight release environment."""

import argparse
import base64
import os
import plistlib
import re
import subprocess
import tempfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PROJECT = ROOT / "ios/Sharpen.xcodeproj"
READER = Path(__file__).with_name("asc.mjs")
HEALTH_UNREAD = (
    "Stride never reads your Apple Health data. "
    "It only saves the workouts you choose."
)


def require(condition, message):
    if not condition:
        raise SystemExit(message)


def xcode(args, credentials):
    # Xcode's command echo can include signing arguments. Never log it or
    # upload distribution logs, profiles, result bundles or credentials.
    environment = {
        key: value for key, value in os.environ.items() if not key.startswith("ASC_")
    }
    result = subprocess.run(
        ["xcodebuild", "-quiet", *args, *credentials],
        env=environment,
        check=False,
        capture_output=True,
        text=True,
    )
    log = f"{result.stdout}\n{result.stderr}"
    # Report only fixed categories, even when Xcode exits successfully.
    reasons = []
    for code in ("401", "403"):
        pattern = rf"\bHTTP(?:/\d+(?:\.\d+)?)?(?: status(?: code)?)?[\s:]+{code}\b"
        if re.search(pattern, log, re.IGNORECASE):
            reasons.append(f"HTTP {code}")
    if re.search(r"\brevok(?:e|ed|ing)\b", log, re.IGNORECASE):
        reasons.append("revocation warning")
    require(
        not reasons,
        f"Signing authorization needs attention ({', '.join(reasons)}). "
        "Stopped without changing credentials.",
    )
    if result.returncode:
        for line in log.splitlines():
            if "error:" not in line.lower() or "PRIVATE KEY" in line:
                continue
            for name in ("ASC_ISSUER_ID", "ASC_KEY_ID", "ASC_KEY_PATH"):
                line = line.replace(os.environ[name], "***")
            print(
                re.sub(r"\S+@\S+|[a-zA-Z0-9_.=-]{38,}|[a-f0-9-]{36}", "…", line)[:220]
            )
        raise SystemExit("Xcode signing or distribution failed")


def signed_entitlements(directory):
    return plistlib.loads(
        subprocess.check_output(
            ["codesign", "-d", "--entitlements", "-", "--xml", directory],
            stderr=subprocess.DEVNULL,
        )
    )


def verify_widget(directory, bundle, team, info, host_entitlements, read_entitlements):
    widgets = list((directory / "PlugIns").glob("*.appex"))
    require(len(widgets) == 1, "Expected one widget extension")
    widget = widgets[0]
    child = plistlib.loads((widget / "Info.plist").read_bytes())
    child_id = f"{bundle}.widgets"
    require(
        child["CFBundleIdentifier"] == child_id
        and child["NSExtension"]["NSExtensionPointIdentifier"] == "com.apple.widgetkit-extension"
        and info.get("NSSupportsLiveActivities") is True,
        "Unexpected widget identity or missing Live Activities",
    )
    for field in ("CFBundleVersion", "CFBundleShortVersionString"):
        require(child[field] == info[field], "Mismatched widget version")
    group = f"{team}.{bundle}.glance"
    widget_entitlements = read_entitlements(widget)
    verify_health(child_id, child, widget_entitlements)
    require(
        host_entitlements.get("aps-environment") in ("development", "production")
        and "aps-environment" not in widget_entitlements,
        "Only the parent app may register for Live Activity updates",
    )
    for product, props, values in (
        (bundle, info, host_entitlements),
        (child_id, child, widget_entitlements),
    ):
        identity = f"{team}.{product}"
        require(
            values.get("application-identifier") == identity
            and props.get("SharpenGlanceGroup") == group
            and set(values.get("keychain-access-groups", [])) == {identity, group},
            "Unexpected widget or app access group",
        )


def verify_health(bundle, info, entitlements):
    # App Store Connect refuses a Health app without both sentences, also one
    # that only writes. test_apple.py holds that no code asks to read.
    health = {
        key: value
        for key, value in entitlements.items()
        if key.startswith("com.apple.developer.healthkit")
    }
    if bundle == "here.sharpen.stride":
        require(
            health == {"com.apple.developer.healthkit": True}
            and info.get("NSHealthUpdateUsageDescription")
            and info.get("NSHealthShareUsageDescription") == HEALTH_UNREAD,
            "Missing write-only workout access",
        )
    else:
        require(
            not health
            and "NSHealthUpdateUsageDescription" not in info
            and "NSHealthShareUsageDescription" not in info,
            "Only Stride may export workouts",
        )


def verify_plans(bundle, info):
    require(info.get("NSCalendarsFullAccessUsageDescription"), "Missing hockey calendar access")
    for key in (
        "NSLocationWhenInUseUsageDescription",
        "NSAlarmKitUsageDescription",
        "NSRemindersFullAccessUsageDescription",
    ):
        if bundle == "here.sharpen.stride":
            require(info.get(key), f"Missing Stride permission description for {key}")
        else:
            require(key not in info, f"Unexpected Rally permission description for {key}")


def verify_watch(directory, bundle, info, team=None, read_entitlements=None):
    watches = list((directory / "Watch").glob("*.app"))
    if bundle != "here.sharpen.stride":
        require(not watches, "Only Stride may include an Apple Watch companion")
        return
    require(len(watches) == 1, "Expected one Apple Watch companion")
    watch = watches[0]
    child = plistlib.loads((watch / "Info.plist").read_bytes())
    identifier = bundle + ".watchkitapp"
    require(
        child.get("CFBundleIdentifier") == identifier
        and child.get("WKCompanionAppBundleIdentifier") == bundle
        and child.get("WKApplication") is True
        and child.get("UIDeviceFamily") == [4],
        "Unexpected Apple Watch companion",
    )
    for field in ("CFBundleVersion", "CFBundleShortVersionString", "CFBundleDisplayName"):
        require(child.get(field) == info[field], "Mismatched watch app or version")
    if read_entitlements:
        entitlements = read_entitlements(watch)
        verify_health(identifier, child, entitlements)
        require(
            entitlements.get("application-identifier") == f"{team}.{identifier}"
            and "aps-environment" not in entitlements
            and "com.apple.developer.associated-domains" not in entitlements,
            "Unexpected Apple Watch identity or capabilities",
        )


def verify(app, directory, version, code, team):
    subprocess.run(
        ["codesign", "--verify", "--deep", "--strict", directory], check=True
    )
    entitlements = signed_entitlements(directory)
    info = plistlib.loads((directory / "Info.plist").read_bytes())
    bundle = "here.sharpen." + app.lower()
    require(
        info["CFBundleIdentifier"] == bundle and info["CFBundleDisplayName"] == app,
        "Unexpected product",
    )
    require(
        info["CFBundleVersion"] == code
        and info["CFBundleShortVersionString"] == version,
        "Unexpected version",
    )
    require(
        entitlements["application-identifier"] == f"{team}.{bundle}",
        "Unexpected signing team",
    )
    verify_health(bundle, info, entitlements)
    verify_plans(bundle, info)
    verify_widget(directory, bundle, team, info, entitlements, signed_entitlements)
    verify_watch(directory, bundle, info, team, signed_entitlements)
    host = info["Sharpen"]["host"]
    require(
        set(entitlements["com.apple.developer.associated-domains"])
        == {"webcredentials:" + host, "applinks:" + host},
        "Missing or unexpected association",
    )
    require((directory / "PrivacyInfo.xcprivacy").is_file(), "Missing privacy manifest")


def distribute(app, version, code, output, mode):
    bundle = "here.sharpen." + app.lower()
    team = os.environ["APPLE_TEAM_ID"]
    require(team == "48H7CLBV8Y", "Unexpected signing team")
    require(
        re.fullmatch(r"[1-9][0-9]{0,8}", code)
        and re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", version),
        "Invalid version",
    )
    require(
        "PBXShellScript" not in (PROJECT / "project.pbxproj").read_text(),
        "Unreviewed signing phase",
    )
    require(
        ROOT not in output.parents and output != ROOT,
        "Keep release files outside the checkout",
    )
    ci = os.environ.get("GITHUB_ACTIONS") == "true"
    if ci:
        require(
            os.environ.get("GITHUB_WORKFLOW_REF")
            == "vladzaharia/sharpen/.github/workflows/ios-testflight.yml@refs/heads/main"
            and os.environ.get("GITHUB_EVENT_NAME") == "workflow_dispatch"
            and os.environ.get("GITHUB_REF_PROTECTED") == "true"
            and mode == "upload",
            "TestFlight only accepts a protected main dispatch",
        )
    output.mkdir(parents=True, exist_ok=True)
    archive = output / (app + ".xcarchive")
    require(not archive.exists(), "The archive already exists")
    with tempfile.TemporaryDirectory() as scratch:
        temp = Path(scratch)
        if ci:
            path = temp / "AuthKey.p8"
            path.write_bytes(
                base64.b64decode(os.environ.pop("ASC_KEY_P8_BASE64"), validate=True)
            )
            path.chmod(0o600)
            os.environ["ASC_KEY_PATH"] = str(path)
        require(
            all(
                os.environ.get(key)
                for key in ("ASC_KEY_ID", "ASC_ISSUER_ID", "ASC_KEY_PATH")
            ),
            "Missing App Store Connect credentials",
        )
        require(Path(os.environ["ASC_KEY_PATH"]).is_file(), "Missing signing key")
        auth = [
            "-allowProvisioningUpdates",
            "-authenticationKeyPath",
            os.environ["ASC_KEY_PATH"],
            "-authenticationKeyID",
            os.environ["ASC_KEY_ID"],
            "-authenticationKeyIssuerID",
            os.environ["ASC_ISSUER_ID"],
        ]
        if mode == "upload":
            subprocess.run(["node", READER, "check", app, code, version], check=True)
        print(f"Archiving {bundle} {version} ({code})", flush=True)
        xcode(
            [
                "-project",
                PROJECT,
                "-scheme",
                app,
                "-configuration",
                "Release",
                "-destination",
                "generic/platform=iOS",
                "-archivePath",
                archive,
                "-derivedDataPath",
                temp / "DerivedData",
                "DEVELOPMENT_TEAM=" + team,
                "CURRENT_PROJECT_VERSION=" + code,
                "MARKETING_VERSION=" + version,
                "archive",
            ],
            auth,
        )
        verify(
            app, archive / "Products/Applications" / (app + ".app"), version, code, team
        )
        if mode == "archive":
            return
        options = temp / "options.plist"
        options.write_bytes(
            plistlib.dumps(
                {
                    "teamID": team,
                    "method": "app-store-connect",
                    "signingStyle": "automatic",
                    "destination": mode,
                    "uploadSymbols": True,
                    "manageAppVersionAndBuildNumber": False,
                }
            )
        )
        xcode(
            [
                "-exportArchive",
                "-archivePath",
                archive,
                "-exportPath",
                output / app,
                "-exportOptionsPlist",
                options,
            ],
            auth,
        )
        if mode == "upload":
            subprocess.run(["node", READER, "distribute", app, code, version], check=True)
        else:
            with zipfile.ZipFile(output / app / (app + ".ipa")) as ipa:
                info = plistlib.loads(ipa.read(f"Payload/{app}.app/Info.plist"))
                require(
                    info["CFBundleIdentifier"] == bundle
                    and info["CFBundleVersion"] == code,
                    "Invalid IPA",
                )
                binary = temp / app
                binary.write_bytes(ipa.read(f"Payload/{app}.app/{info['CFBundleExecutable']}"))
                entitlements = signed_entitlements(binary)
                verify_health(bundle, info, entitlements)
                verify_plans(bundle, info)
                require(
                    entitlements.get("aps-environment") == "production",
                    "Missing production Live Activity entitlement",
                )
            print(f"Verified {app} distribution export and production push entitlement")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", choices=["archive", "export", "upload"])
    parser.add_argument("--app", choices=["Stride", "Rally"], required=True)
    parser.add_argument("--name", required=True)
    parser.add_argument("--code", required=True)
    parser.add_argument("--output", type=Path, required=True)
    options = parser.parse_args()
    os.umask(0o077)
    distribute(
        options.app, options.name, options.code, options.output.resolve(), options.mode
    )
