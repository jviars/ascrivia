"use client"

// The pieces every app's page is made of, so an app's panel (components/settings/apps/<id>-panel.tsx) only
// has to say what is its own: the status chip, the numbered setup steps, a form drawn from the registry's
// fields, and the controls for the owner (settings, Test, turn on and off) and for each writer (their own
// switch and settings). `DefaultControls` puts them together for an app whose settings are all in the
// registry's fields; an app with more adds its own below them.

import { useEffect, useId, useState, type ReactNode } from "react"
import Link from "next/link"
import { CheckCircle2, ExternalLink, Hammer, TriangleAlert } from "lucide-react"
import { Panel } from "@/components/community/community-shell"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import type { FieldValue, FieldValues, FieldView, SecretView } from "@/lib/apps/fields"
import { appDef, hasPersonalSwitch, type AppDef, type FieldDef, type SetupStep } from "@/lib/apps/registry"
import type { AppState, MyAppState } from "@/lib/apps/views"
import { getMyApp, saveApp, saveMyApp, testApp } from "@/lib/auth/circle-settings"
import { notifyFailure, notifySuccess } from "@/lib/notify"
import { cn } from "@/lib/utils"
import type { AppPanelProps } from "./types"

/* ---------- the chip ------------------------------------------------------------------------------- */

export type ChipTone = "off" | "on" | "attention" | "you"

/** What the chip on a card and a page says: Off, On, Needs attention, On for you, and Available for a personal app nobody has turned on for themselves yet. */
export function chipFor(def: AppDef, state: AppState, owner: boolean): { label: string; tone: ChipTone } {
  if (state.status === "error") return { label: "Needs attention", tone: "attention" }
  if (!state.on) return { label: "Off", tone: "off" }
  if (hasPersonalSwitch(def)) {
    if (state.mine?.on) return { label: "On for you", tone: "you" }
    return owner ? { label: "On", tone: "on" } : { label: "Available", tone: "off" }
  }
  return { label: "On", tone: "on" }
}

const TONES: Record<ChipTone, string> = {
  off: "bg-overlay/8 text-muted-foreground",
  on: "bg-success/12 text-success-text",
  attention: "bg-warning/15 text-warning-text",
  you: "bg-primary/12 text-foreground",
}

export function AppChip({ def, state, owner }: { def: AppDef; state: AppState; owner: boolean }) {
  const chip = chipFor(def, state, owner)
  return <span className={cn("inline-flex shrink-0 items-center rounded-full px-2.5 py-0.5 text-xs font-medium", TONES[chip.tone])}>{chip.label}</span>
}

/* ---------- notes ---------------------------------------------------------------------------------- */

export function Problem({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="flex items-start gap-2 rounded-xl bg-destructive/10 px-3 py-2.5 text-sm text-destructive-text">
      <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 break-words">{children}</span>
    </p>
  )
}

export function Done({ children }: { children: ReactNode }) {
  return (
    <p role="status" className="flex items-start gap-2 rounded-xl bg-success/10 px-3 py-2.5 text-sm text-success-text">
      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 break-words">{children}</span>
    </p>
  )
}

/** What an app's panel says while its code isn't in this version: the owner can't turn it on yet. Replaced when the app is built. */
export function ComingInThisBuild({ name }: { name: string }) {
  return (
    <Panel className="flex items-start gap-3">
      <Hammer className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
      <div className="min-w-0 space-y-1">
        <h3 className="font-serif text-xl font-medium">Setup coming in this build</h3>
        <p className="text-sm text-muted-foreground">{name} can’t be turned on yet. Nothing is sent anywhere.</p>
      </div>
    </Panel>
  )
}

/* ---------- setup steps ---------------------------------------------------------------------------- */

/** The registry's numbered steps for the people they're for, each with a button to the page it names. */
export function SetupSteps({ steps, who, title }: { steps: SetupStep[]; who: "owner" | "writer"; title: string }) {
  const mine = steps.filter((step) => (step.who ?? "owner") === who)
  if (mine.length === 0) return null
  return (
    <ol className="m-0 list-none space-y-4 p-0" aria-label={title}>
      {mine.map((step, index) => (
        <li key={step.title} className="flex gap-3">
          <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-overlay/10 text-sm font-semibold tabular-nums" aria-hidden="true">
            {index + 1}
          </span>
          <div className="min-w-0 space-y-1.5">
            <p className="text-sm font-semibold">
              <span className="sr-only">Step {index + 1}: </span>
              {step.title}
            </p>
            <p className="text-sm text-muted-foreground">{step.text}</p>
            {step.href ? (
              <Button variant="outline" size="sm" className="min-h-11" asChild>
                <a href={step.href} target="_blank" rel="noopener noreferrer">
                  {step.label ?? "Open"}
                  <ExternalLink aria-hidden="true" />
                </a>
              </Button>
            ) : null}
          </div>
        </li>
      ))}
    </ol>
  )
}

/* ---------- a form from the registry's fields ------------------------------------------------------ */

const isSecret = (view: FieldView | undefined): view is SecretView => Boolean(view) && typeof view === "object" && !Array.isArray(view)

/** Whether the server has something for this field: a saved secret, a value, or at least one tick. */
const savedHas = (view: FieldView | undefined): boolean => (isSecret(view) ? view.set : Array.isArray(view) ? view.length > 0 : view !== null && view !== undefined && view !== "")

const SELECT_CLASS = "min-h-11 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"

/** What the form starts with: what's saved, or the field's default. A secret starts empty; it is never sent back. */
export function startingValues(fields: FieldDef[], saved: Record<string, FieldView> | FieldValues | null | undefined): Record<string, FieldValue> {
  const values: Record<string, FieldValue> = {}
  for (const field of fields) {
    const stored = saved?.[field.key]
    if (field.type === "secret" || isSecret(stored as FieldView)) values[field.key] = ""
    else if (stored !== undefined && stored !== null) values[field.key] = stored as FieldValue
    else values[field.key] = field.type === "checks" ? [...((field.default as string[] | undefined) ?? [])] : (field.default ?? "")
  }
  return values
}

/** What goes to the server for the form: a secret left empty is left out, so the saved one stays. */
export function valuesToSend(fields: FieldDef[], values: Record<string, FieldValue>): Record<string, unknown> {
  const sent: Record<string, unknown> = {}
  for (const field of fields) {
    const value = values[field.key]
    if (field.type === "secret" && (value === "" || value === undefined)) continue
    sent[field.key] = value === "" ? null : value
  }
  return sent
}

function FieldRow({
  field,
  value,
  secret,
  disabled,
  onChange,
}: {
  field: FieldDef
  value: FieldValue
  secret?: SecretView
  disabled?: boolean
  onChange: (value: FieldValue) => void
}) {
  const id = useId()
  const help = field.type === "secret" && secret?.set ? `Saved${secret.ending ? `, ending ${secret.ending}` : ""}. Leave this empty to keep it.${field.help ? ` ${field.help}` : ""}` : field.help
  return (
    <div className="space-y-1.5">
      {field.type === "checks" ? (
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">{field.label}</legend>
          {field.options?.map((option) => {
            const ticked = Array.isArray(value) && value.includes(option.value)
            return (
              <div key={option.value} className="flex min-h-11 items-center gap-3">
                <Checkbox
                  id={`${id}-${option.value}`}
                  checked={ticked}
                  disabled={disabled}
                  onCheckedChange={(next) => {
                    const current = Array.isArray(value) ? value : []
                    onChange(next === true ? [...current, option.value] : current.filter((entry) => entry !== option.value))
                  }}
                />
                <Label htmlFor={`${id}-${option.value}`} className="min-w-0 flex-1 text-sm font-normal leading-snug">
                  {option.label}
                </Label>
              </div>
            )
          })}
        </fieldset>
      ) : (
        <>
          <Label htmlFor={id}>
            {field.label}
            {field.required ? <span className="sr-only"> (needed)</span> : null}
          </Label>
          {field.type === "select" ? (
            <select id={id} value={String(value)} disabled={disabled} className={SELECT_CLASS} onChange={(event) => onChange(event.target.value)}>
              {field.options?.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          ) : (
            <Input
              id={id}
              type={field.type === "secret" ? "password" : field.type === "email" ? "email" : field.type === "url" ? "url" : "text"}
              inputMode={field.type === "number" ? "numeric" : undefined}
              value={String(value)}
              disabled={disabled}
              autoComplete="off"
              spellCheck={false}
              placeholder={field.placeholder}
              className={cn("min-h-11", (field.type === "secret" || field.type === "url") && "font-mono")}
              onChange={(event) => onChange(field.type === "number" ? event.target.value.replace(/[^0-9]/g, "") : event.target.value)}
            />
          )}
        </>
      )}
      {help ? <p className="text-xs text-muted-foreground">{help}</p> : null}
    </div>
  )
}

/** The inputs for a list of the registry's fields (the hidden ones are the page's to fill, not asked). */
export function FieldsForm({
  fields,
  values,
  secrets,
  disabled,
  onChange,
}: {
  fields: FieldDef[]
  values: Record<string, FieldValue>
  secrets?: Record<string, FieldView>
  disabled?: boolean
  onChange: (key: string, value: FieldValue) => void
}) {
  const shown = fields.filter((field) => !field.hidden)
  if (shown.length === 0) return null
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {shown.map((field) => (
        <div key={field.key} className={cn(field.type === "checks" && "sm:col-span-2")}>
          <FieldRow
            field={field}
            value={values[field.key] ?? ""}
            secret={isSecret(secrets?.[field.key]) ? (secrets?.[field.key] as SecretView) : undefined}
            disabled={disabled}
            onChange={(next) => onChange(field.key, next)}
          />
        </div>
      ))}
    </div>
  )
}

/* ---------- the owner's controls ------------------------------------------------------------------- */

/** The owner's side of an app: what to do first, its settings, Test, and turning it on and off. `children` go between the steps and the settings (Chat's list of chats). */
export function OwnerControls({ def, state, set, children }: Pick<AppPanelProps, "def" | "state" | "set"> & { children?: ReactNode }) {
  const fields = def.configFields
  const [values, setValues] = useState(() => startingValues(fields, state.config))
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState<"save" | "test" | "on" | "off" | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [tested, setTested] = useState<{ ok: boolean; text: string } | null>(null)
  const missing = state.missing.map((id) => appDef(id))

  // The settings the server has, when they change under the form (after a save, or from another tab).
  useEffect(() => {
    if (!dirty) setValues(startingValues(fields, state.config))
  }, [fields, state.config, dirty])

  const change = (key: string, value: FieldValue) => {
    setValues((current) => ({ ...current, [key]: value }))
    setDirty(true)
    setTested(null)
  }

  const run = async (kind: "save" | "on" | "off", body: { enabled?: boolean; config?: Record<string, unknown> }, done: string) => {
    setBusy(kind)
    setProblem(null)
    try {
      const saved = await saveApp(def.id, body)
      set(saved.app)
      setDirty(false)
      notifySuccess(done)
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "That didn’t save. Try again.")
    } finally {
      setBusy(null)
    }
  }

  const test = async () => {
    setBusy("test")
    setTested(null)
    try {
      const result = await testApp(def.id)
      setTested({ ok: true, text: result.message })
    } catch (error) {
      setTested({ ok: false, text: error instanceof Error ? error.message : "The test didn’t go through." })
    } finally {
      setBusy(null)
    }
  }

  const config = valuesToSend(fields, values)
  // A test checks what's saved, so there has to be something saved to check.
  const savedAll = fields.every((field) => !field.required || savedHas(state.config?.[field.key]))
  const steps = <SetupSteps steps={def.steps} who="owner" title={`How to set up ${def.name}`} />
  return (
    <Panel className="space-y-5">
      <h3 className="font-serif text-xl font-medium">{state.on ? "Settings" : "Set it up"}</h3>
      {state.unreadable ? <Problem>The settings saved here can’t be read any more, because the circle’s secret (JWT_SECRET) changed. Enter them again below.</Problem> : null}
      {missing.length > 0 ? (
        <p className="rounded-xl bg-warning/12 px-3 py-2.5 text-sm text-warning-text">
          {def.name} works through {missing.map((entry) => entry.name).join(" and ")}, which {missing.length === 1 ? "isn’t" : "aren’t"} on.{" "}
          {missing.map((entry) => (
            <Link key={entry.id} href={`/settings?tab=apps&app=${entry.id}`} replace scroll={false} className="font-semibold underline underline-offset-2">
              Open {entry.name}
            </Link>
          ))}
        </p>
      ) : null}
      {state.on ? (
        <details>
          <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium">How it was set up</summary>
          <div className="mt-2">{steps}</div>
        </details>
      ) : (
        steps
      )}
      {children}
      {fields.length > 0 ? (
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault()
            if (dirty) void run("save", { config }, "Saved.")
          }}
        >
          <FieldsForm fields={fields} values={values} secrets={state.config ?? undefined} disabled={busy !== null} onChange={change} />
          <button type="submit" hidden />
        </form>
      ) : null}
      {problem ? <Problem>{problem}</Problem> : null}
      {tested ? tested.ok ? <Done>{tested.text}</Done> : <Problem>{tested.text}</Problem> : null}
      <div className="flex flex-wrap items-center gap-2">
        {fields.length > 0 ? (
          <Button type="button" variant="outline" className="min-h-11" disabled={!dirty || busy !== null} onClick={() => void run("save", { config }, "Saved.")}>
            {busy === "save" ? "Saving…" : "Save settings"}
          </Button>
        ) : null}
        {def.test ? (
          <Button type="button" variant="outline" className="min-h-11" disabled={dirty || !savedAll || busy !== null} title={dirty || !savedAll ? "Save its settings first" : def.test.help} onClick={() => void test()}>
            {busy === "test" ? "Working…" : def.test.label}
          </Button>
        ) : null}
        {state.on ? (
          <Button type="button" variant="ghost" className="min-h-11 text-destructive-text" disabled={busy !== null} onClick={() => void run("off", { enabled: false }, `${def.name} is off.`)}>
            {busy === "off" ? "Turning off…" : "Turn off"}
          </Button>
        ) : (
          <Button type="button" className="min-h-11" disabled={busy !== null || missing.length > 0} onClick={() => void run("on", { enabled: true, ...(dirty ? { config } : {}) }, `${def.name} is on.`)}>
            {busy === "on" ? "Turning on…" : "Turn on"}
          </Button>
        )}
      </div>
      {def.test ? <p className="text-xs text-muted-foreground">{def.test.help}</p> : null}
    </Panel>
  )
}

/* ---------- a writer's own controls ---------------------------------------------------------------- */

/** The browser's own timezone, for the apps that send in a writer's morning. */
export const browserTimezone = (): string | null => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null
  } catch {
    return null
  }
}

/** A writer's side of a personal app: turn it on for themselves, and their own settings. Nothing is on for them until they do. */
export function PersonalControls({ def, state, set }: Pick<AppPanelProps, "def" | "state" | "set">) {
  const fields = def.personalFields
  const [me, setMe] = useState<MyAppState | null | undefined>(undefined)
  const [values, setValues] = useState<Record<string, FieldValue>>(() => startingValues(fields, null))
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    getMyApp(def.id)
      .then((result) => {
        if (!alive) return
        setMe(result.me)
        setValues(startingValues(fields, result.me.values))
      })
      .catch((error: unknown) => {
        if (!alive) return
        setMe(null)
        setProblem(error instanceof Error ? error.message : "Couldn’t read your settings just now.")
      })
    return () => {
      alive = false
    }
  }, [def.id, fields, state.on])

  const save = async (enabled: boolean | undefined, done: string) => {
    setBusy(true)
    setProblem(null)
    try {
      const sent = valuesToSend(fields, values)
      const zone = browserTimezone()
      if (zone && fields.some((field) => field.key === "timezone")) sent.timezone = zone
      const result = await saveMyApp(def.id, { ...(enabled === undefined ? {} : { enabled }), values: sent })
      setMe(result.me)
      setValues(startingValues(fields, result.me.values))
      setDirty(false)
      // The card and the page show "On for you" from the list.
      set({ ...state, mine: { on: result.me.on } })
      notifySuccess(done)
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "That didn’t save. Try again.")
    } finally {
      setBusy(false)
    }
  }

  if (me === undefined) return <div className="h-24 animate-pulse rounded-2xl bg-overlay/5" aria-hidden="true" />
  const on = Boolean(me?.on)
  return (
    <Panel className="space-y-5">
      <div>
        <h3 className="font-serif text-xl font-medium">For you</h3>
        <p className="mt-1 text-sm text-muted-foreground">{on ? `${def.name} is on for you.` : `${def.name} is off for you. It stays off until you turn it on.`} Only you can change this.</p>
      </div>
      <SetupSteps steps={def.steps} who="writer" title={`How to use ${def.name}`} />
      {fields.some((field) => !field.hidden) ? (
        <FieldsForm
          fields={fields}
          values={values}
          disabled={busy}
          onChange={(key, value) => {
            setValues((current) => ({ ...current, [key]: value }))
            setDirty(true)
          }}
        />
      ) : null}
      {problem ? <Problem>{problem}</Problem> : null}
      <div className="flex flex-wrap items-center gap-2">
        {on ? (
          <>
            {fields.some((field) => !field.hidden) ? (
              <Button type="button" variant="outline" className="min-h-11" disabled={!dirty || busy} onClick={() => void save(undefined, "Saved.")}>
                {busy ? "Saving…" : "Save changes"}
              </Button>
            ) : null}
            <Button type="button" variant="ghost" className="min-h-11" disabled={busy} onClick={() => void save(false, `${def.name} is off for you.`)}>
              Turn off for me
            </Button>
          </>
        ) : (
          <Button type="button" className="min-h-11" disabled={busy || !me?.available} onClick={() => void save(true, `${def.name} is on for you.`)}>
            {busy ? "Turning on…" : "Turn on for me"}
          </Button>
        )}
      </div>
    </Panel>
  )
}

/* ---------- putting them together ------------------------------------------------------------------ */

/**
 * The page for an app whose settings are all in the registry's fields: the owner's controls for the owner, the
 * writer's own switch for a personal app that's on, and a plain line for everyone else. An app with more adds
 * its own pieces after this.
 */
export function DefaultControls({ def, state, canManage, set }: AppPanelProps) {
  const personal = hasPersonalSwitch(def)
  return (
    <div className="space-y-6">
      {canManage ? <OwnerControls def={def} state={state} set={set} /> : null}
      {personal && state.on ? <PersonalControls def={def} state={state} set={set} /> : null}
      {!canManage && !personal ? (
        <Panel>
          <p className="text-sm text-muted-foreground">{state.on ? `${def.name} is on for the whole circle. Only the circle’s owner can change it.` : `${def.name} is off. Only the circle’s owner can turn it on.`}</p>
        </Panel>
      ) : null}
      {!canManage && personal && !state.on ? (
        <Panel>
          <p className="text-sm text-muted-foreground">The circle’s owner hasn’t turned on {def.name} yet. Once they do, you can turn it on for yourself here.</p>
        </Panel>
      ) : null}
    </div>
  )
}
