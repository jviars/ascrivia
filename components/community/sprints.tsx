"use client"

// Planning a sprint for the circle, and the countdown shown while one runs.

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { useCircleName } from "@/hooks/use-circle"
import { getCommunity } from "@/lib/cloud/client"
import { EVENT_DESCRIPTION_MAX, EVENT_MINUTES, EVENT_TITLE_MAX, eventHref } from "@/lib/community/groups"
import { notifyFailure } from "@/lib/notify"

// The next round half hour, as a value for a datetime-local input in the writer's own time.
const nextHalfHour = () => {
  const date = new Date(Math.ceil((Date.now() + 15 * 60_000) / (30 * 60_000)) * 30 * 60_000)
  const pad = (value: number) => String(value).padStart(2, "0")
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

export function PlanSprintDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const router = useRouter()
  const circleName = useCircleName()
  const [title, setTitle] = useState("")
  const [description, setDescription] = useState("")
  const [startsAt, setStartsAt] = useState(nextHalfHour)
  const [minutes, setMinutes] = useState("25")
  const [busy, setBusy] = useState(false)

  const submit = async () => {
    setBusy(true)
    try {
      const event = await getCommunity().createGroupEvent({ title, description, startsAt: new Date(startsAt).toISOString(), minutes: Number(minutes) })
      onOpenChange(false)
      setTitle("")
      setDescription("")
      router.push(eventHref(event.id))
    } catch (error) {
      notifyFailure(error, "Couldn’t plan the sprint. Check the time and try again.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[calc(100%-1.5rem)] max-w-md">
        <DialogHeader>
          <DialogTitle>Plan a sprint for {circleName}</DialogTitle>
          <DialogDescription>Everyone writes from their own project at the same time. Whoever says they’re going gets a reminder just before it starts.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="sprint-title">Name</Label>
            <Input id="sprint-title" value={title} maxLength={EVENT_TITLE_MAX} placeholder="Sunday morning pages" onChange={(event) => setTitle(event.target.value)} />
          </div>
          <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
            <div className="space-y-1.5">
              <Label htmlFor="sprint-start">Starts</Label>
              <Input id="sprint-start" type="datetime-local" value={startsAt} onChange={(event) => setStartsAt(event.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="sprint-length">Length</Label>
              <Select value={minutes} onValueChange={setMinutes}>
                <SelectTrigger id="sprint-length" className="w-28">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {EVENT_MINUTES.map((entry) => (
                    <SelectItem key={entry} value={String(entry)}>
                      {entry} minutes
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="sprint-about">
              A note <span className="font-normal text-muted-foreground">(optional)</span>
            </Label>
            <Textarea id="sprint-about" value={description} maxLength={EVENT_DESCRIPTION_MAX} rows={2} placeholder="Cameras off, words on." onChange={(event) => setDescription(event.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button disabled={busy || title.trim().length < 3 || !startsAt} onClick={() => void submit()}>
            Plan it
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export const formatClock = (ms: number) => {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000))
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}` : `${minutes}:${String(seconds).padStart(2, "0")}`
}

// Ticks once a second.
export function useNow(interval = 1000) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), interval)
    return () => window.clearInterval(timer)
  }, [interval])
  return now
}
