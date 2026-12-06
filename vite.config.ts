import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const host = process.env.TAURI_DEV_HOST;

export default defineConfig({
  plugins: [react(), tailwindcss()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host ? { protocol: "ws", host, port: 1421 } : undefined,
    // Anything the app does not import must not trigger a reload: a full page
    // reload aborts the in-flight turn (the socket closes and the daemon kills
    // the child), so docs, sidecar sources, Rust code and stray worktrees are
    // all excluded from the watcher.
    watch: {
      ignored: [
        "**/src-tauri/**",
        "**/daemon/**",
        "**/.agentdeck/**",
        "**/*.md",
        // Editing a workflow reloaded the whole window five times in a row
        // while a release was being cut; the UI never imports these.
        "**/.github/**",
        // bun test rewrites nothing, but helper edits were reloading the window
        // mid-turn; neither tests nor scripts are ever imported by the UI.
        "**/tests/**",
        "**/scripts/**",
      ],
    },
  },
});
