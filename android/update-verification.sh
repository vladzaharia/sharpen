#!/usr/bin/env bash
# Rewrite gradle/verification-metadata.xml after a dependency, plugin or Gradle change.
# Needs JDK 21 and ANDROID_HOME. It starts from an empty Gradle home, so nothing cached is skipped.
set -euo pipefail
cd "$(dirname "$0")"
home=$(mktemp -d)
trap 'rm -rf "$home"' EXIT
rm -f gradle/verification-metadata.xml
env -i PATH="$PATH" HOME="$HOME" JAVA_HOME="${JAVA_HOME:?}" ANDROID_HOME="${ANDROID_HOME:?}" \
  GRADLE_USER_HOME="$home" \
  ./gradlew --no-daemon --console=plain --max-workers=2 --no-configuration-cache --rerun-tasks \
  --write-verification-metadata sha256 \
  :app:test :app:lintAll \
  :app:assembleStrideDirectRelease :app:assembleRallyDirectRelease \
  :app:assembleStrideFdroidRelease :app:assembleRallyFdroidRelease \
  :app:verifyUnsignedPlayBundles \
  :app:assembleStrideDirectDebugAndroidTest :app:assembleRallyPlayDebugAndroidTest \
  :app:resolveForVerification
