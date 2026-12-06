"use client"

import { useState, type ReactNode } from "react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { notifyFailure } from "@/lib/notify"

// Deleting an account can't be undone, so the handle has to be typed out first. Used for a writer's own
// account (Settings → Your account) and by the circle's owner removing someone (Settings → People). Threads and replies on the
// circle's board stay up under "[deleted]" unless the box to erase them is ticked (lib/community/removal.ts).
export function DeleteAccountDialog({
  open,
  onOpenChange,
  handle,
  title,
  children,
  confirmLabel = "Delete account",
  onConfirm,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  handle: string
  title: string
  children: ReactNode
  // The button that does it.
  confirmLabel?: string
  onConfirm: (typedHandle: string, options: { erasePosts: boolean }) => Promise<void>
}) {
  const [typed, setTyped] = useState("")
  const [erasePosts, setErasePosts] = useState(false)
  const [busy, setBusy] = useState(false)
  const matches = typed.trim().replace(/^@/, "").toLowerCase() === handle

  const confirm = async () => {
    if (!matches || busy) return
    setBusy(true)
    try {
      await onConfirm(typed.trim(), { erasePosts })
      setTyped("")
      setErasePosts(false)
      onOpenChange(false)
    } catch (error) {
      notifyFailure(error)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (busy) return
        if (!next) {
          setTyped("")
          setErasePosts(false)
        }
        onOpenChange(next)
      }}
    >
      <DialogContent className="w-[calc(100%-1.5rem)] max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription asChild>
            <div className="space-y-2 text-sm text-muted-foreground">{children}</div>
          </DialogDescription>
        </DialogHeader>
        <Label className="flex items-start gap-2.5 font-normal">
          <Checkbox checked={erasePosts} disabled={busy} onCheckedChange={(checked) => setErasePosts(checked === true)} className="mt-0.5" />
          <span>
            <span className="font-medium">Also erase threads and replies on the board</span>
            <span className="block text-xs text-muted-foreground">Otherwise they stay up as “[deleted]”, without a name, so the others keep the notes they were given.</span>
          </span>
        </Label>
        <div className="space-y-1.5">
          <Label htmlFor="delete-account-handle">
            Type <span className="font-semibold">@{handle}</span> to confirm
          </Label>
          <Input
            id="delete-account-handle"
            value={typed}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            onChange={(event) => setTyped(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") void confirm()
            }}
          />
        </div>
        <DialogFooter>
          <Button variant="ghost" disabled={busy} onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button variant="destructive" disabled={!matches || busy} onClick={() => void confirm()}>
            {busy ? "Deleting…" : confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
