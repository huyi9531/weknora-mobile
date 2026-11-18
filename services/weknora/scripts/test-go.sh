#!/usr/bin/env bash
# Run WeKnora Go tests with the compiler runtime DLL directory first on Windows.
# Git Bash often puts Git's MinGW libstdc++-6.dll before the WinLibs runtime used
# by cgo, which makes gojieba crash during package initialization.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

if [[ "$(go env GOOS)" == "windows" ]]; then
  if compiler="$(command -v gcc 2>/dev/null)"; then
    compiler_bin="$(dirname "$compiler")"
    export PATH="$compiler_bin:$PATH"
  fi
fi

exec go test "$@"
