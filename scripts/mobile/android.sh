#!/usr/bin/env bash
set -euo pipefail
cd android
[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ && "$CODE" =~ ^[1-9][0-9]*$ ]]
echo '621008afc4f5d59357fcf06ffa644dd5aade5e091bdc363742710445f73cdaf8  gradle/wrapper/gradle-wrapper.jar' | shasum -a 256 -c -
grep -Fxq 'distributionSha256Sum=b2e9488498a2495d12f499d55c9a16fc48b1961ef051d384e13276e333de9f9b' gradle/wrapper/gradle-wrapper.properties
./gradlew --no-daemon --console=plain --max-workers=2 "-PversionCode=$CODE" "-PversionName=$VERSION" \
  :app:test :app:lintAll \
  :app:assembleStrideDirectRelease :app:assembleRallyDirectRelease \
  :app:assembleStrideFdroidRelease :app:assembleRallyFdroidRelease \
  :app:bundleStridePlayRelease :app:bundleRallyPlayRelease
