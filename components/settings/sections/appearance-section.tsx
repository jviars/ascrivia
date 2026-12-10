"use client"

// Settings → Appearance: the same panes the writing room's Settings dialog shows for the app (its look and
// page, atmosphere, the companion and Lucy's switch, and the packs), here on the page. They keep their
// choices on this device, so they're yours alone.

import { useEffect, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { useTheme } from "next-themes"
import { AppearancePane } from "@/components/settings/app-panes"
import { AtmospherePane } from "@/components/settings/atmosphere-pane"
import { CompanionPane } from "@/components/settings/companion-pane"
import { PacksPane } from "@/components/settings/packs-pane"
import { Pills } from "@/components/settings/pills"
import {
  loadPreferences,
  normalizePaperAppearance,
  normalizeTheme,
  updatePreference,
  type AppTheme,
  type PaperAppearance,
  type UserPreferences,
} from "@/lib/user-preferences"

const VIEWS = [
  { value: "look", label: "Look" },
  { value: "atmosphere", label: "Atmosphere" },
  { value: "companion", label: "Companion" },
  { value: "packs", label: "Packs" },
] as const
type View = (typeof VIEWS)[number]["value"]

export default function AppearanceSection() {
  const router = useRouter()
  const params = useSearchParams()
  const { theme, setTheme } = useTheme()
  const [paperAppearance, setPaperAppearance] = useState<PaperAppearance>("matched")
  const [typewriterScrolling, setTypewriterScrolling] = useState(false)
  const [showPageLines, setShowPageLines] = useState(true)
  const [pageView, setPageView] = useState(false)
  const requested = params.get("view")
  const view: View = VIEWS.some((entry) => entry.value === requested) ? (requested as View) : "look"

  useEffect(() => {
    let cancelled = false
    loadPreferences()
      .then((prefs) => {
        if (cancelled) return
        setPaperAppearance(normalizePaperAppearance(prefs.paperAppearance))
        setTypewriterScrolling(prefs.typewriterScrolling === true)
        setShowPageLines(prefs.showPageLines !== false)
        setPageView(prefs.pageView === true)
      })
      .catch((error) => console.error("Failed to load preferences:", error))
    return () => {
      cancelled = true
    }
  }, [])

  const save = <K extends keyof UserPreferences>(key: K, value: UserPreferences[K]) => {
    void updatePreference(key, value).catch((error) => console.error(`Failed to save the ${key} preference:`, error))
  }

  const changeTheme = async (next: AppTheme) => {
    setTheme(next)
    await updatePreference("theme", next)
  }

  return (
    <div className="space-y-6">
      <Pills
        label="Which part of Appearance"
        value={view}
        options={VIEWS.map((entry) => ({ value: entry.value, label: entry.label }))}
        onChange={(next) => router.replace(`/settings?tab=appearance${next === "look" ? "" : `&view=${next}`}`, { scroll: false })}
      />
      {view === "look" ? (
        <AppearancePane
          theme={normalizeTheme(theme)}
          onThemeChange={(next) => void changeTheme(next)}
          paperAppearance={paperAppearance}
          onPaperAppearanceChange={(next) => {
            const value = normalizePaperAppearance(next)
            setPaperAppearance(value)
            save("paperAppearance", value)
          }}
          typewriterScrolling={typewriterScrolling}
          onTypewriterScrollingChange={(next) => {
            setTypewriterScrolling(next)
            save("typewriterScrolling", next)
          }}
          showPageLines={showPageLines}
          onShowPageLinesChange={(next) => {
            setShowPageLines(next)
            save("showPageLines", next)
          }}
          pageView={pageView}
          onPageViewChange={(next) => {
            setPageView(next)
            save("pageView", next)
          }}
        />
      ) : null}
      {view === "atmosphere" ? <AtmospherePane /> : null}
      {view === "companion" ? <CompanionPane /> : null}
      {view === "packs" ? <PacksPane /> : null}
      <p className="text-xs text-muted-foreground">Changes are saved as you make them.</p>
    </div>
  )
}
