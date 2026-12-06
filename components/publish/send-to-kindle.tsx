"use client"

// "Send to Kindle" beside the EPUB download on the Publish page. It is there only when the circle's owner turned the app
// on. For a writer who hasn't set it up it leads to the app's page; for one who has, it asks first (what goes where,
// and the address Amazon has to approve) and then emails the saved book to their Kindle. Nothing is sent until they
// press Send in that box.

import { useState } from "react"
import Link from "next/link"
import { Tablet } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { useWritingTools } from "@/hooks/use-writing-tools"
import { sendBookToKindle } from "@/lib/auth/writing-apps"
import { notifyError, notifyFailure, notifySuccess } from "@/lib/notify"

interface SendToKindleProps {
  projectId: string
  bookTitle: string
  // Saves the book first, because the EPUB is made from what the circle's server has. False if it couldn't.
  beforeSend?: () => Promise<boolean>
}

export function SendToKindle({ projectId, bookTitle, beforeSend }: SendToKindleProps) {
  const { kindle } = useWritingTools()
  const [open, setOpen] = useState(false)
  const [sending, setSending] = useState(false)
  if (!kindle) return null

  if (kindle.state === "needs-setup") {
    return (
      <Button variant="outline" asChild>
        <Link href="/settings?tab=apps&app=kindle">
          <Tablet />
          Set up Send to Kindle
        </Link>
      </Button>
    )
  }

  const send = async () => {
    setSending(true)
    try {
      if (beforeSend && !(await beforeSend())) {
        notifyError("The book couldn’t be saved just now, so it wasn’t sent. Try again in a moment.")
        return
      }
      const sent = await sendBookToKindle(projectId)
      setOpen(false)
      notifySuccess(`Sent ${sent.title} to ${sent.sentTo}. It should reach your Kindle in a few minutes.`)
    } catch (error) {
      notifyFailure(error, "The book wasn’t sent. Try again in a moment.")
    } finally {
      setSending(false)
    }
  }

  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <Tablet />
        Send to Kindle
      </Button>
      <Dialog open={open} onOpenChange={(next) => !sending && setOpen(next)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Send to your Kindle</DialogTitle>
            <DialogDescription>
              {bookTitle ? `“${bookTitle}”` : "This book"} goes to {kindle.sentTo ?? "your Kindle"} as an EPUB file, by email, through Resend and then Amazon.
            </DialogDescription>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            Amazon only takes documents from addresses on your Approved Personal Document E-mail List.
            {kindle.from ? (
              <>
                {" "}
                If you haven’t yet, add <span className="break-all font-medium text-foreground">{kindle.from}</span> to it in your Amazon account first; otherwise Amazon drops the book without telling anyone.
              </>
            ) : null}
          </p>
          <DialogFooter>
            <Button variant="ghost" disabled={sending} onClick={() => setOpen(false)}>
              Not now
            </Button>
            <Button variant="bookcloth" disabled={sending} onClick={() => void send()}>
              {sending ? "Sending…" : "Send it"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
