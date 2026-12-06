"use client"

import { useState, type ReactNode } from "react"
import { Copy, Link2 } from "lucide-react"
import { Panel } from "@/components/community/community-shell"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useCloudQuery } from "@/hooks/use-cloud-query"
import { getCommunity } from "@/lib/cloud/client"
import type { InviteView } from "@/lib/community/api"
import { INVITE_DAYS, INVITE_USES } from "@/lib/community/groups"
import { notifyFailure, notifySuccess } from "@/lib/notify"
import { cn } from "@/lib/utils"

const DAY_LABELS: Record<(typeof INVITE_DAYS)[number], string> = { 1: "1 day", 7: "A week", 30: "30 days" }
const USE_LABELS: Record<(typeof INVITE_USES)[number], string> = { 1: "1 person", 5: "Up to 5 people", 15: "Up to 15 people" }

// The whole address of an invite, to copy and send by text or chat. The server hands back a path
// (InviteView.link), which is made whole here so it works from wherever the circle is opened.
export const inviteAddress = (view: Pick<InviteView, "link">) => new URL(view.link, window.location.origin).toString()

const copyInvite = (view: Pick<InviteView, "link">) =>
  void navigator.clipboard
    .writeText(inviteAddress(view))
    .then(() => notifySuccess("Invite link copied. Send it to your friend."))
    .catch(() => notifyFailure(null, "Couldn't copy the link. Select it and copy it by hand."))

const describeInvite = (view: InviteView) => {
  const { invite } = view
  const uses = `${invite.uses} of ${invite.maxUses ?? "any number"} used`
  const ends = invite.revokedAt
    ? "taken back"
    : invite.expiresAt
      ? `${new Date(invite.expiresAt) < new Date() ? "ended" : "until"} ${new Date(invite.expiresAt).toLocaleDateString()}`
      : "no end date"
  return `Made by ${view.createdBy.displayName} · ${uses} · ${ends}`
}

// Invite links for the circle: how long a link lasts, how many people can use it, copy it, take it
// back. For the owner and co-owners (the server refuses everyone else), so show it only to them:
// Settings → People. A link lets someone make an account in the circle, nothing more. It is plain
// links to copy and send by text; where the circle has email, pass extraActions to add an "Email it"
// button to each active invite.
export function InviteLinks({ className, extraActions }: { className?: string; extraActions?: (view: InviteView) => ReactNode }) {
  const { data, reload } = useCloudQuery(() => getCommunity().listInvites(), [], { collections: ["groupInvites"] })
  const [days, setDays] = useState<string>("7")
  const [uses, setUses] = useState<string>("1")
  const [busy, setBusy] = useState(false)

  const make = () => {
    setBusy(true)
    void getCommunity()
      .createInvite({ days: Number(days), maxUses: Number(uses) })
      .then((view) => {
        copyInvite(view)
        reload()
      })
      .catch((error: unknown) => notifyFailure(error))
      .finally(() => setBusy(false))
  }

  return (
    <div className={cn("space-y-6", className)}>
      <Panel className="space-y-3">
        <h2 className="text-[15px] font-semibold">Make an invite link</h2>
        <p className="text-sm text-muted-foreground">
          Anyone you send the link to can make an account in the circle. Make one for each friend, or one for a few, and take it back whenever you like.
        </p>
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1">
            <Label htmlFor="invite-days">Lasts</Label>
            <Select value={days} onValueChange={setDays}>
              <SelectTrigger id="invite-days" className="min-h-11 w-40">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {INVITE_DAYS.map((value) => (
                  <SelectItem key={value} value={String(value)}>
                    {DAY_LABELS[value]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="invite-uses">Lets in</Label>
            <Select value={uses} onValueChange={setUses}>
              <SelectTrigger id="invite-uses" className="min-h-11 w-44">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {INVITE_USES.map((value) => (
                  <SelectItem key={value} value={String(value)}>
                    {USE_LABELS[value]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <Button className="min-h-11" disabled={busy} onClick={make}>
            <Link2 />
            Make and copy link
          </Button>
        </div>
      </Panel>
      <Panel>
        <h2 className="mb-2 text-[15px] font-semibold">Your invite links</h2>
        {data && data.length === 0 ? (
          <p className="text-sm text-muted-foreground">No invite links yet. Make one above and send it to a friend.</p>
        ) : (
          <ul className="m-0 list-none divide-y divide-border/70 p-0">
            {data?.map((view) => (
              <li key={view.invite.id} className={cn("flex flex-wrap items-center gap-3 py-2.5 text-sm", !view.active && "opacity-60")}>
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">Link ·{view.invite.id.slice(0, 6)}…</span>
                  <span className="block text-xs text-muted-foreground">{describeInvite(view)}</span>
                </span>
                {view.active ? (
                  <>
                    <Button size="sm" variant="ghost" className="min-h-11" onClick={() => copyInvite(view)}>
                      <Copy />
                      Copy
                    </Button>
                    {extraActions?.(view)}
                    <Button
                      size="sm"
                      variant="ghost"
                      className="min-h-11"
                      onClick={() =>
                        void getCommunity()
                          .revokeInvite(view.invite.id)
                          .then(() => notifySuccess("Invite taken back."))
                          .catch((error: unknown) => notifyFailure(error))
                      }
                    >
                      Take back
                    </Button>
                  </>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  )
}
