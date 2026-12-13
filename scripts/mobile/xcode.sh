#!/usr/bin/env bash
set -euo pipefail
# Prefer the installed 27.2 SDK. xcode-27 also provides earlier 27 builds.
for app in /Applications/Xcode_27.2.app /Applications/Xcode_27.1.app /Applications/Xcode.app; do
  [[ -x "$app/Contents/Developer/usr/bin/xcodebuild" ]] || continue
  export DEVELOPER_DIR="$app/Contents/Developer"
  if [[ "$(xcodebuild -version | head -1)" == 'Xcode 27.'* ]]; then
    xcodebuild -version
    echo "DEVELOPER_DIR=$DEVELOPER_DIR" >> "$GITHUB_ENV"
    exit 0
  fi
done
echo "::error::An Xcode 27 SDK is required."
exit 1
