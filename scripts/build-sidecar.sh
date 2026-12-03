#!/usr/bin/env bash
# Compiles the Bun sidecar for the host platform (or AGENTD_TARGET platform) and
# names it with the Rust target triple Tauri expects for `bundle.externalBin`.
set -euo pipefail
cd "$(dirname "$0")/.."

mkdir -p src-tauri/binaries

case "${AGENTD_TARGET:-}" in
  "")
    os="$(uname -s)"
    arch="$(uname -m)"
    case "$os" in
      Darwin) platform=darwin ;;
      Linux) platform=linux ;;
      MINGW*|MSYS*|CYGWIN*) platform=windows ;;
      *) echo "unsupported OS: $os" >&2; exit 1 ;;
    esac
    ;;
  aarch64-apple-darwin) platform=darwin; arch=arm64 ;;
  x86_64-apple-darwin) platform=darwin; arch=x86_64 ;;
  x86_64-unknown-linux-gnu) platform=linux; arch=x86_64 ;;
  aarch64-unknown-linux-gnu) platform=linux; arch=aarch64 ;;
  x86_64-pc-windows-msvc) platform=windows; arch=x86_64 ;;
  aarch64-pc-windows-msvc) platform=windows; arch=aarch64 ;;
  *) echo "unsupported AGENTD_TARGET: ${AGENTD_TARGET}" >&2; exit 1 ;;
esac

case "$platform-$arch" in
  darwin-arm64)   triple=aarch64-apple-darwin;        bun_target=bun-darwin-arm64 ;;
  darwin-x86_64)  triple=x86_64-apple-darwin;         bun_target=bun-darwin-x64 ;;
  linux-x86_64)   triple=x86_64-unknown-linux-gnu;    bun_target=bun-linux-x64 ;;
  linux-aarch64)  triple=aarch64-unknown-linux-gnu;   bun_target=bun-linux-arm64 ;;
  windows-x86_64) triple=x86_64-pc-windows-msvc;      bun_target=bun-windows-x64 ;;
  windows-aarch64) triple=aarch64-pc-windows-msvc;    bun_target=bun-windows-arm64 ;;
  *) echo "unsupported platform: $platform-$arch" >&2; exit 1 ;;
esac

outfile="src-tauri/binaries/agentd-${triple}"
[ "$platform" = "windows" ] && outfile="${outfile}.exe"

echo "building agentd for ${triple} (${bun_target})"
bun build --compile --target="${bun_target}" daemon/src/index.ts --outfile "$outfile"
echo "sidecar built into $outfile"
