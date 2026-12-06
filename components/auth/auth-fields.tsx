"use client"

import { useEffect, useState } from "react"
import { Eye, EyeOff } from "lucide-react"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useCircleHost } from "@/hooks/use-circle-host"
import { getAccount } from "@/lib/cloud/client"
import { handleProblem, normalizeHandle, suggestHandle } from "@/lib/community/profile"
import { MIN_PASSWORD } from "@/lib/auth/password"

/** The one place a form says what went wrong. */
export function FormError({ message }: { message: string | null }) {
  if (!message) return null
  return (
    <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive-text">
      {message}
    </p>
  )
}

/** A password box with a button that shows what was typed, for people who can't see it otherwise. */
export function PasswordField({
  id,
  label = "Password",
  value,
  onChange,
  autoComplete = "new-password",
  hint,
}: {
  id: string
  label?: string
  value: string
  onChange: (value: string) => void
  autoComplete?: "new-password" | "current-password"
  // Under the box; for a new password, how long it has to be.
  hint?: string | null
}) {
  const [shown, setShown] = useState(false)
  const short = autoComplete === "new-password" && value.length > 0 && value.length < MIN_PASSWORD
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <div className="relative">
        <Input
          id={id}
          type={shown ? "text" : "password"}
          autoComplete={autoComplete}
          minLength={autoComplete === "new-password" ? MIN_PASSWORD : undefined}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          aria-describedby={hint === null ? undefined : `${id}-hint`}
          className="pr-12"
          required
        />
        <button
          type="button"
          onClick={() => setShown((current) => !current)}
          aria-label={shown ? "Hide password" : "Show password"}
          aria-pressed={shown}
          className="absolute inset-y-0 right-0 inline-flex w-11 items-center justify-center rounded-r-xl text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {shown ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
        </button>
      </div>
      {hint === null ? null : (
        <p id={`${id}-hint`} className={short ? "text-xs text-destructive-text" : "text-xs text-muted-foreground"}>
          {hint ?? `At least ${MIN_PASSWORD} characters.`}
        </p>
      )}
    </div>
  )
}

/**
 * The handle a pen name starts with, until the writer changes it. `handle` is what's used; `edit`
 * says they have taken over, and `change` takes it.
 */
export function useHandle(displayName: string) {
  const [custom, setCustom] = useState<string | null>(null)
  return { handle: custom ?? suggestHandle(displayName), editing: custom !== null, change: (value: string) => setCustom(normalizeHandle(value)), edit: () => setCustom((current) => current ?? suggestHandle(displayName)) }
}

export type HandleState = ReturnType<typeof useHandle>

/**
 * Handle: filled in from the pen name behind a small "Change" link, and checked as it's changed, so a
 * taken or unusable handle is caught before the form is sent. `onProblem` says what's wrong, if anything.
 */
export function HandleField({ id, state, onProblem }: { id: string; state: HandleState; onProblem: (problem: string | null) => void }) {
  const host = useCircleHost()
  const { handle } = state
  const formatProblem = handle ? handleProblem(handle) : null
  const [taken, setTaken] = useState<{ handle: string; problem: string } | null>(null)

  // Whether it's free, asked once typing pauses.
  useEffect(() => {
    if (!handle || formatProblem) return
    let current = true
    const timer = window.setTimeout(() => {
      getAccount()
        .handleAvailable(handle)
        .then((result) => {
          if (current) setTaken(result.available ? null : { handle, problem: result.problem ?? "That handle is taken. Try another." })
        })
        .catch(() => {
          // The form's own submit says if the server can't be reached.
        })
    }, 400)
    return () => {
      current = false
      window.clearTimeout(timer)
    }
  }, [handle, formatProblem])

  const problem = formatProblem && handle ? formatProblem : taken && taken.handle === handle ? taken.problem : null
  useEffect(() => onProblem(problem), [problem, onProblem])

  return (
    <div className="space-y-1.5">
      <Label htmlFor={state.editing ? id : undefined}>Handle</Label>
      {state.editing ? (
        <div className="flex items-center rounded-xl border border-input bg-card focus-within:ring-2 focus-within:ring-ring">
          <span className="pl-3 text-sm text-muted-foreground">@</span>
          <input
            id={id}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            value={handle}
            maxLength={20}
            className="h-11 w-full bg-transparent px-1 text-base outline-none md:text-sm"
            onChange={(event) => state.change(event.target.value)}
            aria-describedby={`${id}-hint`}
            required
          />
        </div>
      ) : (
        <p className="flex min-h-11 items-center gap-3 text-sm">
          <span className="font-semibold">@{handle || "your_handle"}</span>
          <button type="button" onClick={state.edit} className="rounded text-xs font-medium text-muted-foreground underline underline-offset-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            Change
          </button>
        </p>
      )}
      <p id={`${id}-hint`} className={problem ? "text-xs text-destructive-text" : "text-xs text-muted-foreground"}>
        {problem ?? `Your profile lives at ${host || "this circle"}/u/${handle || "your_handle"}. You can change it later.`}
      </p>
    </div>
  )
}
