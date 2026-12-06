"use client"

import { useEffect, useId, useRef, useState, type ReactNode } from "react"
import { Trash2 } from "lucide-react"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"

interface SettingsSectionProps {
  title: string
  description?: ReactNode
  action?: ReactNode
  children: ReactNode
  className?: string
}

// A titled group of rows, like a grouped table in system settings.
export function SettingsSection({ title, description, action, children, className }: SettingsSectionProps) {
  const headingId = useId()
  return (
    <section aria-labelledby={headingId} className={cn("space-y-2", className)}>
      <div className="flex items-end justify-between gap-3 px-1">
        <div className="min-w-0">
          <h3 id={headingId} className="text-[14.5px] font-semibold text-foreground">
            {title}
          </h3>
          {description ? <p className="mt-0.5 text-[13px] leading-relaxed text-muted-foreground">{description}</p> : null}
        </div>
        {action ? <div className="shrink-0">{action}</div> : null}
      </div>
      <div className="settings-group">{children}</div>
    </section>
  )
}

interface SettingRowProps {
  label: ReactNode
  description?: ReactNode
  htmlFor?: string
  disabled?: boolean
  children?: ReactNode
  className?: string
}

// Label and explanation on the left, the control on the right.
export function SettingRow({ label, description, htmlFor, disabled = false, children, className }: SettingRowProps) {
  const LabelTag = htmlFor ? "label" : "div"
  return (
    <div className={cn("settings-row", disabled && "is-disabled", className)}>
      <LabelTag htmlFor={htmlFor} className="min-w-0 flex-1">
        <span className="block text-sm font-medium text-foreground">{label}</span>
        {description ? <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">{description}</span> : null}
      </LabelTag>
      {children ? <div className="flex shrink-0 items-center gap-2">{children}</div> : null}
    </div>
  )
}

interface NumberFieldProps {
  id?: string
  value: number
  min: number
  max: number
  onCommit: (value: number) => void
  unit?: string
  disabled?: boolean
  fullWidth?: boolean
  className?: string
  "aria-label"?: string
}

// Lets people type freely and checks the range when they leave the field, instead of
// rewriting every keystroke. Text input with a numeric keypad, as GOV.UK recommends.
export function NumberField({ id, value, min, max, onCommit, unit, disabled = false, fullWidth = false, className, ...props }: NumberFieldProps) {
  const [draft, setDraft] = useState(String(value))
  const [editing, setEditing] = useState(false)
  const cancelledRef = useRef(false)
  const hintId = useId()

  useEffect(() => {
    if (!editing) setDraft(String(value))
  }, [value, editing])

  const parsed = Number.parseInt(draft, 10)
  const outOfRange = draft !== "" && (!Number.isFinite(parsed) || parsed < min || parsed > max)

  const commit = () => {
    setEditing(false)
    if (cancelledRef.current) {
      cancelledRef.current = false
      return
    }
    if (!Number.isFinite(parsed)) {
      setDraft(String(value))
      return
    }
    const next = Math.min(max, Math.max(min, parsed))
    setDraft(String(next))
    if (next !== value) onCommit(next)
  }

  return (
    <div className={cn("flex flex-col gap-1", fullWidth ? "w-full items-stretch" : "items-end", className)}>
      <div className={cn("settings-number", fullWidth && "is-full", outOfRange && "is-invalid", disabled && "is-disabled")}>
        <input
          id={id}
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete="off"
          data-settings-draft=""
          value={draft}
          disabled={disabled}
          aria-invalid={outOfRange || undefined}
          aria-describedby={hintId}
          onFocus={() => setEditing(true)}
          onChange={(event) => setDraft(event.target.value.replace(/[^0-9]/g, ""))}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault()
              commit()
              event.currentTarget.blur()
            } else if (event.key === "Escape") {
              cancelledRef.current = true
              setDraft(String(value))
              setEditing(false)
              event.currentTarget.blur()
            }
          }}
          {...props}
        />
        {unit ? <span className="settings-number-unit">{unit}</span> : null}
      </div>
      <span id={hintId} className={cn("text-[11px] text-muted-foreground", !outOfRange && "sr-only")}>
        {min.toLocaleString()}–{max.toLocaleString()}
      </span>
    </div>
  )
}

export const parseListValue = (value: string): string[] => {
  return value
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean)
}

interface ListFieldProps {
  id?: string
  value: string[]
  onCommit: (value: string[]) => void
  placeholder?: string
  className?: string
  "aria-label"?: string
}

// Comma-separated choices. Parsing waits until the field loses focus, so typing ", " is not swallowed.
export function ListField({ id, value, onCommit, placeholder, className, ...props }: ListFieldProps) {
  const joined = value.join(", ")
  const [draft, setDraft] = useState(joined)
  const [editing, setEditing] = useState(false)
  const cancelledRef = useRef(false)

  useEffect(() => {
    if (!editing) setDraft(joined)
  }, [joined, editing])

  const commit = () => {
    setEditing(false)
    if (cancelledRef.current) {
      cancelledRef.current = false
      return
    }
    const next = parseListValue(draft)
    setDraft(next.join(", "))
    if (next.join("\u0000") !== value.join("\u0000")) onCommit(next)
  }

  return (
    <Input
      id={id}
      type="text"
      value={draft}
      placeholder={placeholder}
      className={className}
      data-settings-draft=""
      onFocus={() => setEditing(true)}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault()
          commit()
        } else if (event.key === "Escape") {
          cancelledRef.current = true
          setDraft(joined)
          setEditing(false)
          event.currentTarget.blur()
        }
      }}
      {...props}
    />
  )
}

interface ConfirmDeleteButtonProps {
  itemLabel: string
  title: string
  description: ReactNode
  onConfirm: () => void
  disabled?: boolean
  disabledReason?: string
}

// Deleting presets, templates, and fields cannot be undone, so it always asks first.
export function ConfirmDeleteButton({ itemLabel, title, description, onConfirm, disabled = false, disabledReason }: ConfirmDeleteButtonProps) {
  const label = disabled && disabledReason ? disabledReason : `Delete ${itemLabel}`
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="h-8 w-8 text-muted-foreground hover:text-destructive-text"
          disabled={disabled}
          aria-label={label}
          title={label}
        >
          <Trash2 className="h-4 w-4" />
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90" onClick={onConfirm}>
            Delete
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
