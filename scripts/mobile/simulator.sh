#!/usr/bin/env bash
set -euo pipefail
node scripts/mobile/products.mjs
if [[ "${GITHUB_ACTIONS:-}" == true ]]; then
  dir="$(mktemp -d "$RUNNER_TEMP/xcodegen.XXXXXX")"
  curl --fail --silent --show-error --location 'https://github.com/yonaskolb/XcodeGen/releases/download/2.49.1/xcodegen.zip' -o "$dir/xcodegen.zip"
  echo "85a9fc411a8d0c1679093b9cd56f6cc4d6b360758eb8a0819cc730e10730f63b  $dir/xcodegen.zip" | shasum -a 256 -c -
  ditto -xk "$dir/xcodegen.zip" "$dir"
  export PATH="$dir/xcodegen/bin:$PATH"
fi
xcodegen --version | grep -F '2.49.1'
(cd ios && xcodegen generate)
git diff --exit-code -- ios/ android/products.properties
test -z "$(git ls-files --other --exclude-standard ios)"
udid="$(xcrun simctl list devices available -j | python3 -c '
import json,sys
devices=json.load(sys.stdin)["devices"]
phones=[d for os in sorted(devices,reverse=True) if "iOS-27-" in os for d in devices[os]
        if d["name"].startswith("iPhone") and d["isAvailable"]]
print(min(phones,key=lambda d: d["name"] != "iPhone 18 Pro")["udid"])')"
for app in Stride Rally; do
  # A test that waits for a system service for ever fails with its name instead of using up the job.
  # Each test is named as it starts, so that a job that is stopped shows where it stood.
  xcodebuild -project ios/Sharpen.xcodeproj -scheme "$app" -destination "platform=iOS Simulator,id=$udid" \
    -test-timeouts-enabled YES -default-test-execution-time-allowance 120 -maximum-test-execution-time-allowance 180 \
    -parallel-testing-enabled NO -derivedDataPath "$RUNNER_TEMP/DerivedData" CODE_SIGNING_ALLOWED=NO test |
    grep --line-buffered -E "^Test (Case|Suite)|error:|Fatal error|[Cc]rash|Restarting|Failing tests|^[[:space:]]+[A-Za-z]+Tests\.|\*\* "

  # An unsigned simulator app can run the tests, but iOS rejects its HTTPS
  # sign-in callback. Build one local Release slice for segedit without launching it.
  xcodebuild -quiet -project ios/Sharpen.xcodeproj -scheme "$app" -configuration Release \
    -destination "generic/platform=iOS Simulator" -derivedDataPath "$RUNNER_TEMP/DerivedData" ARCHS="$(uname -m)" build
  python3 -B - "$RUNNER_TEMP/DerivedData/Build/Products/Release-iphonesimulator/$app.app" <<'PY'
import json
import plistlib
import subprocess
import sys
from pathlib import Path

app = Path(sys.argv[1])
info = plistlib.loads((app / "Info.plist").read_bytes())
team = json.loads(Path("src/native-certificates.json").read_text())["appleTeam"]
bundle = "here.sharpen." + app.stem.lower()
host = info["Sharpen"]["host"]
# Simulator entitlements are embedded in the linked executable.
sys.path.insert(0, "scripts/mobile")
from apple import verify_health, verify_plans, verify_watch, verify_widget

def read_entitlements(product):
    data = plistlib.loads((product / "Info.plist").read_bytes())
    section = subprocess.run([
        "xcrun", "segedit", product / data["CFBundleExecutable"],
        "-extract", "__TEXT", "__entitlements", "/dev/stdout",
    ], stdout=subprocess.PIPE)
    if section.returncode:
        raise SystemExit(f"Could not read {product.stem} simulator entitlements")
    return plistlib.loads(section.stdout.rstrip(b"\0"))

entitlements = read_entitlements(app)
verify_widget(app, bundle, team, info, entitlements, read_entitlements)
verify_watch(app, bundle, info)
verify_health(bundle, info, entitlements)
verify_plans(bundle, info)
identity = entitlements.get("application-identifier")
if info["CFBundleIdentifier"] != bundle or identity != f"{team}.{bundle}":
    raise SystemExit(f"{app.stem} simulator identity does not match its public association")
domains = entitlements.get("com.apple.developer.associated-domains", [])
if sorted(domains) != [f"applinks:{host}", f"webcredentials:{host}"]:
    raise SystemExit(f"{app.stem} simulator is missing its exact sign-in domains")
print(f"Verified {app.stem} simulator identity, domains, Watch and Health access, and widget isolation")
PY
done
