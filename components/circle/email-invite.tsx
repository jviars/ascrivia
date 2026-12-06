"use client"

import { useState } from "react"
import { Mail } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { emailInviteLink } from "@/lib/auth/circle-settings"
import type { InviteView } from "@/lib/community/api"
import { notifyFailure, notifySuccess } from "@/lib/notify"

// "Email it" on an invite link, for a circle that has email (pass it to InviteLinks as extraActions only
// then): sends the link to one address, from the circle's own address. The link still copies as ever.
export function EmailInviteButton({ view }: { view: InviteView }) {
  const [open, setOpen] = useState(false)
  const [to, setTo] = useState("")
  const [busy, setBusy] = useState(false)
  const valid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to.trim())

  const send = async () => {
    if (!valid || busy) return
    setBusy(true)
    try {
      await emailInviteLink(view.invite.id, to.trim())
      notifySuccess(`Invite sent to ${to.trim()}.`)
      setTo("")
      setOpen(false)
    } catch (error) {
      notifyFailure(error)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <Button size="sm" variant="ghost" className="min-h-11" onClick={() => setOpen(true)}>
        <Mail />
        Email it
      </Button>
      <Dialog open={open} onOpenChange={(next) => !busy && setOpen(next)}>
        <DialogContent className="w-[calc(100%-1.5rem)] max-w-md">
          <DialogHeader>
            <DialogTitle>Email this invite</DialogTitle>
            <DialogDescription>
              We’ll send the link to one address, from the circle’s own email. The link works as many times as you set when you made it.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="email-invite-to">Your friend’s email</Label>
            <Input
              id="email-invite-to"
              type="email"
              autoComplete="off"
              className="min-h-11"
              value={to}
              onChange={(event) => setTo(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") void send()
              }}
            />
          </div>
          <DialogFooter>
            <Button variant="ghost" className="min-h-11" disabled={busy} onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button className="min-h-11" disabled={!valid || busy} onClick={() => void send()}>
              {busy ? "Sending…" : "Send the invite"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
