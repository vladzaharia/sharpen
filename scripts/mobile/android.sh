#!/usr/bin/env bash
set -euo pipefail
cd android
[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ && "$CODE" =~ ^[1-9][0-9]*$ ]]
echo '621008afc4f5d59357fcf06ffa644dd5aade5e091bdc363742710445f73cdaf8  gradle/wrapper/gradle-wrapper.jar' | shasum -a 256 -c -
grep -Fxq 'distributionSha256Sum=b2e9488498a2495d12f499d55c9a16fc48b1961ef051d384e13276e333de9f9b' gradle/wrapper/gradle-wrapper.properties
gradle=(./gradlew --no-daemon --console=plain --max-workers=2 "-PversionCode=$CODE" "-PversionName=$VERSION")
if [[ "${1:-}" == instrumented ]]; then
  # Disconnect the emulator before Android can verify app links on install.
  [[ "${ANDROID_SERIAL:-}" =~ ^emulator-[0-9]+$ ]]
  adb -s "$ANDROID_SERIAL" shell cmd connectivity airplane-mode enable
  adb -s "$ANDROID_SERIAL" shell svc wifi disable
  [[ "$(adb -s "$ANDROID_SERIAL" shell cmd connectivity airplane-mode)" == enabled ]]
  result=0
  "${gradle[@]}" --continue :app:connectedStrideDirectDebugAndroidTest :app:connectedRallyPlayDebugAndroidTest || result=$?

  python3 - "$result" <<'PY'
import re
import sys
from pathlib import Path
from xml.etree import ElementTree

# The HTML report stays on the runner. Print only known test symbols and line
# numbers. Assertion messages, intent data and logcat can contain private values.
def failure(flavor, case, error):
    cls = case.get("classname", "").removeprefix("here.sharpen.mobile.")
    method = case.get("name", "")
    if not re.fullmatch(r"\w+Test", cls) or not re.fullmatch(r"\w+", method):
        return
    source = Path("app/src/androidTest/java/here/sharpen/mobile") / f"{cls}.java"
    if not source.is_file() or f"void {method}(" not in source.read_text():
        return
    trace = error.text or ""
    kind = "assertion failed" if trace.startswith(("java.lang.AssertionError", "org.junit.ComparisonFailure")) else error.tag
    lines = re.findall(rf"^\s*at here\.sharpen\.mobile\.{cls}\.[\w$]+\({cls}\.java:(\d+)\)", trace, re.M)
    where = " ".join(f"{cls}.java:{line}" for line in lines[:2])
    print(f"{flavor} {cls}.{method} {kind} {where}".rstrip())

status = int(sys.argv[1])
reports = Path("app/build/outputs/androidTest-results/connected/debug/flavors")
common = [
    "ShellTest", "GameAlertsTest", "DeviceBridgeTest", "CalendarProviderTest",
    "WidgetIntegrationTest", "LockWidgetTest", "SiteDataTest",
]
for flavor, suites in (
    ("strideDirect", [*common, "InstallerTest"]),
    ("rallyPlay", common),
):
    files = list((reports / flavor).glob("TEST-*.xml"))
    if len(files) != 1:
        print(f"{flavor}: expected one emulator report")
        status = 1
        continue
    results = ElementTree.parse(files[0])
    for case in results.iter("testcase"):
        for error in case:
            if error.tag in ("failure", "error"):
                failure(flavor, case, error)
                status = 1
    # AGP can report success after an adb failure with zero tests in its XML.
    if status:
        continue
    for name in suites:
        suite = results.find(f".//testsuite[@name='here.sharpen.mobile.{name}']")
        if suite is None or not suite.findall("testcase") or any(
            int(suite.attrib[key]) for key in ("errors", "failures", "skipped")
        ):
            raise SystemExit(f"{flavor}: missing or incomplete {name}")
        print(f"{flavor} {name}: {suite.attrib['tests']} passed")
sys.exit(status)
PY
  exit 0
fi
[[ $# == 0 ]]
"${gradle[@]}" \
  :app:test :app:lintAll \
  :app:assembleStrideDirectRelease :app:assembleRallyDirectRelease \
  :app:assembleStrideFdroidRelease :app:assembleRallyFdroidRelease \
  :app:verifyUnsignedPlayBundles
