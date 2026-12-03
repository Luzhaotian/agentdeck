# AgentDeck

A macOS command deck for coding agents — one window to run Claude Code, Codex, Cursor Agent, Qoder and OpenCode, switch models mid-conversation, and review every change before it lands.

> Status: early prototype. The glass UI, the Tauri shell and a Bun sidecar are wired together; prompts stream from a real CLI agent (Claude Code) through the sidecar. Sessions are still in memory, approvals and worktrees are not implemented yet.

## Stack

- **Shell**: Tauri 2 (Rust) with native macOS vibrancy (`NSVisualEffectMaterial::UnderWindowBackground`)
- **UI**: React 19 + TypeScript + Vite 6 + Tailwind CSS v4, hand-rolled glass components, lucide icons
- **Daemon**: Bun HTTP + WebSocket sidecar (`daemon/src/index.ts`), token-authenticated on 127.0.0.1
- **Target**: macOS 13+, Developer ID signed and notarized DMG (not Mac App Store)

## Architecture

```
React UI
  │  invoke("daemon_info")  → { port, token }     (Tauri command)
  │  ws://127.0.0.1:<port>/ws?token=…             (streaming)
  ▼
agentd (Bun sidecar, spawned by the Rust shell)
  │  spawns a CLI agent, parses stream-json
  ▼
claude -p … --output-format stream-json --include-partial-messages
cursor-agent -p … --output-format stream-json --stream-partial-output
```

- The Rust shell (`src-tauri/src/lib.rs`) starts the sidecar with `AGENTD_PORT=0`, reads the first stdout line for `{ port, token }`, exposes it through the `daemon_info` command, and kills the child on exit.
- The sidecar watches its parent pid and exits if it gets reparented, so dev rebuilds do not leak orphaned processes.
- `src/lib/daemon.ts` opens one short-lived WebSocket per prompt; chunks are appended to the assistant message in `src/App.tsx`.

## Layout

```
agentdeck/
├── src/                 React UI (components, seed data, glass styles)
├── src/lib/daemon.ts    WebSocket client for the sidecar
├── daemon/src/index.ts  Bun sidecar: /health + WS prompt stream + CLI adapters
├── src-tauri/           Rust shell, vibrancy, sidecar supervision, bundle config
├── scripts/             build-sidecar.sh, make-icon.py
└── vite.config.ts       dev server on :1420
```

## Run

Prerequisites: Node 22+, Bun 1.3+, Rust (stable). Xcode command line tools are enough.

```bash
npm install
npm run daemon:build   # bun compile -> src-tauri/binaries/agentd-<triple>
npm run tauri dev      # native window
```

Browser-only preview (uses the mock reply path, no sidecar):

```bash
npm run dev            # http://localhost:1420
```

Sidecar only, for poking at the protocol:

```bash
npm run daemon:dev     # prints {"event":"listening","port":…,"token":…}
```

Rust, if missing:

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

`src-tauri/binaries/` is gitignored; run `npm run daemon:build` before `tauri build` (the `externalBin` entry expects `binaries/agentd-<triple>`).

Signing and notarization are configured through `APPLE_SIGNING_IDENTITY`, `APPLE_ID`, `APPLE_PASSWORD` and `APPLE_TEAM_ID`; `src-tauri/Entitlements.plist` already carries the JIT entitlements the Bun sidecar needs.

## Backends

| UI agent | Sidecar command | Notes |
| --- | --- | --- |
| Claude Code | `claude -p <text> --output-format stream-json --verbose --include-partial-messages` | Works; picks up whatever model the local Claude Code is configured with |
| Cursor Agent | `cursor-agent -p <text> --output-format stream-json --stream-partial-output --workspace <cwd>` | Adapter implemented; this account currently reports “No models available” |
| Codex / Qoder / OpenCode | — | Not wired yet |

The topbar model label is still cosmetic: the sidecar runs the CLI’s configured model and does not pass `--model` until the picker is mapped to real model ids.

## Roadmap

1. ~~Spawn the sidecar from the shell, random port + per-launch token, stream into the UI.~~
2. Map the model picker to real CLI model ids and show the model reported by the agent’s `init` event.
3. Real session store (SQLite via `bun:sqlite`), resume and virtual-session handoff on turn boundaries.
4. Approval bus (`session/request_permission`) and a diff/review pane backed by git worktrees.
5. ACP adapters (`initialize` → `session/new` → `session/prompt`, `session/update` events) for Qoder/OpenCode; Codex JSON mode.
6. Cancel button + process-group cleanup, then sign, notarize, staple, ship a DMG and a Homebrew cask.
