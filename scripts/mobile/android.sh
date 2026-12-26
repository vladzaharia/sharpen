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
  # Read only after a failure, and only through the filter below.
  logs="$(mktemp -d)"
  trap 'rm -rf "$logs"' EXIT
  adb -s "$ANDROID_SERIAL" logcat -b main,crash -c
  result=0
  "${gradle[@]}" --continue :app:connectedStrideDirectDebugAndroidTest :app:connectedRallyPlayDebugAndroidTest || result=$?

  if [[ "$result" != 0 ]]; then
    adb -s "$ANDROID_SERIAL" logcat -b crash -d -v threadtime > "$logs/crash" || true
    adb -s "$ANDROID_SERIAL" logcat -b main -d -v threadtime -s TestRunner:I > "$logs/tests" || true
  fi

  python3 - "$result" "$logs" <<'PY'
import re
import sys
from pathlib import Path
from xml.etree import ElementTree

# The HTML report stays on the runner. Print only known test symbols, line numbers,
# exception classes, signal names and code frames. Assertion messages, exception
# messages, intent data and other log lines can contain private values.
def known(cls, method=None):
    cls = cls.removeprefix("here.sharpen.mobile.")
    if not re.fullmatch(r"\w+Test", cls):
        return None
    source = Path("app/src/androidTest/java/here/sharpen/mobile") / f"{cls}.java"
    if not source.is_file():
        return None
    if method is None:
        return cls
    if not re.fullmatch(r"\w+", method) or f"void {method}(" not in source.read_text():
        return None
    return f"{cls}.{method}"


THROWN = r"(?:[a-z]\w*\.)+[A-Z][\w$]*"


def failure(flavor, case, error):
    trace = error.text or ""
    cls = known(case.get("classname", ""))
    name = known(case.get("classname", ""), case.get("name", ""))
    if name is None:
        # A class that cannot load fails under a name that is not one of its tests.
        if cls and case.get("name") == "initializationError":
            causes = re.findall(rf"^Caused by: ({THROWN})", trace, re.M)
            print(f"{flavor} {cls} did not start {causes[-1] if causes else ''}".rstrip())
            return True
        return False
    kind = "assertion failed" if trace.startswith(("java.lang.AssertionError", "org.junit.ComparisonFailure")) else error.tag
    lines = re.findall(rf"^\s*at here\.sharpen\.mobile\.{cls}\.[\w$]+\({cls}\.java:(\d+)\)", trace, re.M)
    where = " ".join(f"{cls}.java:{line}" for line in lines[:2])
    print(f"{flavor} {name} {kind} {where}".rstrip())
    return True


def read(name):
    """Log lines as (writer's process id, message)."""
    path = Path(sys.argv[2]) / name
    if not path.is_file():
        return []
    line = re.compile(r"^\d\d-\d\d \S+\s+(\d+)\s+\d+ \w .*?: (.*)$")
    return [(m[1], m[2]) for m in map(line.match, path.read_text(errors="replace").splitlines()) if m]


def crashes():
    """What killed our own app, by flavor."""
    writers = {}
    for pid, message in read("crash"):
        writers.setdefault(pid, []).append(message)
    ran = read("tests")
    found = {}
    for writer, messages in writers.items():
        ours = None
        for message in messages:
            ours = ours or re.search(r"(?:^Process: |>>> )here\.sharpen\.(stride|rally)[\w.:]*(?:, PID: (\d+)| <<<)", message)
        if not ours:
            continue
        app = ours[2]
        why = []
        for message in messages:
            thrown = re.match(rf"(?:Caused by: )?({THROWN})(?::|$)", message)
            signal = re.match(r"signal \d+ \((SIG\w+)\)", message)
            java = re.fullmatch(r"\s*(at here\.sharpen\.[\w$.]+\((?:[\w$]+\.java(?::\d+)?|Unknown Source(?::\d+)?|Native Method)\))", message)
            native = re.match(r"\s*(#\d+) pc [0-9a-f]+\s+(?:\S*/)?([\w.+-]+)(?: \(offset \w+\))?(?: \(([\w$:~<>,.*&\[\] ()-]+)\+\d+\))?", message)
            process = re.match(r"pid: (\d+), tid: ", message)
            if process:
                app = process[1]
            if thrown:
                why.append(thrown[1])
            elif signal:
                why.append(signal[1])
            elif java:
                why.append("  " + java[1])
            elif native:
                why.append(f"  {native[1]} {native[2]} {native[3] or ''}".rstrip())
        during = None
        for pid, message in ran:
            started = re.fullmatch(r"started: (\w+)\(([\w.]+)\)", message)
            if pid == app and started:
                during = known(started[2], started[1]) or during
        flavor = "strideDirect" if ours[1] == "stride" else "rallyPlay"
        found.setdefault(flavor, []).append((during, why[:30]))
    return found


status = int(sys.argv[1])
died = crashes()
reports = Path("app/build/outputs/androidTest-results/connected/debug/flavors")
common = [
    "ShellTest", "GameAlertsTest", "DeviceBridgeTest", "CalendarProviderTest",
    "WidgetIntegrationTest", "LockWidgetTest", "SiteDataTest",
]
for flavor, suites in (
    ("strideDirect", [*common, "InstallerTest"]),
    ("rallyPlay", common),
):
    for during, why in died.get(flavor, []):
        print(f"{flavor}: the app stopped" + (f" during {during}" if during else ""))
        print("\n".join(why))
        status = 1
    files = list((reports / flavor).glob("TEST-*.xml"))
    if len(files) != 1:
        print(f"{flavor}: expected one emulator report")
        status = 1
        continue
    results = ElementTree.parse(files[0])
    failed = named = False
    for case in results.iter("testcase"):
        for error in case:
            if error.tag in ("failure", "error"):
                named = failure(flavor, case, error) or named
                failed = True
                status = 1
    if failed and not named and flavor not in died:
        print(f"{flavor}: a test failed under a name this script does not know")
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
