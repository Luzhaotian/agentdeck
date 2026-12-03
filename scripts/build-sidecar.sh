#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

mkdir -p src-tauri/binaries

case "$(uname -m)" in
  arm64)
    bun build --compile --target=bun-darwin-arm64 daemon/src/index.ts \
      --outfile src-tauri/binaries/agentd-aarch64-apple-darwin
    ;;
  x86_64)
    bun build --compile --target=bun-darwin-x64 daemon/src/index.ts \
      --outfile src-tauri/binaries/agentd-x86_64-apple-darwin
    ;;
  *)
    echo "unsupported arch: $(uname -m)" >&2
    exit 1
    ;;
esac

echo "sidecar built into src-tauri/binaries/"
