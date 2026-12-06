/**
 * Environment detection utilities
 */

// The operating system, for showing the right keyboard shortcuts.
export function getPlatform(): "windows" | "macos" | "linux" | "unknown" {
  if (typeof window === "undefined") return "unknown"

  const platform = navigator.platform.toLowerCase()
  if (platform.includes("win")) return "windows"
  if (platform.includes("mac")) return "macos"
  if (platform.includes("linux")) return "linux"

  return "unknown"
}
