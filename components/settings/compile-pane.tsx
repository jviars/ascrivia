"use client"

import { useEffect, useRef, useState } from "react"
import { Check, ChevronRight, Copy, Plus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import { ConfirmDeleteButton, SettingRow, SettingsSection } from "@/components/settings/settings-primitives"
import { TITLE_TOKEN_NUMBER, TITLE_TOKEN_TITLE, formatLayoutTitle } from "@/lib/compile-layouts"
import {
  COMPILE_FORMAT_LABELS,
  COMPILE_OUTPUT_FORMATS,
  SECTION_TYPE_LABELS,
  getDefaultCompilePresets,
  type CompileOutputFormat,
  type CompilePreset,
  type LayoutBreak,
  type ProjectSettings,
  type SectionLayout,
  type SectionType,
  type TitleAlign,
} from "@/lib/project-types"
import { cn } from "@/lib/utils"

const BREAK_LABELS: Record<LayoutBreak, string> = {
  inherit: "Same as preset",
  none: "Nothing",
  line: "A line",
  "page-break": "A new page",
}

const SEPARATOR_LABELS: Record<CompilePreset["nodeSeparator"], string> = {
  none: "Nothing",
  line: "A line",
  "page-break": "A new page",
}

const SAMPLE_TITLES: Record<SectionType, string> = {
  "front-matter": "Dedication",
  chapter: "The Storm",
  scene: "Harbor at Night",
  "back-matter": "Acknowledgments",
  notes: "Research Notes",
  research: "Lighthouse Plans",
}

const INCLUDE_OPTIONS: { key: keyof Pick<CompilePreset, "includeFrontMatter" | "includeBackMatter" | "includeResearch" | "includeNotes" | "includeSynopsis">; label: string; description: string }[] = [
  { key: "includeFrontMatter", label: "Front matter", description: "Title page, dedication, and other opening pages." },
  { key: "includeBackMatter", label: "Back matter", description: "Appendices, acknowledgments, and closing pages." },
  { key: "includeSynopsis", label: "Synopses", description: "Each document's synopsis, in italics under its title." },
  { key: "includeNotes", label: "Notes", description: "Documents marked as notes." },
  { key: "includeResearch", label: "Research", description: "Research items from the binder." },
]

const layoutSummary = (layout: SectionLayout): string => {
  const content =
    layout.includeTitle && layout.includeText
      ? "Title and text"
      : layout.includeTitle
        ? "Title only"
        : layout.includeText
          ? "Text only"
          : "Left out"
  if (!layout.includeTitle && !layout.includeText) return content
  return layout.breakBefore === "inherit" ? content : `${content} · ${BREAK_LABELS[layout.breakBefore].toLowerCase()} before`
}

interface SectionLayoutEditorProps {
  layout: SectionLayout
  onChange: (patch: Partial<SectionLayout>) => void
}

function SectionLayoutEditor({ layout, onChange }: SectionLayoutEditorProps) {
  const formatRef = useRef<HTMLInputElement>(null)
  const prefix = `layout-${layout.sectionType}`
  const preview = layout.includeTitle ? formatLayoutTitle(SAMPLE_TITLES[layout.sectionType], layout, 1) : ""

  const insertToken = (token: string) => {
    const input = formatRef.current
    const current = layout.titleFormat
    const start = input?.selectionStart ?? current.length
    const end = input?.selectionEnd ?? current.length
    const next = `${current.slice(0, start)}${token}${current.slice(end)}`
    onChange({ titleFormat: next })
    requestAnimationFrame(() => {
      input?.focus()
      input?.setSelectionRange(start + token.length, start + token.length)
    })
  }

  return (
    <div className="settings-subgroup">
      <SettingRow label="Title" htmlFor={`${prefix}-title`}>
        <Switch id={`${prefix}-title`} checked={layout.includeTitle} onCheckedChange={(includeTitle) => onChange({ includeTitle })} />
      </SettingRow>
      {layout.includeTitle ? (
        <>
          <div className="settings-row is-stacked is-nested">
            <div className="flex w-full flex-wrap items-center justify-between gap-2">
              <label htmlFor={`${prefix}-format`} className="text-sm font-medium">
                Title format
              </label>
              <div className="flex gap-1.5">
                <button type="button" className="settings-chip" onClick={() => insertToken(TITLE_TOKEN_NUMBER)}>
                  + Number
                </button>
                <button type="button" className="settings-chip" onClick={() => insertToken(TITLE_TOKEN_TITLE)}>
                  + Title
                </button>
              </div>
            </div>
            <Input
              ref={formatRef}
              id={`${prefix}-format`}
              value={layout.titleFormat}
              onChange={(event) => onChange({ titleFormat: event.target.value })}
              placeholder={TITLE_TOKEN_TITLE}
              className="h-9 font-mono text-xs"
              aria-describedby={`${prefix}-preview`}
            />
            <p id={`${prefix}-preview`} className="text-xs text-muted-foreground">
              Preview: <span className="font-medium text-foreground">{preview || "—"}</span>
            </p>
          </div>
          <SettingRow label="Capital letters" description="Sets the whole title in uppercase." htmlFor={`${prefix}-upper`} className="is-nested">
            <Switch
              id={`${prefix}-upper`}
              checked={layout.titleUppercase}
              onCheckedChange={(titleUppercase) => onChange({ titleUppercase })}
            />
          </SettingRow>
          <SettingRow label="Alignment" className="is-nested">
            <ToggleGroup
              type="single"
              value={layout.titleAlign}
              onValueChange={(value) => {
                if (value) onChange({ titleAlign: value as TitleAlign })
              }}
              className="settings-segmented"
              aria-label="Title alignment"
            >
              <ToggleGroupItem value="left" className="h-7 px-3 text-xs">
                Left
              </ToggleGroupItem>
              <ToggleGroupItem value="center" className="h-7 px-3 text-xs">
                Center
              </ToggleGroupItem>
            </ToggleGroup>
          </SettingRow>
        </>
      ) : null}
      <SettingRow label="Text" description="The body of each document." htmlFor={`${prefix}-text`}>
        <Switch id={`${prefix}-text`} checked={layout.includeText} onCheckedChange={(includeText) => onChange({ includeText })} />
      </SettingRow>
      <SettingRow label="Before each one">
        <Select value={layout.breakBefore} onValueChange={(value) => onChange({ breakBefore: value as LayoutBreak })}>
          <SelectTrigger className="h-9 w-40" aria-label="Before each one">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {(Object.keys(BREAK_LABELS) as LayoutBreak[]).map((value) => (
              <SelectItem key={value} value={value}>
                {BREAK_LABELS[value]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </SettingRow>
    </div>
  )
}

interface CompilePaneProps {
  settings: ProjectSettings
  onChange: (next: ProjectSettings) => void
}

export function CompilePane({ settings, onChange }: CompilePaneProps) {
  const presets = settings.compilePresets
  const [selectedId, setSelectedId] = useState<string>(settings.defaultCompilePresetId || presets[0]?.id || "")
  const [openLayout, setOpenLayout] = useState<SectionType | null>(null)
  const selected = presets.find((preset) => preset.id === selectedId) ?? presets[0]

  useEffect(() => {
    if (!presets.some((preset) => preset.id === selectedId) && presets[0]) {
      setSelectedId(presets[0].id)
    }
  }, [presets, selectedId])

  const updatePreset = (presetId: string, patch: Partial<CompilePreset>) => {
    onChange({
      ...settings,
      compilePresets: presets.map((preset) => (preset.id === presetId ? { ...preset, ...patch } : preset)),
    })
  }

  const updateLayout = (presetId: string, sectionType: SectionType, patch: Partial<SectionLayout>) => {
    onChange({
      ...settings,
      compilePresets: presets.map((preset) => {
        if (preset.id !== presetId) return preset
        return {
          ...preset,
          sectionLayouts: (preset.sectionLayouts || []).map((layout) => (layout.sectionType === sectionType ? { ...layout, ...patch } : layout)),
        }
      }),
    })
  }

  const addPreset = (source?: CompilePreset) => {
    const base = source ?? getDefaultCompilePresets()[0]
    const id = `preset-${Date.now()}`
    const preset: CompilePreset = {
      ...base,
      id,
      name: source ? `${source.name} copy` : `Preset ${presets.length + 1}`,
      sectionLayouts: (base.sectionLayouts || []).map((layout) => ({ ...layout })),
    }
    onChange({
      ...settings,
      compilePresets: [...presets, preset],
      defaultCompilePresetId: settings.defaultCompilePresetId || id,
    })
    setSelectedId(id)
  }

  const deletePreset = (presetId: string) => {
    if (presets.length <= 1) return
    const remaining = presets.filter((preset) => preset.id !== presetId)
    onChange({
      ...settings,
      compilePresets: remaining,
      defaultCompilePresetId: settings.defaultCompilePresetId === presetId ? remaining[0]?.id || "" : settings.defaultCompilePresetId,
    })
    setSelectedId(remaining[0]?.id || "")
  }

  if (!selected) return null
  const isDefault = settings.defaultCompilePresetId === selected.id

  return (
    <div className="space-y-8">
      <SettingsSection
        title="Presets"
        description="Choose a preset when you compile. The default is picked for you."
        action={
          <Button type="button" variant="outline" size="sm" onClick={() => addPreset()}>
            <Plus className="mr-1.5 h-4 w-4" />
            New preset
          </Button>
        }
      >
        <div role="listbox" aria-label="Compile presets" className="p-1.5">
          {presets.map((preset) => {
            const active = preset.id === selected.id
            return (
              <button
                key={preset.id}
                type="button"
                role="option"
                aria-selected={active}
                className={cn("settings-list-item", active && "is-active")}
                onClick={() => setSelectedId(preset.id)}
              >
                <span className="min-w-0 flex-1 truncate text-left text-sm font-medium">{preset.name || "Untitled preset"}</span>
                {settings.defaultCompilePresetId === preset.id ? <span className="settings-badge">Default</span> : null}
                <span className="shrink-0 text-xs text-muted-foreground">{COMPILE_FORMAT_LABELS[preset.outputFormat]}</span>
              </button>
            )
          })}
        </div>
      </SettingsSection>

      <SettingsSection
        title={selected.name || "Untitled preset"}
        action={
          <div className="flex items-center gap-1">
            <Button type="button" variant="ghost" size="sm" className="h-8" onClick={() => addPreset(selected)}>
              <Copy className="mr-1.5 h-3.5 w-3.5" />
              Duplicate
            </Button>
            <ConfirmDeleteButton
              itemLabel={`${selected.name} preset`}
              title={`Delete the “${selected.name}” preset?`}
              description="Its section layouts are deleted too. This cannot be undone."
              onConfirm={() => deletePreset(selected.id)}
              disabled={presets.length <= 1}
              disabledReason="A project needs at least one preset"
            />
          </div>
        }
      >
        <SettingRow label="Name" htmlFor="preset-name">
          <Input
            id="preset-name"
            value={selected.name}
            onChange={(event) => updatePreset(selected.id, { name: event.target.value })}
            className="h-9 w-56"
          />
        </SettingRow>
        <SettingRow label="Description" description="Shown when you choose this preset in Compile." htmlFor="preset-description">
          <Input
            id="preset-description"
            value={selected.description || ""}
            onChange={(event) => updatePreset(selected.id, { description: event.target.value })}
            className="h-9 w-56"
          />
        </SettingRow>
        <SettingRow label="Format">
          <Select
            value={selected.outputFormat}
            onValueChange={(value) => updatePreset(selected.id, { outputFormat: value as CompileOutputFormat })}
          >
            <SelectTrigger className="h-9 w-44" aria-label="Format">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {COMPILE_OUTPUT_FORMATS.map((format) => (
                <SelectItem key={format} value={format}>
                  {COMPILE_FORMAT_LABELS[format]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </SettingRow>
        <SettingRow label="Default preset" description={isDefault ? "Compile starts with this preset." : "Make Compile start with this preset."}>
          {isDefault ? (
            <span className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground">
              <Check className="h-3.5 w-3.5" />
              Default
            </span>
          ) : (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onChange({ ...settings, defaultCompilePresetId: selected.id })}
            >
              Make default
            </Button>
          )}
        </SettingRow>
      </SettingsSection>

      <SettingsSection title="Include">
        {INCLUDE_OPTIONS.map((option) => (
          <SettingRow key={option.key} label={option.label} description={option.description} htmlFor={`preset-${option.key}`}>
            <Switch
              id={`preset-${option.key}`}
              checked={selected[option.key]}
              onCheckedChange={(checked) => updatePreset(selected.id, { [option.key]: checked })}
            />
          </SettingRow>
        ))}
      </SettingsSection>

      <SettingsSection title="Structure">
        <SettingRow label="Headings" description="Nested headings follow your binder folders; flat makes every heading the same level.">
          <Select
            value={selected.headingMode}
            onValueChange={(value) => updatePreset(selected.id, { headingMode: value as CompilePreset["headingMode"] })}
          >
            <SelectTrigger className="h-9 w-44" aria-label="Headings">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="project-hierarchy">Nested</SelectItem>
              <SelectItem value="flat">Flat</SelectItem>
            </SelectContent>
          </Select>
        </SettingRow>
        <SettingRow label="Between sections" description="Used wherever a section layout says “Same as preset”.">
          <Select
            value={selected.nodeSeparator}
            onValueChange={(value) => updatePreset(selected.id, { nodeSeparator: value as CompilePreset["nodeSeparator"] })}
          >
            <SelectTrigger className="h-9 w-44" aria-label="Between sections">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(Object.keys(SEPARATOR_LABELS) as CompilePreset["nodeSeparator"][]).map((value) => (
                <SelectItem key={value} value={value}>
                  {SEPARATOR_LABELS[value]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </SettingRow>
      </SettingsSection>

      <SettingsSection
        title="Section layouts"
        description="How each kind of binder item appears in the compiled manuscript."
      >
        <div data-section-layouts="true">
          {(selected.sectionLayouts || []).map((layout) => {
            const open = openLayout === layout.sectionType
            return (
              <Collapsible
                key={`${selected.id}-${layout.sectionType}`}
                open={open}
                onOpenChange={(next) => setOpenLayout(next ? layout.sectionType : null)}
              >
                <div className="settings-row">
                  <CollapsibleTrigger className="settings-disclosure">
                    <ChevronRight className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-200", open && "rotate-90")} />
                    <span className="min-w-0 text-left">
                      <span className="block text-sm font-medium">{SECTION_TYPE_LABELS[layout.sectionType]}</span>
                      <span className="block truncate text-xs text-muted-foreground">{layoutSummary(layout)}</span>
                    </span>
                  </CollapsibleTrigger>
                </div>
                <CollapsibleContent className="settings-collapsible">
                  <SectionLayoutEditor
                    layout={layout}
                    onChange={(patch) => updateLayout(selected.id, layout.sectionType, patch)}
                  />
                </CollapsibleContent>
              </Collapsible>
            )
          })}
        </div>
      </SettingsSection>
    </div>
  )
}
