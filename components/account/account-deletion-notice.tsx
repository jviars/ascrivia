"use client"

// For a writer who deleted their account and signed in again within ACCOUNT_DELETION_DAYS: when it
// goes for good, and a way to keep it, with their books back in the Library (cancelAccountDeletion).

import { useState } from "react"
import { useSession } from "@/components/account/session-provider"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { getAuth, getCommunity } from "@/lib/cloud/client"
import { notifyFailure, notifySuccess } from "@/lib/notify"

export function AccountDeletionNotice() {
  const { user } = useSession()
  const [busy, setBusy] = useState(false)
  const deletesOn = user?.deletionScheduledFor ?? null
  if (!deletesOn) return null

  const keep = async () => {
    setBusy(true)
    try {
      await getCommunity().cancelAccountDeletion()
      notifySuccess("Welcome back. Your account is yours again, with your books back in the Library.")
    } catch (caught) {
      notifyFailure(caught)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open>
      <DialogContent className="w-[calc(100%-1.5rem)] max-w-md [&>button:last-child]:hidden" onEscapeKeyDown={(event) => event.preventDefault()} onPointerDownOutside={(event) => event.preventDefault()}>
        <DialogHeader>
          <DialogTitle>Your account is set to be deleted</DialogTitle>
          <DialogDescription>
            It&apos;s hidden, and everything in it goes for good on{" "}
            {new Date(deletesOn).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}. Keep it, and your profile and published
            books come back as they were.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="ghost" disabled={busy} onClick={() => void getAuth().signOut().catch(() => {})}>
            Sign out
          </Button>
          <Button disabled={busy} onClick={() => void keep()}>
            Keep my account
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
