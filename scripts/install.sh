#!/usr/bin/env bash
# Installs the latest unsigned AgentDeck build on macOS without a browser.
#
#   curl -fsSL https://raw.githubusercontent.com/Luzhaotian/agentdeck/main/scripts/install.sh | bash
#
# Options (env vars):
#   AGENTD_VERSION=v0.2.6   pin a tag instead of the latest release
#   AGENTD_DEST=/Applications
#
# The build is unsigned, so the quarantine flag has to be cleared; Gatekeeper
# cannot be avoided, only the browser download can.
set -euo pipefail

REPO="Luzhaotian/agentdeck"
DEST="${AGENTD_DEST:-/Applications}"

if [ "$(uname -s)" != "Darwin" ]; then
  echo "This script installs the macOS build. On Linux use the .deb or .AppImage" >&2
  echo "from https://github.com/${REPO}/releases; on Windows use the -setup.exe." >&2
  exit 1
fi

case "$(uname -m)" in
  arm64) arch=aarch64 ;;
  x86_64) arch=x64 ;;
  *) echo "Unsupported CPU: $(uname -m)" >&2; exit 1 ;;
esac

tag="${AGENTD_VERSION:-}"
if [ -z "$tag" ]; then
  # /releases/latest skips pre-releases; fall back to the newest release of any
  # kind so an early-adopter tag still resolves.
  tag="$(curl -fsSL "https://api.github.com/repos/${REPO}/releases/latest" \
    | sed -n 's/.*"tag_name": *"\([^"]*\)".*/\1/p' | head -1)"
  if [ -z "$tag" ]; then
    tag="$(curl -fsSL "https://api.github.com/repos/${REPO}/releases" \
      | sed -n 's/.*"tag_name": *"\([^"]*\)".*/\1/p' | head -1)"
  fi
fi
[ -n "$tag" ] || { echo "Could not resolve a release tag; set AGENTD_VERSION." >&2; exit 1; }

version="${tag#v}"
file="AgentDeck_${version}_${arch}.dmg"
url="https://github.com/${REPO}/releases/download/${tag}/${file}"
tmp="$(mktemp -d)"
mount="/Volumes/AgentDeck-$$"

cleanup() {
  hdiutil detach "$mount" -quiet 2>/dev/null || true
  rm -rf "$tmp"
}
trap cleanup EXIT

echo "Downloading ${file} (${tag})…"
curl -fL --retry 3 -o "$tmp/AgentDeck.dmg" "$url"

echo "Mounting…"
hdiutil attach -nobrowse -readonly -mountpoint "$mount" "$tmp/AgentDeck.dmg" >/dev/null
[ -d "$mount/AgentDeck.app" ] || { echo "AgentDeck.app not found in the image." >&2; exit 1; }

if [ -w "$DEST" ]; then
  rm -rf "$DEST/AgentDeck.app"
  cp -R "$mount/AgentDeck.app" "$DEST/"
else
  echo "Copying to ${DEST} (needs sudo)…"
  sudo rm -rf "$DEST/AgentDeck.app"
  sudo ditto "$mount/AgentDeck.app" "$DEST/AgentDeck.app"
fi

echo "Clearing the quarantine flag…"
if [ -w "$DEST/AgentDeck.app" ]; then
  xattr -dr com.apple.quarantine "$DEST/AgentDeck.app" 2>/dev/null || true
else
  sudo xattr -dr com.apple.quarantine "$DEST/AgentDeck.app" 2>/dev/null || true
fi

echo "Installed ${tag} to ${DEST}/AgentDeck.app"
echo "Opening…"
open -a "$DEST/AgentDeck.app" || true
echo
echo "AgentDeck only drives CLIs you have already installed and logged into"
echo "(claude, codex, cursor-agent, qoderclicn, opencode); it bundles none of them."
echo "You can also add an API key under Settings (⚙ in the sidebar)."