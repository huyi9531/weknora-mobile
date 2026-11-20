#!/usr/bin/env bash
# Rebuild only the JS bundle, then repackage. Use this for JS/UI-only changes;
# native code changes still need build-release.sh (or a full assembleRelease).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT/android"

export JAVA_HOME="${JAVA_HOME:-D:/software/jdk-21.0.12.1+1}"
export ANDROID_HOME="${ANDROID_HOME:-D:/Android/Sdk}"
export SENTRY_DISABLE_AUTO_UPLOAD="${SENTRY_DISABLE_AUTO_UPLOAD:-true}"

GRADLE_BIN="${GRADLE_BIN:-$(find "$HOME/.gradle/wrapper/dists/gradle-9.3.1-bin" -path '*/gradle-9.3.1/bin/gradle' | head -1)}"
if [ -z "$GRADLE_BIN" ] || [ ! -x "$GRADLE_BIN" ]; then
  GRADLE_BIN="./gradlew"
fi

COMMON=(-I ../tools/gradle/aliyun.init.gradle --build-cache --parallel)
if [ -n "${APP_ABI:-}" ]; then
  COMMON+=("-PreactNativeArchitectures=${APP_ABI}")
fi
if [ "${GRADLE_OFFLINE:-0}" = "1" ]; then
  COMMON+=(--offline)
fi

# --rerun-tasks is intentional here: the Expo bundle task does not reliably
# declare every JS source as an input. Restrict it to the bundle task so the
# native C++ compile graph is not rebuilt.
"$GRADLE_BIN" :app:createBundleReleaseJsAndAssets --rerun-tasks "${COMMON[@]}" "$@"
"$GRADLE_BIN" :app:assembleRelease "${COMMON[@]}" "$@"
