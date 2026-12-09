"use client"

// The circle's critique swaps (lib/critique-swaps.ts): put a piece up with what you'd like from a reader,
// offer one of yours on someone else's, pick an offer, and say when your notes are sent. Picking an offer
// shares each piece with the other writer for notes; nothing is shared before.

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { ArrowLeftRight, Check, Repeat2 } from "lucide-react"
import { EmptyNote, Panel } from "@/components/community/community-shell"
import { UserAvatar } from "@/components/community/user-avatar"
import { UserText } from "@/components/community/user-text"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { useCloudQuery } from "@/hooks/use-cloud-query"
import { getProjectStore } from "@/lib/cloud/client"
import { formatRelativeTime } from "@/lib/community/text"
import {
  acceptSwapOffer,
  listCritiqueSwaps,
  markSwapNotesSent,
  offerCritiqueSwap,
  postCritiqueSwap,
  SWAP_ABOUT_MAX,
  SWAP_NOTE_MAX,
  SWAP_WANTS_MAX,
  withdrawCritiqueSwap,
  withdrawSwapOffer,
  type CritiqueSwaps,
  type CritiqueSwapView,
  type SwapPiece,
} from "@/lib/critique-swaps"
import { notifyFailure } from "@/lib/notify"

const words = (piece: SwapPiece) => `${piece.words.toLocaleString()} ${piece.words === 1 ? "word" : "words"}`

function ProjectPicker({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const { data: projects } = useCloudQuery(() => getProjectStore().list(), [], { collections: ["projects"] })
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger id="swap-project">
        <SelectValue placeholder={projects?.length === 0 ? "You have no projects yet" : "Pick one of your projects"} />
      </SelectTrigger>
      <SelectContent>
        {projects?.map((project) => (
          <SelectItem key={project.id} value={project.id}>
            {project.name} · {project.wordCount.toLocaleString()} words
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

function PostSwapDialog({ open, onOpenChange, onPosted }: { open: boolean; onOpenChange: (open: boolean) => void; onPosted: () => void }) {
  const [projectId, setProjectId] = useState("")
  const [about, setAbout] = useState("")
  const [wants, setWants] = useState("")
  const [busy, setBusy] = useState(false)
  const submit = async () => {
    setBusy(true)
    try {
      await postCritiqueSwap({ projectId, about, wants })
      onOpenChange(false)
      setAbout("")
      setWants("")
      onPosted()
    } catch (caught) {
      notifyFailure(caught)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Put up a piece for a swap</DialogTitle>
          <DialogDescription>Writers offer a piece of theirs in return. Pick one, and you each read and comment on the other&rsquo;s, shared the usual way. Nothing is shared until you pick.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <div className="grid gap-1.5">
            <Label htmlFor="swap-project">Your piece</Label>
            <ProjectPicker value={projectId} onChange={setProjectId} />
            <p className="text-xs text-muted-foreground">They&rsquo;ll read what the project shares: every chapter, or the ones you picked in Share.</p>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="swap-about">What it is</Label>
            <Input id="swap-about" maxLength={SWAP_ABOUT_MAX} placeholder="The first three chapters of a cozy mystery" value={about} onChange={(event) => setAbout(event.target.value)} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="swap-wants">What you&rsquo;d like from a reader</Label>
            <Textarea id="swap-wants" maxLength={SWAP_WANTS_MAX} rows={3} placeholder="Where did you lose interest? Is the detective likeable?" value={wants} onChange={(event) => setWants(event.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button disabled={busy || !projectId || !wants.trim()} onClick={() => void submit()}>
            Put it up
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function OfferDialog({ swap, onOpenChange, onOffered }: { swap: CritiqueSwapView | null; onOpenChange: (open: boolean) => void; onOffered: () => void }) {
  const [projectId, setProjectId] = useState("")
  const [note, setNote] = useState("")
  const [busy, setBusy] = useState(false)
  const submit = async () => {
    if (!swap) return
    setBusy(true)
    try {
      await offerCritiqueSwap(swap.id, { projectId, note })
      onOpenChange(false)
      setNote("")
      onOffered()
    } catch (caught) {
      notifyFailure(caught)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open={Boolean(swap)} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Offer a swap</DialogTitle>
          <DialogDescription>
            If {swap?.owner.displayName} picks your offer, you&rsquo;ll each be able to read and comment on the other&rsquo;s piece.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <div className="grid gap-1.5">
            <Label htmlFor="swap-project">Your piece in return</Label>
            <ProjectPicker value={projectId} onChange={setProjectId} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="swap-note">A note to {swap?.owner.displayName ?? "them"}</Label>
            <Textarea id="swap-note" maxLength={SWAP_NOTE_MAX} rows={2} placeholder="What yours is, and what you'd like back" value={note} onChange={(event) => setNote(event.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button disabled={busy || !projectId} onClick={() => void submit()}>
            Offer it
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function SwapCard({ swap, onChanged, onOffer }: { swap: CritiqueSwapView; onChanged: () => void; onOffer: (swap: CritiqueSwapView) => void }) {
  const [busy, setBusy] = useState(false)
  const act = async (run: () => Promise<unknown>) => {
    setBusy(true)
    try {
      await run()
      onChanged()
    } catch (caught) {
      notifyFailure(caught)
    } finally {
      setBusy(false)
    }
  }
  const mine = swap.role === "owner"
  const yours = mine ? swap.piece : swap.partnerPiece
  const theirs = mine ? swap.partnerPiece : swap.piece
  const other = mine ? swap.partner : swap.owner
  return (
    <li>
      <Panel className="space-y-3">
        <div className="flex items-center gap-2.5 text-[13px] text-muted-foreground">
          <UserAvatar user={swap.owner} size="xs" />
          <span className="truncate">
            {mine ? "You" : swap.owner.displayName} · {formatRelativeTime(swap.createdAt)}
          </span>
        </div>
        <div>
          <h3 className="font-serif text-2xl font-medium leading-tight">{swap.piece.title}</h3>
          <p className="text-[13px] text-muted-foreground">
            {words(swap.piece)}
            {swap.about ? ` · ${swap.about}` : ""}
          </p>
        </div>
        <div className="rounded-xl bg-secondary/60 px-3.5 py-2.5">
          <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">Would like</p>
          <UserText text={swap.wants} className="mt-0.5 text-[15px]" />
        </div>

        {swap.status === "open" && swap.role === "other" ? (
          swap.myOffer ? (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <Check className="h-4 w-4 text-primary" />
              <span>You offered &ldquo;{swap.myOffer.piece.title}&rdquo;.</span>
              <Button variant="ghost" size="sm" disabled={busy} onClick={() => void act(() => withdrawSwapOffer(swap.id))}>
                Take it back
              </Button>
            </div>
          ) : (
            <Button size="sm" onClick={() => onOffer(swap)}>
              <ArrowLeftRight />
              Offer a swap
            </Button>
          )
        ) : null}

        {swap.status === "open" && mine ? (
          <div className="space-y-2">
            {swap.offers.length === 0 ? <p className="text-sm text-muted-foreground">No offers yet. You&rsquo;ll hear from Lucy when one comes.</p> : null}
            <ul className="m-0 list-none space-y-2 p-0">
              {swap.offers.map((offer) => (
                <li key={offer.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-border px-3.5 py-2.5">
                  <UserAvatar user={offer.from} size="sm" />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm">
                      <span className="font-semibold">{offer.from.displayName}</span> offers &ldquo;{offer.piece.title}&rdquo; · {words(offer.piece)}
                    </p>
                    {offer.note ? <p className="text-[13px] text-muted-foreground">{offer.note}</p> : null}
                  </div>
                  <Button size="sm" disabled={busy} onClick={() => void act(() => acceptSwapOffer(swap.id, offer.id))}>
                    Swap with {offer.from.displayName.split(" ")[0]}
                  </Button>
                </li>
              ))}
            </ul>
            <Button
              variant="ghost"
              size="sm"
              className="text-destructive-text"
              disabled={busy}
              onClick={() => {
                if (window.confirm("Take this swap down? Its offers go with it.")) void act(() => withdrawCritiqueSwap(swap.id))
              }}
            >
              Take it down
            </Button>
          </div>
        ) : null}

        {swap.status !== "open" && other && theirs && yours ? (
          <div className="space-y-2.5 border-t border-border pt-3">
            <p className="text-sm">
              Swapping with <span className="font-semibold">{other.displayName}</span>: you read &ldquo;{theirs.title}&rdquo;, they read &ldquo;{yours.title}&rdquo;.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              {swap.readHref ? (
                <Button size="sm" asChild>
                  <Link href={swap.readHref}>Read &ldquo;{theirs.title}&rdquo;</Link>
                </Button>
              ) : null}
              {swap.mineSent ? (
                <span className="inline-flex items-center gap-1.5 text-sm text-muted-foreground">
                  <Check className="h-4 w-4" /> Your notes are sent
                </span>
              ) : (
                <Button size="sm" variant="outline" disabled={busy} onClick={() => void act(() => markSwapNotesSent(swap.id))}>
                  My notes are done
                </Button>
              )}
              <span className="text-sm text-muted-foreground">{swap.theirsSent ? `${other.displayName.split(" ")[0]}'s notes are in.` : `Waiting on ${other.displayName.split(" ")[0]}'s notes.`}</span>
            </div>
          </div>
        ) : null}
      </Panel>
    </li>
  )
}

/** The swaps page: yours, then the circle's open ones. */
export function CritiqueSwapsPage() {
  const [data, setData] = useState<CritiqueSwaps | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [posting, setPosting] = useState(false)
  const [offering, setOffering] = useState<CritiqueSwapView | null>(null)
  const load = useCallback(() => {
    listCritiqueSwaps()
      .then((next) => {
        setData(next)
        setError(null)
      })
      .catch((caught: unknown) => setError(caught instanceof Error ? caught.message : "Couldn't load the swaps."))
  }, [])
  useEffect(load, [load])

  return (
    <div className="mx-auto max-w-3xl">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
            <Link href="/community" className="hover:underline">
              The circle
            </Link>
          </p>
          <h1 className="mt-1 font-serif text-4xl font-medium leading-tight">Critique swaps</h1>
          <p className="mt-2 max-w-xl text-[15px] text-muted-foreground">Read someone&rsquo;s pages, and they read yours. Put a piece up with what you&rsquo;d like, or offer one on someone else&rsquo;s.</p>
        </div>
        <Button onClick={() => setPosting(true)}>
          <Repeat2 />
          Put up a piece
        </Button>
      </div>
      {error ? <p className="text-sm text-destructive-text">{error}</p> : null}
      {data && data.mine.length > 0 ? (
        <section className="mb-10">
          <h2 className="mb-3 font-serif text-2xl font-medium">Yours</h2>
          <ul className="m-0 grid list-none gap-4 p-0">
            {data.mine.map((swap) => (
              <SwapCard key={swap.id} swap={swap} onChanged={load} onOffer={setOffering} />
            ))}
          </ul>
        </section>
      ) : null}
      <section>
        <h2 className="mb-3 font-serif text-2xl font-medium">Looking for a reader</h2>
        {data?.open.length === 0 ? (
          <EmptyNote icon={<ArrowLeftRight className="h-6 w-6" />} title="Nobody's looking just now">
            Put a piece up, and writers in the circle can offer one of theirs in return.
          </EmptyNote>
        ) : (
          <ul className="m-0 grid list-none gap-4 p-0">
            {data?.open.map((swap) => (
              <SwapCard key={swap.id} swap={swap} onChanged={load} onOffer={setOffering} />
            ))}
          </ul>
        )}
      </section>
      <PostSwapDialog open={posting} onOpenChange={setPosting} onPosted={load} />
      <OfferDialog swap={offering} onOpenChange={(open) => (open ? null : setOffering(null))} onOffered={load} />
    </div>
  )
}
