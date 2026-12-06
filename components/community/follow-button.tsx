"use client"

// Following a book, or the writer behind it. Free for everyone in the circle: new chapters show on the
// reader's Following shelf, and Lucy brings the news when a writer publishes a new book or an update
// (lib/community/forum-follows.ts).

import { useEffect, useState } from "react"
import { Check, Plus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Label } from "@/components/ui/label"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { getCommunity } from "@/lib/cloud/client"
import type { FollowKind } from "@/lib/community/types"
import { notifyFailure, notifySuccess } from "@/lib/notify"

const plural = (count: number) => `${count.toLocaleString()} ${count === 1 ? "follower" : "followers"}`

export function FollowerCount({ count, className }: { count: number; className?: string }) {
  if (count <= 0) return null
  return <span className={className}>{plural(count)}</span>
}

interface Target {
  kind: FollowKind
  id: string
  name: string
}

// A book's Follow button: follows the book, with its writer as a choice once following.
export function BookFollowButton({
  book,
  author,
  following,
  size = "lg",
}: {
  book: Target
  // The writer the book is by.
  author: Target
  following: { work: boolean; author: boolean } | null
  size?: "lg" | "default"
}) {
  const [state, setState] = useState(following ?? { work: false, author: false })
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState(false)
  // Following changes as the book reloads, here or in another tab.
  useEffect(() => {
    if (following) setState({ work: following.work, author: following.author })
  }, [following?.work, following?.author]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!following) return null

  const set = async (target: Target, value: boolean) => {
    setBusy(true)
    try {
      return await getCommunity().setFollow({ kind: target.kind, targetId: target.id, following: value })
    } catch (caught) {
      notifyFailure(caught, "Couldn't change that. Try again in a moment.")
      return null
    } finally {
      setBusy(false)
    }
  }

  const follow = async () => {
    const result = await set(book, true)
    if (!result) return
    setState((current) => ({ ...current, work: true }))
    setOpen(true)
    notifySuccess(`You’re following ${book.name}. New chapters show on your Following shelf.`)
  }

  const setAuthor = async (value: boolean) => {
    if (await set(author, value)) setState((current) => ({ ...current, author: value }))
  }

  const unfollow = async () => {
    if (!(await set(book, false))) return
    setState((current) => ({ ...current, work: false }))
    setOpen(false)
  }

  if (!state.work) {
    return (
      <Button size={size} variant="outline" className="min-h-11" disabled={busy} onClick={() => void follow()}>
        <Plus />
        Follow
      </Button>
    )
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button size={size} variant="outline" className="min-h-11 bg-brand-soft text-primary dark:bg-primary/20">
          <Check />
          Following
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[min(300px,calc(100vw-1.5rem))] space-y-3">
        <p className="text-sm text-muted-foreground">New chapters show on your Following shelf in the Library, and Lucy brings you the news.</p>
        <Label className="flex items-start gap-2.5 font-normal">
          <Checkbox checked={state.author} disabled={busy} onCheckedChange={(checked) => void setAuthor(checked === true)} className="mt-0.5" />
          <span>
            <span className="font-medium">Follow {author.name} too</span>
            <span className="block text-xs text-muted-foreground">Hear about their new books as well.</span>
          </span>
        </Label>
        <Button variant="ghost" size="sm" className="min-h-11 w-full" disabled={busy} onClick={() => void unfollow()}>
          Unfollow {book.name}
        </Button>
      </PopoverContent>
    </Popover>
  )
}

// Following a writer from their profile.
export function NameFollowButton({
  target,
  following,
  onCount,
}: {
  target: Target
  following: { following: boolean } | null | undefined
  onCount?: (count: number) => void
}) {
  const [state, setState] = useState(following ?? { following: false })
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (following) setState({ following: following.following })
  }, [following?.following]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!following) return null

  const set = async (value: boolean) => {
    setBusy(true)
    try {
      const result = await getCommunity().setFollow({ kind: target.kind, targetId: target.id, following: value })
      setState({ following: result.following })
      onCount?.(result.followerCount)
      if (value && !state.following) notifySuccess(`You’re following ${target.name}. Their new books and chapters show on your Following shelf.`)
    } catch (caught) {
      notifyFailure(caught, "Couldn't change that. Try again in a moment.")
    } finally {
      setBusy(false)
    }
  }

  if (!state.following) {
    return (
      <Button variant="outline" size="sm" className="min-h-11" disabled={busy} onClick={() => void set(true)}>
        <Plus />
        Follow
      </Button>
    )
  }
  return (
    <Button variant="outline" size="sm" className="min-h-11 bg-brand-soft text-primary dark:bg-primary/20" disabled={busy} onClick={() => void set(false)} aria-label={`Following ${target.name}. Press to unfollow.`}>
      <Check />
      Following
    </Button>
  )
}
