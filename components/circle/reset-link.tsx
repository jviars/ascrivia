"use client"

import { useState } from "react"
import { Copy, KeyRound } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { getCommunity } from "@/lib/cloud/client"
import { notifyFailure, notifySuccess } from "@/lib/notify"

// A one-time link for someone who forgot their password, made by the owner (or a co-owner, for members)
// and sent to them by text or in person (CommunityApi.makeResetLink). Show it only where
// canMakeResetLink(viewer's role, their role) in lib/community/site.ts says it works; the server
// checks too.
export function ResetLinkButton({ userId, name }: { userId: string; name: string }) {
  const [open, setOpen] = useState(false)
  const [link, setLink] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const close = (next: boolean) => {
    setOpen(next)
    // The link goes with the dialog: asking again makes a new one, which ends the old.
    if (!next) setLink(null)
  }

  const make = () => {
    setBusy(true)
    getCommunity()
      .makeResetLink(userId)
      .then((made) => setLink(made.link))
      .catch((error: unknown) => notifyFailure(error))
      .finally(() => setBusy(false))
  }

  const copy = () =>
    void navigator.clipboard
      .writeText(link ?? "")
      .then(() => notifySuccess("Link copied. Send it to them in a text or message."))
      .catch(() => notifyFailure(null, "Couldn't copy the link. Select it and copy it by hand."))

  return (
    <>
      <Button size="sm" variant="ghost" className="min-h-11" onClick={() => setOpen(true)}>
        <KeyRound />
        Reset link
      </Button>
      <Dialog open={open} onOpenChange={close}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>A reset link for {name}</DialogTitle>
            <DialogDescription>
              {link
                ? `Send this to ${name} in a text or a message. They open it, choose a new password, and they’re back in. It works once and lasts a day.`
                : `If ${name} forgot their password and the circle can’t email them, make a link for them to choose a new one. Making a new link ends any earlier one.`}
            </DialogDescription>
          </DialogHeader>
          {link ? (
            <div className="space-y-3">
              <Input readOnly value={link} aria-label={`Reset link for ${name}`} className="font-mono text-xs" onFocus={(event) => event.currentTarget.select()} />
              <p className="text-xs text-muted-foreground">Anyone who opens this link can choose a new password for {name}, so send it only to them.</p>
            </div>
          ) : null}
          <DialogFooter>
            {link ? (
              <Button className="min-h-11" onClick={copy}>
                <Copy />
                Copy link
              </Button>
            ) : (
              <Button className="min-h-11" disabled={busy} onClick={make}>
                {busy ? "Making the link…" : "Make the link"}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
