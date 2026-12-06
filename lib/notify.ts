"use client"

import { toast } from "sonner"
import { recordProblem } from "@/lib/support/report-context"

// Error messages the writer saw go into problem reports too (lib/support/report-context.ts).
export const notifyError = (message: string) => {
  recordProblem("shown", message)
  toast.error(message)
}

export const notifySuccess = (message: string) => {
  toast.success(message)
}

export const notifyInfo = (message: string) => {
  toast.message(message)
}

// A notice with a button that takes back what was just done.
export const notifyWithUndo = (message: string, onUndo: () => void) => {
  toast.message(message, { action: { label: "Undo", onClick: onUndo } })
}

// Shows a failed action's own message, or a fallback when the error has none.
export const notifyFailure = (error: unknown, fallback = "Something went wrong. Try again.") => {
  notifyError(error instanceof Error && error.message ? error.message : fallback)
}
