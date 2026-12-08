#!/usr/bin/env bash
# Ensures cargo is on PATH before Tauri runs. If rustup is installed but the
# current shell never sourced ~/.cargo/env, load it so a fresh terminal works.
set -euo pipefail

if ! command -v cargo >/dev/null 2>&1; then
  if [ -f "${CARGO_HOME:-$HOME/.cargo}/env" ]; then
    # shellcheck disable=SC1090
    source "${CARGO_HOME:-$HOME/.cargo}/env"
  fi
fi

if ! command -v cargo >/dev/null 2>&1; then
  cat >&2 <<'EOF'
Rust (cargo) is required for `tauri` but was not found on PATH.

Install once:
  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal
  source "$HOME/.cargo/env"

UI-only preview without Rust: npm run dev
EOF
  exit 1
fi

if [ "$#" -eq 0 ]; then
  exit 0
fi

exec "$@"
