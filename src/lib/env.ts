export const isTauri =
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export function nowTime() {
  return new Date().toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}
