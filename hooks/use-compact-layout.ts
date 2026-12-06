"use client"

import { useEffect, useState } from "react"

/** Matches Tailwind `lg` — below this the three-pane workspace does not fit. */
export const COMPACT_LAYOUT_BREAKPOINT = 1024

export function useCompactLayout(): boolean | undefined {
  const [isCompact, setIsCompact] = useState<boolean | undefined>(undefined)

  useEffect(() => {
    const media = window.matchMedia(`(max-width: ${COMPACT_LAYOUT_BREAKPOINT - 1}px)`)
    const sync = () => setIsCompact(media.matches)
    sync()
    media.addEventListener("change", sync)
    return () => media.removeEventListener("change", sync)
  }, [])

  return isCompact
}
