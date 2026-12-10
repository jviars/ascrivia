"use client"

import { useEffect, useRef, useState, type ComponentType } from "react"
import { useTheme } from "next-themes"
import Link from "next/link"
import { ArrowUpRight, CircleCheck, CloudSun, Flame, FolderOpen, History, Info, Package, Palette, Printer, Tags } from "lucide-react"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { AboutPane, AppearancePane, ProjectsPane } from "@/components/settings/app-panes"
import { AtmospherePane } from "@/components/settings/atmosphere-pane"
import { CompanionPane } from "@/components/settings/companion-pane"
import { PacksPane } from "@/components/settings/packs-pane"
import { CompilePane } from "@/components/settings/compile-pane"
import { MetadataPane } from "@/components/settings/metadata-pane"
import { SnapshotsPane } from "@/components/settings/snapshots-pane"
import { SETTINGS_HREF } from "@/lib/settings-links"
import { normalizeTheme, type AppTheme, type PaperAppearance, updatePreference } from "@/lib/user-preferences"
import type { ProjectSettings } from "@/lib/project-types"
import { cn } from "@/lib/utils"

export type SettingsPaneId =
  | "appearance"
  | "atmosphere"
  | "companion"
  | "packs"
  | "projects"
  | "snapshots"
  | "metadata"
  | "compile"
  | "about"

type PaneScope = "app" | "project" | "none"

interface PaneDefinition {
  id: SettingsPaneId
  label: string
  icon: ComponentType<{ className?: string }>
  scope: PaneScope
}

const NAV_GROUPS: { label: string; panes: PaneDefinition[] }[] = [
  {
    label: "App",
    panes: [
      { id: "appearance", label: "Appearance", icon: Palette, scope: "app" },
      { id: "atmosphere", label: "Atmosphere", icon: CloudSun, scope: "app" },
      { id: "companion", label: "Companion", icon: Flame, scope: "app" },
      { id: "packs", label: "Packs", icon: Package, scope: "app" },
      { id: "projects", label: "Your projects", icon: FolderOpen, scope: "none" },
    ],
  },
  {
    label: "This project",
    panes: [
      { id: "snapshots", label: "Snapshots", icon: History, scope: "project" },
      { id: "metadata", label: "Metadata", icon: Tags, scope: "project" },
      { id: "compile", label: "Compile", icon: Printer, scope: "project" },
    ],
  },
]

const ABOUT_PANE: PaneDefinition = { id: "about", label: "About", icon: Info, scope: "none" }

interface SettingsDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  pane: SettingsPaneId
  onPaneChange: (pane: SettingsPaneId) => void
  // Left out outside the editor, where Settings shows only the app sections.
  projectName?: string
  projectSettings?: ProjectSettings
  onProjectSettingsChange?: (settings: ProjectSettings) => void
  typewriterScrolling?: boolean
  onTypewriterScrollingChange?: (enabled: boolean) => void
  paperAppearance?: PaperAppearance
  onPaperAppearanceChange?: (appearance: PaperAppearance) => void
  showPageLines?: boolean
  onShowPageLinesChange?: (enabled: boolean) => void
  pageView?: boolean
  onPageViewChange?: (enabled: boolean) => void
  // The account project open in the editor.
  accountProjectId?: string | null
  onOpenProject?: (projectId: string) => void
  onDownloadBackup?: () => void
  // "All settings" opens the Settings page, which also holds the account and the circle. The writing room
  // saves before it leaves; without this the link just navigates.
  onOpenAllSettings?: () => void
}

function NavButton({ pane, active, onSelect }: { pane: PaneDefinition; active: boolean; onSelect: () => void }) {
  const Icon = pane.icon
  return (
    <button
      type="button"
      className={cn("settings-nav-item", active && "is-active")}
      aria-current={active ? "page" : undefined}
      onClick={onSelect}
    >
      <Icon className="h-4 w-4 shrink-0" />
      <span className="truncate">{pane.label}</span>
    </button>
  )
}

export function SettingsDialog({
  open,
  onOpenChange,
  pane,
  onPaneChange,
  projectName,
  projectSettings,
  onProjectSettingsChange,
  typewriterScrolling = false,
  onTypewriterScrollingChange,
  paperAppearance = "matched",
  onPaperAppearanceChange,
  showPageLines = true,
  onShowPageLinesChange,
  pageView = false,
  onPageViewChange,
  accountProjectId = null,
  onOpenProject,
  onDownloadBackup,
  onOpenAllSettings,
}: SettingsDialogProps) {
  const { theme, setTheme } = useTheme()
  const [localSettings, setLocalSettings] = useState<ProjectSettings | undefined>(projectSettings)
  const navRef = useRef<HTMLElement>(null)
  const hasProject = projectSettings !== undefined
  // Without a project open, the project's sections and the project switcher have nothing to show.
  const navGroups = hasProject
    ? NAV_GROUPS
    : NAV_GROUPS.filter((group) => group.panes.some((entry) => entry.scope === "app")).map((group) => ({
        ...group,
        panes: group.panes.filter((entry) => entry.scope === "app"),
      }))
  const availablePanes = [...navGroups.flatMap((group) => group.panes), ABOUT_PANE]

  useEffect(() => {
    setLocalSettings(projectSettings)
  }, [projectSettings, open])

  // On phones the sections scroll sideways; keep the current one in view.
  useEffect(() => {
    if (!open) return
    const frame = requestAnimationFrame(() => {
      navRef.current
        ?.querySelector<HTMLElement>(".settings-nav-item[aria-current='page']")
        ?.scrollIntoView({ block: "nearest", inline: "nearest" })
    })
    return () => cancelAnimationFrame(frame)
  }, [open, pane])

  const commitProjectSettings = (next: ProjectSettings) => {
    setLocalSettings(next)
    onProjectSettingsChange?.(next)
  }

  const handleThemeChange = async (newTheme: AppTheme) => {
    setTheme(newTheme)
    await updatePreference("theme", newTheme)
  }

  const activePane = availablePanes.find((entry) => entry.id === pane) ?? availablePanes[0]
  const scopeNote =
    activePane.scope === "app"
      ? "Applies to every project on this device."
      : activePane.scope === "project"
        ? `Saved with “${projectName}”.`
        : null

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        aria-describedby={undefined}
        onOpenAutoFocus={(event) => {
          // Start keyboard focus on the section that is showing, not the first item in the list.
          const current = (event.currentTarget as HTMLElement | null)?.querySelector<HTMLElement>(".settings-nav-item[aria-current='page']")
          if (!current) return
          event.preventDefault()
          current.focus({ preventScroll: true })
        }}
        onEscapeKeyDown={(event) => {
          // The first Escape cancels an edit in progress; the next one closes Settings.
          if (event.target instanceof Element && event.target.closest("[data-settings-draft]")) event.preventDefault()
        }}
        className="settings-dialog flex h-[min(88dvh,760px)] w-[calc(100%-1rem)] max-w-none flex-col gap-0 overflow-hidden p-0 sm:max-w-[1000px] sm:flex-row"
      >
        <aside className="settings-sidebar">
          <DialogTitle className="settings-sidebar-title">Settings</DialogTitle>
          <nav ref={navRef} aria-label="Settings sections" className="settings-nav">
            {navGroups.map((group) => (
              <div key={group.label} className="settings-nav-group">
                <p className="settings-nav-label">{group.label}</p>
                {group.panes.map((entry) => (
                  <NavButton key={entry.id} pane={entry} active={entry.id === activePane.id} onSelect={() => onPaneChange(entry.id)} />
                ))}
              </div>
            ))}
            <div className="settings-nav-group sm:mt-auto">
              <NavButton pane={ABOUT_PANE} active={activePane.id === "about"} onSelect={() => onPaneChange("about")} />
              <Link
                href={SETTINGS_HREF}
                className="settings-nav-item"
                onClick={(event) => {
                  if (!onOpenAllSettings) return
                  event.preventDefault()
                  onOpenAllSettings()
                }}
              >
                <ArrowUpRight className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="truncate">All settings</span>
              </Link>
            </div>
          </nav>
        </aside>

        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <header className="settings-pane-header">
            <h2 className="font-serif text-[1.75rem] font-medium leading-tight tracking-[-0.01em]">{activePane.label}</h2>
            {scopeNote ? <p className="mt-0.5 truncate text-xs text-muted-foreground">{scopeNote}</p> : null}
          </header>

          <div key={activePane.id} className="settings-pane-body">
            {activePane.id === "appearance" ? (
              <AppearancePane
                theme={normalizeTheme(theme)}
                onThemeChange={(next) => void handleThemeChange(next)}
                paperAppearance={paperAppearance}
                onPaperAppearanceChange={(next) => onPaperAppearanceChange?.(next)}
                typewriterScrolling={typewriterScrolling}
                onTypewriterScrollingChange={(next) => onTypewriterScrollingChange?.(next)}
                showPageLines={showPageLines}
                onShowPageLinesChange={(next) => onShowPageLinesChange?.(next)}
                pageView={pageView}
                onPageViewChange={(next) => onPageViewChange?.(next)}
              />
            ) : null}
            {activePane.id === "atmosphere" ? <AtmospherePane /> : null}
            {activePane.id === "companion" ? <CompanionPane /> : null}
            {activePane.id === "packs" ? <PacksPane /> : null}
            {activePane.id === "projects" ? (
              <ProjectsPane
                currentProjectId={accountProjectId}
                onOpenProject={(projectId) => onOpenProject?.(projectId)}
                onDownloadBackup={() => onDownloadBackup?.()}
              />
            ) : null}
            {activePane.id === "snapshots" && localSettings ? (
              <SnapshotsPane
                settings={localSettings.snapshotSettings}
                onChange={(patch) =>
                  commitProjectSettings({
                    ...localSettings,
                    snapshotSettings: { ...localSettings.snapshotSettings, ...patch },
                  })
                }
              />
            ) : null}
            {activePane.id === "metadata" && localSettings ? <MetadataPane settings={localSettings} onChange={commitProjectSettings} /> : null}
            {activePane.id === "compile" && localSettings ? <CompilePane settings={localSettings} onChange={commitProjectSettings} /> : null}
            {activePane.id === "about" ? <AboutPane /> : null}
          </div>

          {activePane.scope !== "none" ? (
            <footer className="settings-pane-footer">
              <CircleCheck className="h-3.5 w-3.5" aria-hidden="true" />
              Changes are saved as you make them.
            </footer>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  )
}
