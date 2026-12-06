"use client"

import { useEffect, useState } from "react"
import { Lock, PenLine, Users } from "lucide-react"
import { UserAvatar } from "@/components/community/user-avatar"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { getCommunity } from "@/lib/cloud/client"
import type { ShareSettings } from "@/lib/community/api"
import type { ShareRole } from "@/lib/community/types"
import { notifyError, notifySuccess } from "@/lib/notify"

interface ShareDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  projectId: string
  projectName: string
  // Saves the project first, so the people you share with read what's on screen.
  beforeShare?: () => Promise<boolean>
  onShared?: () => void
}

const ROLE_LABELS: Record<ShareRole, string> = {
  reader: "Can read",
  commenter: "Can comment",
  editor: "Editor",
  "co-writer": "Co-writer",
}

// What each role can do, in the order the menu offers them.
const ROLE_NOTES: { role: ShareRole; note: string }[] = [
  { role: "reader", note: "reads your latest saved draft as a book." },
  { role: "commenter", note: "reads it and leaves notes and reactions on the lines." },
  { role: "editor", note: "opens the project with you, and every change they make to the text is a suggestion for you to accept or reject." },
  { role: "co-writer", note: "opens the project and writes in it with you, live." },
]

// Editors and co-writers both work in the project's writing room.
const IN_ROOM: ShareRole[] = ["editor", "co-writer"]

export function ShareDialog({ open, onOpenChange, projectId, projectName, beforeShare, onShared }: ShareDialogProps) {
  const [settings, setSettings] = useState<ShareSettings | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [roles, setRoles] = useState<Record<string, ShareRole>>({})
  const [scope, setScope] = useState<"all" | "chosen">("all")
  const [chosen, setChosen] = useState<Set<string>>(new Set())
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    let alive = true
    setSettings(null)
    setLoadError(null)
    const load = async () => {
      if (beforeShare) await beforeShare()
      const next = await getCommunity().getShareSettings(projectId)
      if (!alive) return
      setSettings(next)
      setRoles(Object.fromEntries((next.share?.grants ?? []).map((grant) => [grant.userId, grant.role])))
      setScope(next.share?.chapterIds ? "chosen" : "all")
      setChosen(new Set(next.share?.chapterIds ?? next.chapters.map((chapter) => chapter.id)))
    }
    load().catch((error: unknown) => {
      if (alive) setLoadError(error instanceof Error ? error.message : "Couldn’t load sharing. Close this and try again.")
    })
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load once each time the dialog opens
  }, [open, projectId])

  const toggleFriend = (userId: string, include: boolean) => {
    setRoles((current) => {
      const next = { ...current }
      if (include) next[userId] = next[userId] ?? "commenter"
      else delete next[userId]
      return next
    })
  }

  const save = async (grants: { userId: string; role: ShareRole }[]) => {
    setSaving(true)
    try {
      const chapterIds = scope === "all" ? null : Array.from(chosen)
      const share = await getCommunity().saveShare(projectId, { grants, chapterIds })
      notifySuccess(share ? `Shared “${projectName}” with ${grants.length} ${grants.length === 1 ? "person" : "people"}.` : `“${projectName}” is private again.`)
      onShared?.()
      onOpenChange(false)
    } catch (error) {
      notifyError(error instanceof Error ? error.message : "Couldn’t update sharing. Try again in a moment.")
    } finally {
      setSaving(false)
    }
  }

  const grants = Object.entries(roles).map(([userId, role]) => ({ userId, role }))
  const wasShared = Boolean(settings?.share)
  const coWriters = grants.filter((grant) => grant.role === "co-writer").length
  const editors = grants.filter((grant) => grant.role === "editor").length

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[calc(100%-1.5rem)] max-w-lg">
        <DialogHeader>
          <DialogTitle>Who’s reading along?</DialogTitle>
          <DialogDescription>
            Readers see your latest saved draft as it grows; notes and research stay yours. Editors and co-writers open the whole
            project with you. Change this or stop sharing any time.
          </DialogDescription>
        </DialogHeader>

        {loadError ? (
          <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive-text">{loadError}</p>
        ) : !settings ? (
          <p className="py-8 text-center text-sm text-muted-foreground">Saving and loading the circle…</p>
        ) : (
          <div className="max-h-[60vh] space-y-5 overflow-y-auto pr-1">
            <section className="space-y-2">
              <h3 className="text-[14.5px] font-semibold">People in the circle</h3>
              {settings.friends.length === 0 ? (
                <div className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
                  <Users className="mx-auto mb-2 h-5 w-5" />
                  Nobody else is in the circle yet. Once a friend joins, you can share with them here.
                </div>
              ) : (
                <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-background">
                  {settings.friends.map((friend) => {
                    const included = friend.id in roles
                    const checkboxId = `share-${friend.id}`
                    return (
                      <li key={friend.id} className="flex min-h-14 items-center gap-3 px-3.5 py-2">
                        <Checkbox id={checkboxId} checked={included} onCheckedChange={(value) => toggleFriend(friend.id, value === true)} />
                        <Label htmlFor={checkboxId} className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 font-normal">
                          <UserAvatar user={friend} size="sm" />
                          <span className="min-w-0">
                            <span className="block truncate text-sm font-medium">{friend.displayName}</span>
                            <span className="block truncate text-xs text-muted-foreground">@{friend.handle}</span>
                          </span>
                        </Label>
                        <Select
                          value={roles[friend.id] ?? "commenter"}
                          disabled={!included}
                          onValueChange={(value) => setRoles((current) => ({ ...current, [friend.id]: value as ShareRole }))}
                        >
                          <SelectTrigger className="min-h-11 w-[9.5rem] text-xs" aria-label={`What ${friend.displayName} can do`}>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="reader">{ROLE_LABELS.reader}</SelectItem>
                            <SelectItem value="commenter">{ROLE_LABELS.commenter}</SelectItem>
                            {IN_ROOM.map((role) => (
                              <SelectItem key={role} value={role}>
                                {ROLE_LABELS[role]}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </li>
                    )
                  })}
                </ul>
              )}
              {settings.friends.length > 0 ? (
                <dl className="space-y-1 px-1 text-xs text-muted-foreground">
                  {ROLE_NOTES.map(({ role, note }) => (
                    <div key={role}>
                      <dt className="inline font-semibold text-foreground">{ROLE_LABELS[role]}</dt> <dd className="inline">{note}</dd>
                    </div>
                  ))}
                </dl>
              ) : null}
              {coWriters + editors > 0 ? (
                <p className="flex items-start gap-2 rounded-md bg-overlay/5 px-3 py-2 text-xs text-muted-foreground">
                  <PenLine className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  {coWriters > 0 && editors > 0 ? "Co-writers and editors" : coWriters > 0 ? "Co-writers" : "Editors"} open every page, with your
                  notes, research and story bible, and see each other work as it happens.{" "}
                  {editors > 0 ? "What editors change in the text waits, marked, for you to accept or reject. " : ""}Only you can share, publish, or
                  rename the project from Your Projects.
                </p>
              ) : null}
            </section>

            <section className="space-y-2">
              <h3 className="text-[14.5px] font-semibold">What readers can open</h3>
              {settings.chapters.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  Nothing to read yet. Chapters appear here once they have text and are included in compile.
                </p>
              ) : (
                <>
                  <RadioGroup value={scope} onValueChange={(value) => setScope(value as "all" | "chosen")} className="gap-2">
                    <Label className="flex items-center gap-2 font-normal">
                      <RadioGroupItem value="all" />
                      Every chapter, including ones I add later
                    </Label>
                    <Label className="flex items-center gap-2 font-normal">
                      <RadioGroupItem value="chosen" />
                      Only the chapters I pick
                    </Label>
                  </RadioGroup>
                  {scope === "chosen" ? (
                    <ul className="space-y-1 rounded-2xl border border-border p-2">
                      {settings.chapters.map((chapter) => (
                        <li key={chapter.id}>
                          <Label className="flex items-center gap-2 rounded-md px-1 py-1 font-normal hover:bg-overlay/5">
                            <Checkbox
                              checked={chosen.has(chapter.id)}
                              onCheckedChange={(value) =>
                                setChosen((current) => {
                                  const next = new Set(current)
                                  if (value === true) next.add(chapter.id)
                                  else next.delete(chapter.id)
                                  return next
                                })
                              }
                            />
                            <span className="min-w-0 flex-1 truncate">{chapter.title}</span>
                            <span className="text-xs text-muted-foreground">{chapter.wordCount.toLocaleString()} words</span>
                          </Label>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </>
              )}
            </section>

            <p className="flex items-start gap-2 rounded-md bg-overlay/5 px-3 py-2 text-xs text-muted-foreground">
              <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              Only the people you pick can open this. It doesn’t appear on your profile or on the shelf.
            </p>
          </div>
        )}

        <DialogFooter className="gap-2 sm:gap-0">
          {wasShared ? (
            <Button variant="outline" className="sm:mr-auto" disabled={saving} onClick={() => void save([])}>
              Stop sharing
            </Button>
          ) : null}
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            disabled={saving || !settings || (grants.length === 0 && !wasShared) || (scope === "chosen" && chosen.size === 0)}
            onClick={() => void save(grants)}
          >
            {saving ? "Saving…" : grants.length === 0 && wasShared ? "Make private" : "Share"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
