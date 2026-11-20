#!/usr/bin/env bash
# Full release build, optionally for one ABI. For day-to-day JS work prefer
# fast-release.sh; for the universal release APK omit APP_ABI.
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

ARGS=(-I ../tools/gradle/aliyun.init.gradle --build-cache --parallel)
if [ -n "${APP_ABI:-}" ]; then
  ARGS+=("-PreactNativeArchitectures=${APP_ABI}")
fi
if [ "${GRADLE_OFFLINE:-0}" = "1" ]; then
  ARGS+=(--offline)
fi

"$GRADLE_BIN" assembleRelease "${ARGS[@]}" "$@"
