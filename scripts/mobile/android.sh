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
  "${gradle[@]}" :app:connectedStrideDirectDebugAndroidTest :app:connectedRallyPlayDebugAndroidTest

  # AGP can report success after an adb failure with zero tests in its XML.
  python3 - <<'PY'
from pathlib import Path
from xml.etree import ElementTree

reports = Path("app/build/outputs/androidTest-results/connected/debug/flavors")
for flavor, suites in (
    ("strideDirect", ["ShellTest", "InstallerTest"]),
    ("rallyPlay", ["ShellTest"]),
):
    files = list((reports / flavor).glob("TEST-*.xml"))
    if len(files) != 1:
        raise SystemExit(f"{flavor}: expected one emulator report")
    results = ElementTree.parse(files[0])
    for name in suites:
        suite = results.find(f".//testsuite[@name='here.sharpen.mobile.{name}']")
        if suite is None or not suite.findall("testcase") or any(
            int(suite.attrib[key]) for key in ("errors", "failures", "skipped")
        ):
            raise SystemExit(f"{flavor}: missing or incomplete {name}")
        print(f"{flavor} {name}: {suite.attrib['tests']} passed")
PY
  exit 0
fi
[[ $# == 0 ]]
"${gradle[@]}" \
  :app:test :app:lintAll \
  :app:assembleStrideDirectRelease :app:assembleRallyDirectRelease \
  :app:assembleStrideFdroidRelease :app:assembleRallyFdroidRelease \
  :app:bundleStridePlayRelease :app:bundleRallyPlayRelease
