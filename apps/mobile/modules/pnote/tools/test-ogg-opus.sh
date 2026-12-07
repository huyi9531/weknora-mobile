#!/usr/bin/env bash
# Verifies the Ogg Opus wrapper without a Mac: gcc compiles the same C file the
# pod ships, and ffprobe acts as an independent reader of the produced container.
#
# usage: apps/mobile/modules/pnote/tools/test-ogg-opus.sh
set -euo pipefail

module_dir="$(cd "$(dirname "$0")/.." && pwd)"
repo_root="$(cd "$module_dir/../../../.." && pwd)"
real_ogg="$repo_root/libs/mobile/shared/features/pnote/assets/mock-note.ogg"
work_dir="$(mktemp -d)"
cc_bin="${CC:-}"
if [ -z "$cc_bin" ]; then
  if command -v cc >/dev/null 2>&1; then cc_bin=cc; else cc_bin=gcc; fi
fi

cleanup() { rm -rf "$work_dir"; }
trap cleanup EXIT

if [ ! -f "$real_ogg" ]; then
  echo "FAIL missing sample ogg: $real_ogg" >&2
  exit 1
fi

"$cc_bin" -std=c11 -Wall -Wextra -Werror -O1 \
  -o "$work_dir/ogg-opus-test" \
  "$module_dir/tools/ogg-opus-test.c" \
  "$module_dir/ios/OggOpus.c"

"$work_dir/ogg-opus-test" "$real_ogg" "$work_dir/wrapped.ogg"

if command -v ffprobe >/dev/null 2>&1; then
  probe="$(ffprobe -v error -show_entries stream=codec_name,channels -show_entries format=duration \
    -of default=noprint_wrappers=1 "$work_dir/wrapped.ogg")"
  echo "$probe" | sed 's/^/     ffprobe: /'

  echo "$probe" | grep -qx 'codec_name=opus' || { echo "FAIL ffprobe: codec is not opus" >&2; exit 1; }
  echo "$probe" | grep -qx 'channels=1' || { echo "FAIL ffprobe: channel count is not 1" >&2; exit 1; }
  echo "$probe" | grep -qx 'duration=2.000000' || { echo "FAIL ffprobe: duration is not 2.000000" >&2; exit 1; }
  echo "ok   ffprobe: opus / mono / 2.000000s"
else
  echo "skip ffprobe (not installed); container checks still ran"
fi

echo "ok   ogg opus wrapper"
