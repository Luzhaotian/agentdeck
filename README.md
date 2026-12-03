# AgentDeck

A macOS command deck for coding agents — one window to run Claude Code, Codex, Cursor Agent, Qoder and OpenCode, switch models mid-conversation, and review every change before it lands.

> Status: early scaffold. The glass UI and mock conversation flow are in place; the Tauri shell needs a Rust toolchain, and the daemon currently returns mock streaming replies.

## Stack

- **Shell**: Tauri 2 (Rust) with native macOS vibrancy (`NSVisualEffectMaterial::UnderWindowBackground`)
- **UI**: React 19 + TypeScript + Vite 6 + Tailwind CSS v4, hand-rolled glass components, lucide icons
- **Daemon**: Bun HTTP + WebSocket sidecar (`daemon/src/index.ts`), token-authenticated on 127.0.0.1
- **Target**: macOS 13+, Developer ID signed and notarized DMG (not Mac App Store)

## Layout

```
agentdeck/
├── src/                 React UI (components, mock data, glass styles)
├── daemon/src/index.ts  Bun sidecar: /health + WS prompt stream
├── src-tauri/           Rust shell, vibrancy, bundle config
├── scripts/             build-sidecar.sh, make-icon.py
└── vite.config.ts       dev server on :1420
```

## Run

```bash
npm install
npm run dev            # browser preview of the UI at http://localhost:1420
npm run daemon:dev     # sidecar only (prints the listening port + token)
npm run tauri dev      # native window (requires Rust, see below)
```

Rust is required for the native shell:

```bash
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal
source "$HOME/.cargo/env"
```

## Build

```bash
npm run build          # type-check + vite build
npm run daemon:build   # bun compile -> src-tauri/binaries/agentd-<triple>
npm run tauri build    # .app + .dmg in src-tauri/target/release/bundle
```

Signing and notarization are configured through `APPLE_SIGNING_IDENTITY`, `APPLE_ID`, `APPLE_PASSWORD` and `APPLE_TEAM_ID`; `src-tauri/Entitlements.plist` already carries the JIT entitlements the Bun sidecar needs.

## Roadmap

1. Wire the daemon sidecar into the shell (spawn on launch, random port + per-launch token).
2. Replace mock replies with ACP: `initialize` → `session/new` → `session/prompt`, stream `session/update` events.
3. Real session store (SQLite via `bun:sqlite`), resume and virtual-session handoff on turn boundaries.
4. Approval bus (`session/request_permission`) and a diff/review pane backed by git worktrees.
5. Agent adapters: `cursor-agent --output-format stream-json`, Codex JSON mode, Qoder ACP.
6. Sign, notarize, staple, ship a DMG and a Homebrew cask.
