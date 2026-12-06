"use client"

import { useId, useState } from "react"
import { ChevronRight, Plus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import {
  ConfirmDeleteButton,
  ListField,
  NumberField,
  SettingRow,
  SettingsSection,
} from "@/components/settings/settings-primitives"
import {
  SECTION_TYPE_LABELS,
  SECTION_TYPE_VALUES,
  getDefaultMetadataTemplates,
  type MetadataFieldDefinition,
  type MetadataFieldType,
  type MetadataTemplate,
  type MetadataValue,
  type ProjectSettings,
  type SectionType,
} from "@/lib/project-types"
import { cn } from "@/lib/utils"

const CORE_METADATA_FIELDS = new Set(["status", "label", "keywords"])

export const FIELD_TYPE_LABELS: Record<MetadataFieldType, string> = {
  text: "Short text",
  "long-text": "Long text",
  number: "Number",
  date: "Date",
  select: "One choice",
  "multi-select": "Several choices",
  boolean: "Yes or no",
}

const FIELD_TYPES = Object.keys(FIELD_TYPE_LABELS) as MetadataFieldType[]
const NO_VALUE = "__none__"

const isChoiceType = (type: MetadataFieldType) => type === "select" || type === "multi-select"

const emptyValueFor = (type: MetadataFieldType): MetadataValue => {
  if (type === "boolean") return false
  if (type === "number") return 0
  if (type === "multi-select") return []
  return ""
}

const toSlug = (value: string): string => {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
}

const uniqueFieldId = (name: string, fields: MetadataFieldDefinition[]): string => {
  const base = toSlug(name) || "field"
  const taken = new Set(fields.map((field) => field.id))
  if (!taken.has(base)) return base
  let suffix = 2
  while (taken.has(`${base}-${suffix}`)) suffix += 1
  return `${base}-${suffix}`
}

const templateUsage = (template: MetadataTemplate): string => {
  const types = template.sectionTypes?.length ? template.sectionTypes : null
  if (!types) return "Any new document"
  return `New ${types.map((type) => SECTION_TYPE_LABELS[type].toLowerCase()).join(" and ")} documents`
}

interface FieldDefaultControlProps {
  field: MetadataFieldDefinition
  value: MetadataValue | undefined
  onChange: (value: MetadataValue) => void
}

function FieldDefaultControl({ field, value, onChange }: FieldDefaultControlProps) {
  const label = `${field.name} default`

  if (field.type === "boolean") {
    return <Switch checked={value === true} onCheckedChange={onChange} aria-label={label} />
  }

  if (field.type === "number") {
    return (
      <NumberField
        value={typeof value === "number" ? value : 0}
        min={0}
        max={999999}
        onCommit={onChange}
        aria-label={label}
      />
    )
  }

  if (field.type === "select") {
    const current = typeof value === "string" && value ? value : NO_VALUE
    return (
      <Select value={current} onValueChange={(next) => onChange(next === NO_VALUE ? "" : next)}>
        <SelectTrigger className="h-9 w-44" aria-label={label}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NO_VALUE}>None</SelectItem>
          {(field.options || []).map((option) => (
            <SelectItem key={option} value={option}>
              {option}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    )
  }

  if (field.type === "multi-select") {
    const selected = new Set(Array.isArray(value) ? value : [])
    if (!field.options?.length) {
      return <span className="text-xs text-muted-foreground">Add choices to this field first.</span>
    }
    return (
      <div className="flex max-w-xs flex-wrap justify-end gap-1.5" role="group" aria-label={label}>
        {field.options.map((option) => {
          const on = selected.has(option)
          return (
            <button
              key={option}
              type="button"
              aria-pressed={on}
              className={cn("settings-chip", on && "is-on")}
              onClick={() => {
                const next = new Set(selected)
                if (on) next.delete(option)
                else next.add(option)
                onChange(field.options!.filter((entry) => next.has(entry)))
              }}
            >
              {option}
            </button>
          )
        })}
      </div>
    )
  }

  return (
    <Input
      type={field.type === "date" ? "date" : "text"}
      value={typeof value === "string" ? value : ""}
      placeholder={field.placeholder || ""}
      onChange={(event) => onChange(event.target.value)}
      className="h-9 w-44"
      aria-label={label}
    />
  )
}

interface MetadataPaneProps {
  settings: ProjectSettings
  onChange: (next: ProjectSettings) => void
}

export function MetadataPane({ settings, onChange }: MetadataPaneProps) {
  const [newFieldName, setNewFieldName] = useState("")
  const [newFieldType, setNewFieldType] = useState<MetadataFieldType>("text")
  const [newFieldOptions, setNewFieldOptions] = useState<string[]>([])
  const [newFieldError, setNewFieldError] = useState<string | null>(null)
  const [openTemplateId, setOpenTemplateId] = useState<string | null>(null)
  const newFieldErrorId = useId()

  const { metadataFields: fields, metadataTemplates: templates } = settings

  const updateField = (fieldId: string, patch: Partial<MetadataFieldDefinition>) => {
    onChange({
      ...settings,
      metadataFields: fields.map((field) => (field.id === fieldId ? { ...field, ...patch } : field)),
    })
  }

  const deleteField = (fieldId: string) => {
    if (CORE_METADATA_FIELDS.has(fieldId)) return
    onChange({
      ...settings,
      metadataFields: fields.filter((field) => field.id !== fieldId),
      metadataTemplates: templates.map((template) => {
        const { [fieldId]: _removed, ...rest } = template.fieldDefaults
        return { ...template, fieldDefaults: rest }
      }),
    })
  }

  const addField = () => {
    const name = newFieldName.trim()
    if (!name) {
      setNewFieldError("Give the field a name.")
      return
    }
    if (fields.some((field) => field.name.trim().toLowerCase() === name.toLowerCase())) {
      setNewFieldError(`There is already a field called “${name}”.`)
      return
    }

    const id = uniqueFieldId(name, fields)
    const defaultValue = emptyValueFor(newFieldType)
    onChange({
      ...settings,
      metadataFields: [
        ...fields,
        {
          id,
          name,
          type: newFieldType,
          options: isChoiceType(newFieldType) ? newFieldOptions : undefined,
          defaultValue,
        },
      ],
      metadataTemplates: templates.map((template) => ({
        ...template,
        fieldDefaults: { ...template.fieldDefaults, [id]: defaultValue },
      })),
    })
    setNewFieldName("")
    setNewFieldType("text")
    setNewFieldOptions([])
    setNewFieldError(null)
  }

  const updateTemplate = (templateId: string, patch: Partial<MetadataTemplate>) => {
    onChange({
      ...settings,
      metadataTemplates: templates.map((template) => (template.id === templateId ? { ...template, ...patch } : template)),
    })
  }

  const updateTemplateDefault = (templateId: string, fieldId: string, value: MetadataValue) => {
    onChange({
      ...settings,
      metadataTemplates: templates.map((template) =>
        template.id === templateId ? { ...template, fieldDefaults: { ...template.fieldDefaults, [fieldId]: value } } : template,
      ),
    })
  }

  const addTemplate = () => {
    const id = `template-${Date.now()}`
    onChange({
      ...settings,
      metadataTemplates: [
        ...templates,
        {
          id,
          name: `Template ${templates.length + 1}`,
          sectionTypes: getDefaultMetadataTemplates()[0]?.sectionTypes ?? ["scene"],
          fieldDefaults: fields.reduce<Record<string, MetadataValue>>((acc, field) => {
            acc[field.id] = field.defaultValue ?? emptyValueFor(field.type)
            return acc
          }, {}),
        },
      ],
    })
    setOpenTemplateId(id)
  }

  const deleteTemplate = (templateId: string) => {
    if (templates.length <= 1) return
    onChange({ ...settings, metadataTemplates: templates.filter((template) => template.id !== templateId) })
  }

  return (
    <div className="space-y-8">
      <SettingsSection title="Fields" description="Every document shows these fields in the Inspector.">
        {fields.map((field) => {
          const core = CORE_METADATA_FIELDS.has(field.id)
          return (
            <div key={field.id} className="settings-row is-stacked">
              <div className="flex w-full flex-wrap items-center gap-2">
                <Input
                  value={field.name}
                  onChange={(event) => updateField(field.id, { name: event.target.value })}
                  className="h-9 min-w-[10rem] flex-1"
                  aria-label="Field name"
                />
                <Select
                  value={field.type}
                  onValueChange={(value) => {
                    const type = value as MetadataFieldType
                    updateField(field.id, { type, options: isChoiceType(type) ? field.options || [] : undefined })
                  }}
                >
                  <SelectTrigger className="h-9 w-40" aria-label={`${field.name} type`}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {FIELD_TYPES.map((type) => (
                      <SelectItem key={type} value={type}>
                        {FIELD_TYPE_LABELS[type]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {core ? (
                  <span className="settings-badge" title="Built-in fields can be renamed but not removed.">
                    Built-in
                  </span>
                ) : (
                  <ConfirmDeleteButton
                    itemLabel={`${field.name} field`}
                    title={`Delete the “${field.name}” field?`}
                    description="Its values are removed from every document in this project. This cannot be undone."
                    onConfirm={() => deleteField(field.id)}
                  />
                )}
              </div>
              {isChoiceType(field.type) ? (
                <div className="w-full space-y-1">
                  <ListField
                    value={field.options || []}
                    onCommit={(options) => updateField(field.id, { options })}
                    placeholder="Draft, Revised, Final"
                    aria-label={`${field.name} choices`}
                    className="h-9"
                  />
                  <p className="text-[11px] text-muted-foreground">Choices, separated by commas.</p>
                </div>
              ) : null}
            </div>
          )
        })}

        <form
          className="settings-row is-stacked is-add"
          onSubmit={(event) => {
            event.preventDefault()
            addField()
          }}
        >
          <div className="flex w-full flex-wrap items-center gap-2">
            <Input
              value={newFieldName}
              onChange={(event) => {
                setNewFieldName(event.target.value)
                if (newFieldError) setNewFieldError(null)
              }}
              placeholder="New field name"
              className="h-9 min-w-[10rem] flex-1 aria-[invalid=true]:border-destructive"
              aria-label="New field name"
              aria-invalid={Boolean(newFieldError) || undefined}
              aria-describedby={newFieldError ? newFieldErrorId : undefined}
            />
            <Select value={newFieldType} onValueChange={(value) => setNewFieldType(value as MetadataFieldType)}>
              <SelectTrigger className="h-9 w-40" aria-label="New field type">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {FIELD_TYPES.map((type) => (
                  <SelectItem key={type} value={type}>
                    {FIELD_TYPE_LABELS[type]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button type="submit" size="sm" className="h-9">
              <Plus className="mr-1.5 h-4 w-4" />
              Add field
            </Button>
          </div>
          {isChoiceType(newFieldType) ? (
            <ListField
              value={newFieldOptions}
              onCommit={setNewFieldOptions}
              placeholder="Choices, separated by commas"
              aria-label="New field choices"
              className="h-9"
            />
          ) : null}
          {newFieldError ? (
            <p id={newFieldErrorId} role="alert" className="text-xs text-destructive-text">
              {newFieldError}
            </p>
          ) : null}
        </form>
      </SettingsSection>

      <SettingsSection
        title="Templates"
        description="A template fills in starting values for new documents of a section type."
        action={
          <Button type="button" variant="outline" size="sm" onClick={addTemplate}>
            <Plus className="mr-1.5 h-4 w-4" />
            New template
          </Button>
        }
      >
        {templates.map((template) => {
          const open = openTemplateId === template.id
          return (
            <Collapsible
              key={template.id}
              open={open}
              onOpenChange={(next) => setOpenTemplateId(next ? template.id : null)}
            >
              <div className="settings-row">
                <CollapsibleTrigger className="settings-disclosure">
                  <ChevronRight className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-200", open && "rotate-90")} />
                  <span className="min-w-0 text-left">
                    <span className="block truncate text-sm font-medium">{template.name || "Untitled template"}</span>
                    <span className="block text-xs text-muted-foreground">{templateUsage(template)}</span>
                  </span>
                </CollapsibleTrigger>
                <ConfirmDeleteButton
                  itemLabel={`${template.name} template`}
                  title={`Delete the “${template.name}” template?`}
                  description="Documents keep their current values. New documents use another template."
                  onConfirm={() => deleteTemplate(template.id)}
                  disabled={templates.length <= 1}
                  disabledReason="A project needs at least one template"
                />
              </div>
              <CollapsibleContent className="settings-collapsible">
                <div className="settings-subgroup">
                  <SettingRow label="Name" htmlFor={`template-name-${template.id}`}>
                    <Input
                      id={`template-name-${template.id}`}
                      value={template.name}
                      onChange={(event) => updateTemplate(template.id, { name: event.target.value })}
                      className="h-9 w-56"
                    />
                  </SettingRow>
                  <SettingRow label="Use for" description="New documents of this section type start from this template.">
                    <Select
                      value={template.sectionTypes?.[0] || "any"}
                      onValueChange={(value) =>
                        updateTemplate(template.id, { sectionTypes: value === "any" ? undefined : [value as SectionType] })
                      }
                    >
                      <SelectTrigger className="h-9 w-44" aria-label="Use for">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="any">Any section</SelectItem>
                        {SECTION_TYPE_VALUES.map((sectionType) => (
                          <SelectItem key={sectionType} value={sectionType}>
                            {SECTION_TYPE_LABELS[sectionType]}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </SettingRow>
                  {fields.map((field) => (
                    <SettingRow key={`${template.id}-${field.id}`} label={field.name} description={FIELD_TYPE_LABELS[field.type]}>
                      <FieldDefaultControl
                        field={field}
                        value={template.fieldDefaults[field.id]}
                        onChange={(value) => updateTemplateDefault(template.id, field.id, value)}
                      />
                    </SettingRow>
                  ))}
                </div>
              </CollapsibleContent>
            </Collapsible>
          )
        })}
      </SettingsSection>
    </div>
  )
}
