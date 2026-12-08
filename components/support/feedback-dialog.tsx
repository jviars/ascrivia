"use client"

import { useEffect, useRef, useState } from "react"
import { CheckCircle2, ExternalLink } from "lucide-react"
import { useSession } from "@/components/account/session-provider"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Textarea } from "@/components/ui/textarea"
import { getAuth } from "@/lib/cloud/client"
import { FEEDBACK_MESSAGE_MAX, type FeedbackRequest, type FeedbackResponse } from "@/lib/support/feedback"
import { githubIssueUrl } from "@/lib/support/github-issue"
import { collectReportContext } from "@/lib/support/report-context"

const COULD_NOT_SEND = "We couldn't send that just now. Check your connection and try again."

const COPY = {
  title: "Report a problem",
  description: "Something not working the way it should? Tell us what happened. It goes to the circle’s owner, and nobody else.",
  label: "What happened?",
  placeholder: "For example: I pressed Save and the chapter I was writing went blank.",
  hint: "It helps to say what you were doing and what you expected to happen.",
  send: "Send report",
  thanks: "Thanks for telling us",
  thanksDetail: "Your report is on its way to the circle’s owner. If they have a question, they’ll be in touch.",
  github: "Also post it publicly on GitHub",
  githubDetail:
    "If it looks like a problem in Ascrivia itself, its makers hear about it on GitHub. Anyone can read what’s posted there. GitHub opens with your words, the app’s version, your browser and any errors filled in, without names, emails or the circle’s address. Check it, then sign in to GitHub and submit it yourself.",
}

// "Report a problem" from the account menu. The writer says it in their own words; where they were, the
// time, and their device go along quietly (lib/support/report-context.ts), so nobody has to ask. It
// reaches the circle's owner and co-owners (Settings → Inbox). Once it's sent, the writer can also open it
// as a public GitHub issue (lib/support/github-issue.ts) to check and submit themselves; nothing goes
// there unless they do.
export function FeedbackDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { user } = useSession()
  const copy = COPY
  const [message, setMessage] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sent, setSent] = useState(false)
  const [githubUrl, setGithubUrl] = useState<string | null>(null)
  const openedAt = useRef<string | null>(null)

  useEffect(() => {
    if (open) {
      openedAt.current = new Date().toISOString()
      setSent(false)
      setError(null)
    }
  }, [open])

  const submit = async () => {
    const text = message.trim()
    if (!text || busy) return
    setBusy(true)
    setError(null)
    try {
      const details = await collectReportContext().catch(() => ({}))
      const body: FeedbackRequest = {
        message: text,
        reporter: user ? { id: user.id, handle: user.handle, displayName: user.displayName } : null,
        details: { ...details, reportOpenedAt: openedAt.current },
      }
      const token = await getAuth()
        .getAccessToken()
        .catch(() => null)
      const response = await fetch("/api/feedback", {
        method: "POST",
        headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify(body),
      })
      const result = (await response.json().catch(() => null)) as FeedbackResponse | null
      if (!result?.ok) {
        setError(result?.message ?? COULD_NOT_SEND)
        return
      }
      setGithubUrl(githubIssueUrl({ kind: "problem", message: text, details: body.details }))
      setSent(true)
      setMessage("")
    } catch {
      setError(COULD_NOT_SEND)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => (busy ? undefined : onOpenChange(next))}>
      <DialogContent className="w-[calc(100%-1.5rem)] max-w-md">
        {sent ? (
          <>
            <DialogHeader className="items-center text-center sm:items-start sm:text-left">
              <span className="mb-1 flex h-11 w-11 items-center justify-center rounded-full bg-ribbon-final/15 text-ribbon-final">
                <CheckCircle2 className="h-6 w-6" aria-hidden="true" />
              </span>
              <DialogTitle>{copy.thanks}</DialogTitle>
              <DialogDescription>{copy.thanksDetail}</DialogDescription>
            </DialogHeader>
            {githubUrl ? <p className="rounded-xl bg-muted/60 px-3.5 py-2.5 text-xs text-muted-foreground">{copy.githubDetail}</p> : null}
            <DialogFooter className="gap-2 sm:gap-0">
              {githubUrl ? (
                <Button variant="outline" asChild>
                  <a href={githubUrl} target="_blank" rel="noopener noreferrer">
                    {copy.github}
                    <ExternalLink aria-hidden="true" />
                  </a>
                </Button>
              ) : null}
              <Button onClick={() => onOpenChange(false)}>Done</Button>
            </DialogFooter>
          </>
        ) : (
          <form
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault()
              void submit()
            }}
          >
            <DialogHeader>
              <DialogTitle>{copy.title}</DialogTitle>
              <DialogDescription>{copy.description}</DialogDescription>
            </DialogHeader>

            <label className="grid gap-2 text-sm">
              <span className="font-medium">{copy.label}</span>
              <Textarea
                value={message}
                maxLength={FEEDBACK_MESSAGE_MAX}
                rows={5}
                autoFocus
                disabled={busy}
                placeholder={copy.placeholder}
                onChange={(event) => setMessage(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                    event.preventDefault()
                    void submit()
                  }
                }}
              />
              <span className="text-xs text-muted-foreground">{copy.hint}</span>
            </label>

            <p className="text-xs text-muted-foreground">If the owner has a question, they’ll write to the email on your account.</p>

            {error ? (
              <p role="alert" className="rounded-xl bg-destructive/10 px-3.5 py-2.5 text-sm text-destructive">
                {error}
              </p>
            ) : null}

            <DialogFooter className="gap-2 sm:gap-0">
              <Button type="button" variant="ghost" disabled={busy} onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={busy || !message.trim()}>
                {busy ? "Sending…" : copy.send}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}
