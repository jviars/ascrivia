// The page colors in each reader's Appearance: Paper, Sepia, Night (the dark page) and the app's Theme, each a
// tile with "Aa" in its own colors.

import { READER_THEMES, type ReaderTheme } from "@/lib/reader-book"
import { cn } from "@/lib/utils"

export function ThemeRow({ theme, onChange }: { theme: ReaderTheme; onChange: (theme: ReaderTheme) => void }) {
  return (
    <div className="e-reader-theme-row" role="radiogroup" aria-label="Page theme">
      {READER_THEMES.map((entry) => (
        <button
          key={entry.id}
          type="button"
          className={cn("e-reader-theme-chip e-reader-tile", `theme-${entry.id}`, theme === entry.id && "is-active")}
          onClick={() => onChange(entry.id)}
          aria-pressed={theme === entry.id}
        >
          <span className="e-reader-tile-aa" aria-hidden="true">
            Aa
          </span>
          {entry.label}
        </button>
      ))}
    </div>
  )
}
