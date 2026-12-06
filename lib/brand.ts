export const APP_NAME = "Ascrivia"
export const APP_SLUG = "ascrivia"

export const STORAGE_KEYS = {
  theme: "ascrivia-theme",
  preferences: "ascrivia-preferences",
  readerPrefs: "ascrivia:reader-prefs",
  // The writer's sign-in, where Supabase stores it.
  auth: "ascrivia-auth",
} as const

export function readLocalStorage(key: string): string | null {
  if (typeof window === "undefined") return null

  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}
