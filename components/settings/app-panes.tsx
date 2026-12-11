"use client"

import Link from "next/link"
import { Download, FolderOpen } from "lucide-react"
import { useAppearance } from "@/components/appearance/appearance-provider"
import { useCloudQuery } from "@/hooks/use-cloud-query"
import { getProjectStore } from "@/lib/cloud/client"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Slider } from "@/components/ui/slider"
import { Switch } from "@/components/ui/switch"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { AscriviaWordmark } from "@/components/ascrivia-logo"
import { ItemCard, ModePreview, ThemeLibrary, byline } from "@/components/settings/appearance-packs"
import { SettingRow, SettingsSection } from "@/components/settings/settings-primitives"
import { BUILTIN_FONTS, FONT_GROUPS, getBuiltinFont } from "@/lib/appearance/builtin-packs"
import { themeTones } from "@/lib/appearance/package-format"
import {
  PAGE_LINE_HEIGHT_RANGE,
  normalizePaperAppearance,
  normalizeSpotlight,
  normalizeTheme,
  type AppTheme,
  type PageWidth,
  type PaperAppearance,
  type ParagraphStyle,
} from "@/lib/user-preferences"
import { cn } from "@/lib/utils"
import packageJson from "@/package.json"

const THEME_OPTIONS: { value: AppTheme; label: string; caption: string }[] = [
  { value: "system", label: "System", caption: "Follows your device" },
  { value: "light", label: "Light", caption: "Always light" },
  { value: "dark", label: "Dark", caption: "Always dark" },
]

const PAPER_OPTIONS: { value: PaperAppearance; label: string; caption: string }[] = [
  { value: "matched", label: "Match theme", caption: "Uses the page color from your theme, light or dark." },
  { value: "manuscript", label: "Manuscript", caption: "A cream sheet in both modes." },
]

const WIDTH_OPTIONS: { value: PageWidth; label: string }[] = [
  { value: "narrow", label: "Narrow" },
  { value: "standard", label: "Standard" },
  { value: "wide", label: "Wide" },
]

interface AppearancePaneProps {
  theme: AppTheme
  onThemeChange: (theme: AppTheme) => void
  paperAppearance: PaperAppearance
  onPaperAppearanceChange: (appearance: PaperAppearance) => void
  typewriterScrolling: boolean
  onTypewriterScrollingChange: (enabled: boolean) => void
  showPageLines: boolean
  onShowPageLinesChange: (enabled: boolean) => void
  pageView: boolean
  onPageViewChange: (enabled: boolean) => void
}

// Every page font ships with Ascrivia, so any writer can set the page in any of them. Each choice is
// written in its own font; the browser fetches a font's file only once something is set in it.
function PageFont() {
  const { activePageFontId, selectPageFont } = useAppearance()
  const current = getBuiltinFont(activePageFontId) ?? BUILTIN_FONTS[0]
  return (
    <SettingRow label="Font" description={`${current.name}. ${current.description}`} className="is-stacked">
      <div className="flex w-full flex-col gap-4">
        <p aria-hidden="true" className="rounded-lg border border-border/70 bg-paper px-4 py-3 text-[17px] leading-snug text-paper-foreground" style={{ fontFamily: current.stack }}>
          The lamp was still lit when she reached the <em>last</em> page.
        </p>
        <RadioGroup value={current.id} onValueChange={selectPageFont} aria-label="Page font" className="flex flex-col gap-4">
          {FONT_GROUPS.map(({ group, label }) => (
            <div key={group} role="group" aria-label={label} className="flex flex-col gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">{label}</span>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {BUILTIN_FONTS.filter((font) => font.group === group).map((font) => (
                  <div key={font.id}>
                    <RadioGroupItem value={font.id} id={`page-font-${font.id}`} className="peer sr-only" />
                    <Label htmlFor={`page-font-${font.id}`} className="settings-choice-card justify-center px-2 py-3" title={font.description}>
                      <span className="text-[17px] font-normal leading-tight" style={{ fontFamily: font.stack }}>
                        {font.name}
                      </span>
                    </Label>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </RadioGroup>
      </div>
    </SettingRow>
  )
}

export function AppearancePane({
  theme,
  onThemeChange,
  paperAppearance,
  onPaperAppearanceChange,
  typewriterScrolling,
  onTypewriterScrollingChange,
  showPageLines,
  onShowPageLinesChange,
  pageView,
  onPageViewChange,
}: AppearancePaneProps) {
  const { activeTheme, pageLayout, setPageLayout, spotlight, setSpotlight } = useAppearance()
  const tones = themeTones(activeTheme.manifest.theme)
  const oneSided = tones.length === 1 ? tones[0] : null

  return (
    <div className="space-y-8">
      <SettingsSection
        title="Mode"
        description={
          oneSided ? `${activeTheme.manifest.name} only has a ${oneSided} side, so the app stays ${oneSided} while it is on.` : undefined
        }
      >
        <RadioGroup
          value={theme}
          onValueChange={(value) => onThemeChange(normalizeTheme(value))}
          className="grid grid-cols-3 gap-3 p-3"
          aria-label="Mode"
        >
          {THEME_OPTIONS.map((option) => (
            <div key={option.value}>
              <RadioGroupItem value={option.value} id={`theme-${option.value}`} className="peer sr-only" />
              <Label htmlFor={`theme-${option.value}`} className="settings-choice-card">
                <ModePreview theme={activeTheme.manifest.theme} mode={option.value} />
                <span className="text-sm font-medium">{option.label}</span>
                <span className="text-[11px] font-normal text-muted-foreground">{option.caption}</span>
              </Label>
            </div>
          ))}
        </RadioGroup>
      </SettingsSection>

      <ThemeLibrary />

      <SettingsSection title="Page" description="How the sheet you write on looks. Exports keep their own fonts and layout.">
        <RadioGroup
          value={paperAppearance}
          onValueChange={(value) => onPaperAppearanceChange(normalizePaperAppearance(value))}
          className="grid grid-cols-1 gap-3 p-3 sm:grid-cols-2"
          aria-label="Page color"
        >
          {PAPER_OPTIONS.map((option) => (
            <div key={option.value}>
              <RadioGroupItem value={option.value} id={`paper-${option.value}`} className="peer sr-only" />
              <Label htmlFor={`paper-${option.value}`} className="settings-choice-card is-row">
                <span className={cn("paper-swatch", `paper-swatch-${option.value}`)} aria-hidden="true" />
                <span className="min-w-0">
                  <span className="block text-sm font-medium">{option.label}</span>
                  <span className="mt-0.5 block text-xs font-normal leading-relaxed text-muted-foreground">{option.caption}</span>
                </span>
              </Label>
            </div>
          ))}
        </RadioGroup>
        <PageFont />
        <SettingRow label="Line spacing" description="Room between lines on the page." className="is-stacked">
          <div className="flex w-full items-center gap-3">
            <Slider
              value={[pageLayout.lineHeight]}
              min={PAGE_LINE_HEIGHT_RANGE.min}
              max={PAGE_LINE_HEIGHT_RANGE.max}
              step={0.05}
              onValueChange={([value]) => setPageLayout({ lineHeight: value })}
              aria-label="Line spacing"
              data-line-spacing="true"
            />
            <span className="w-10 text-right text-xs tabular-nums text-muted-foreground">{pageLayout.lineHeight.toFixed(2)}</span>
          </div>
        </SettingRow>
        <SettingRow label="Width">
          <ToggleGroup
            type="single"
            value={pageLayout.width}
            onValueChange={(value) => value && setPageLayout({ width: value as PageWidth })}
            className="settings-segmented"
            aria-label="Page width"
          >
            {WIDTH_OPTIONS.map((option) => (
              <ToggleGroupItem key={option.value} value={option.value} className="h-7 px-3 text-xs">
                {option.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </SettingRow>
        <SettingRow label="Paragraphs" description="Book style indents first lines instead of leaving gaps.">
          <ToggleGroup
            type="single"
            value={pageLayout.paragraphs}
            onValueChange={(value) => value && setPageLayout({ paragraphs: value as ParagraphStyle })}
            className="settings-segmented"
            aria-label="Paragraph style"
          >
            <ToggleGroupItem value="spaced" className="h-7 px-3 text-xs">
              Spaced
            </ToggleGroupItem>
            <ToggleGroupItem value="indented" className="h-7 px-3 text-xs">
              Book style
            </ToggleGroupItem>
          </ToggleGroup>
        </SettingRow>
      </SettingsSection>

      <SettingsSection title="Writing">
        <SettingRow label="Spotlight" description="Fades everything except what you are writing now.">
          <ToggleGroup
            type="single"
            value={spotlight}
            onValueChange={(value) => value && setSpotlight(normalizeSpotlight(value))}
            className="settings-segmented"
            aria-label="Spotlight"
          >
            <ToggleGroupItem value="off" className="h-7 px-3 text-xs">
              Off
            </ToggleGroupItem>
            <ToggleGroupItem value="paragraph" className="h-7 px-3 text-xs">
              Paragraph
            </ToggleGroupItem>
            <ToggleGroupItem value="sentence" className="h-7 px-3 text-xs">
              Sentence
            </ToggleGroupItem>
          </ToggleGroup>
        </SettingRow>
        <SettingRow
          label="Typewriter scrolling"
          description="Keeps the line you are typing near the middle of the screen."
          htmlFor="setting-typewriter"
        >
          <Switch
            id="setting-typewriter"
            checked={typewriterScrolling}
            onCheckedChange={onTypewriterScrollingChange}
            data-typewriter-setting="true"
          />
        </SettingRow>
        <SettingRow
          label="Print layout"
          description="Shows each document on the pages of the PDF export as you write, sheet by sheet, each ending where the PDF's does. On a phone the page scrolls as one."
          htmlFor="setting-page-view"
        >
          <Switch id="setting-page-view" checked={pageView} onCheckedChange={onPageViewChange} data-page-view-setting="true" />
        </SettingRow>
        <SettingRow
          label="Page lines"
          description="Marks where each page of the PDF export ends while you write, when Print layout is off."
          htmlFor="setting-page-lines"
        >
          <Switch
            id="setting-page-lines"
            checked={showPageLines}
            onCheckedChange={onShowPageLinesChange}
            data-page-lines-setting="true"
          />
        </SettingRow>
      </SettingsSection>
    </div>
  )
}

const relativeTime = (iso: string): string => {
  const then = new Date(iso).getTime()
  if (!Number.isFinite(then)) return ""
  const seconds = Math.round((then - Date.now()) / 1000)
  const units: [Intl.RelativeTimeFormatUnit, number][] = [
    ["year", 31536000],
    ["month", 2592000],
    ["week", 604800],
    ["day", 86400],
    ["hour", 3600],
    ["minute", 60],
  ]
  const format = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" })
  for (const [unit, size] of units) {
    if (Math.abs(seconds) >= size) return format.format(Math.round(seconds / size), unit)
  }
  return "just now"
}

interface ProjectsPaneProps {
  currentProjectId: string | null
  onOpenProject: (projectId: string) => void
  onDownloadBackup: () => void
}

export function ProjectsPane({ currentProjectId, onOpenProject, onDownloadBackup }: ProjectsPaneProps) {
  const { data: projects, error } = useCloudQuery(() => getProjectStore().list(), [], { collections: ["projects"] })

  return (
    <div className="space-y-8">
      <SettingsSection
        title="Your projects"
        description="Projects are saved to your account as you write. Only you can see them unless you share or publish."
      >
        {error ? (
          <p className="px-4 py-6 text-center text-sm text-destructive-text">{error.message}</p>
        ) : !projects ? (
          <p className="px-4 py-6 text-center text-sm text-muted-foreground">Loading…</p>
        ) : projects.length === 0 ? (
          <p className="px-4 py-6 text-center text-sm text-muted-foreground">Projects you create will appear here.</p>
        ) : (
          projects.map((project) => {
            const isCurrent = project.id === currentProjectId
            return (
              <SettingRow
                key={project.id}
                label={project.name}
                description={`${project.wordCount.toLocaleString()} words · edited ${relativeTime(project.updatedAt)}`}
              >
                {isCurrent ? (
                  <span className="rounded-full bg-overlay/10 px-2.5 py-1 text-xs font-medium text-muted-foreground">Open now</span>
                ) : (
                  <Button type="button" variant="outline" size="sm" onClick={() => onOpenProject(project.id)}>
                    Open
                  </Button>
                )}
              </SettingRow>
            )
          })
        )}
      </SettingsSection>
      <SettingsSection title="Backups" description="Download this project as a .ascrivia file: its pages and their history, notes, research, story bible, series, book design and cover. Keep it as your own copy, or import it from Your Projects here or in another Ascrivia circle.">
        <div className="flex flex-wrap gap-2 p-3">
          <Button type="button" variant="outline" onClick={onDownloadBackup}>
            <Download className="mr-2 h-4 w-4" />
            Download backup (.ascrivia)
          </Button>
          <Button type="button" variant="ghost" asChild>
            <Link href="/projects">
              <FolderOpen className="mr-2 h-4 w-4" />
              All projects
            </Link>
          </Button>
        </div>
      </SettingsSection>
    </div>
  )
}

export function AboutPane() {
  return (
    <div className="space-y-8">
      <div className="flex flex-col items-center gap-2 pt-2 text-center">
        <AscriviaWordmark markClassName="h-9 w-9" className="text-2xl" />
        <p className="text-xs text-muted-foreground">Version {packageJson.version}</p>
      </div>

      <SettingsSection title="A note from the maker">
        <div className="space-y-3 px-4 py-4">
          <p className="text-sm italic leading-relaxed">This app was made with care.</p>
          <p className="text-sm leading-relaxed">
            I truly hope it proves useful to you and brings even a fraction of the joy I felt while creating it.
            Though simple in design, it comes from a long-standing dream—I've always wanted to write, even if I've
            never considered myself a writer. With any luck, this tool might help someone more gifted with words
            than I am bring their own stories to life.
          </p>
          <p className="text-right font-wordmark text-lg">— JV</p>
        </div>
      </SettingsSection>

      <p className="text-center text-xs text-muted-foreground">
        <Link href="/about" target="_blank" rel="noopener noreferrer" className="hover:text-foreground hover:underline">
          Where your writing lives, the terms and the license
        </Link>
      </p>
    </div>
  )
}
