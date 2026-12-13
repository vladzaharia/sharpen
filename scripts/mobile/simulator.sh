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
  xcodebuild -quiet -project ios/Sharpen.xcodeproj -scheme "$app" -destination "platform=iOS Simulator,id=$udid" \
    -parallel-testing-enabled NO -derivedDataPath "$RUNNER_TEMP/DerivedData" CODE_SIGNING_ALLOWED=NO test
done
