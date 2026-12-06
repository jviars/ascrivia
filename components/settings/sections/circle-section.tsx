"use client"

// Settings → Circle, for the owner and co-owners: the circle's name, a note across the top of every page,
// and a few words on how friends can chip in toward hosting. All of it is shown to everyone in the
// circle. (The name and the note used to be Admin → The circle.)

import { useEffect, useState } from "react"
import Link from "next/link"
import { SettingRow, SettingsSection } from "@/components/settings/settings-primitives"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { useCircleName } from "@/hooks/use-circle"
import { useCloudQuery } from "@/hooks/use-cloud-query"
import { getCommunity } from "@/lib/cloud/client"
import type { SiteSettingsPatch } from "@/lib/community/api"
import { CIRCLE_HREF } from "@/lib/community/groups"
import { ANNOUNCEMENT_MAX, CHIP_IN_MAX, CIRCLE_NAME_MAX } from "@/lib/community/site"
import type { SiteAnnouncement, SiteSettings } from "@/lib/community/types"
import { notifyFailure, notifySuccess } from "@/lib/notify"

function NameForm() {
  const current = useCircleName()
  const [name, setName] = useState(current)
  const [busy, setBusy] = useState(false)
  useEffect(() => setName(current), [current])
  return (
    <SettingRow
      className="is-stacked"
      label="Name"
      description="Shown to everyone in the circle: on the board, in the news, and as the circle’s own account."
      htmlFor="circle-name"
    >
      <div className="flex w-full flex-wrap gap-2">
        <Input id="circle-name" value={name} maxLength={CIRCLE_NAME_MAX} className="min-h-11 min-w-[220px] flex-1" onChange={(event) => setName(event.target.value)} />
        <Button
          variant="outline"
          className="min-h-11"
          disabled={busy || name.trim().length < 2 || name.trim() === current}
          onClick={() => {
            setBusy(true)
            void getCommunity()
              .setCircleName(name)
              .then(() => notifySuccess("Renamed. Everyone sees it now."))
              .catch((error: unknown) => notifyFailure(error))
              .finally(() => setBusy(false))
          }}
        >
          Save name
        </Button>
      </div>
    </SettingRow>
  )
}

// Saves part of the settings, saying so.
const useSave = () => {
  const [busy, setBusy] = useState(false)
  const save = async (patch: SiteSettingsPatch, done = "Saved. Everyone sees it now.") => {
    setBusy(true)
    try {
      await getCommunity().updateSiteSettings(patch)
      notifySuccess(done)
      return true
    } catch (error) {
      notifyFailure(error)
      return false
    } finally {
      setBusy(false)
    }
  }
  return { busy, save }
}

function NoteForm({ settings }: { settings: SiteSettings }) {
  const [text, setText] = useState(settings.announcement?.text ?? "")
  const [link, setLink] = useState(settings.announcement?.link ?? "")
  const [tone, setTone] = useState<SiteAnnouncement["tone"]>(settings.announcement?.tone ?? "info")
  const { busy, save } = useSave()
  return (
    <SettingRow
      className="is-stacked"
      label="A note for everyone"
      description={
        <>
          A banner across the top of every page. People can dismiss it, and a new note shows again. For a longer update, start a thread on{" "}
          <Link href={CIRCLE_HREF} className="font-medium text-foreground underline-offset-2 hover:underline">
            the circle’s board
          </Link>
          .
        </>
      }
      htmlFor="circle-note"
    >
      <div className="w-full space-y-3">
        <Textarea id="circle-note" value={text} maxLength={ANNOUNCEMENT_MAX} rows={2} placeholder="Sprint night is Tuesday at 8. Bring a snack." onChange={(event) => setText(event.target.value)} />
        <div className="flex flex-wrap gap-2">
          <Input value={link} placeholder="Link (optional), like /community" className="min-h-11 min-w-[220px] flex-1" aria-label="Link" onChange={(event) => setLink(event.target.value)} />
          <Select value={tone} onValueChange={(value) => setTone(value as SiteAnnouncement["tone"])}>
            <SelectTrigger className="min-h-11 w-36" aria-label="Tone">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="info">News</SelectItem>
              <SelectItem value="celebrate">Celebration</SelectItem>
              <SelectItem value="warning">Heads up</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" className="min-h-11" disabled={busy || !text.trim()} onClick={() => void save({ announcement: { text, link: link.trim() || null, tone } })}>
            Post note
          </Button>
          {settings.announcement ? (
            <Button variant="ghost" className="min-h-11" disabled={busy} onClick={() => void save({ announcement: null }, "Taken down.").then((ok) => ok && setText(""))}>
              Take it down
            </Button>
          ) : null}
        </div>
      </div>
    </SettingRow>
  )
}

function ChipInForm({ settings }: { settings: SiteSettings }) {
  const [text, setText] = useState(settings.chipIn ?? "")
  const { busy, save } = useSave()
  const saved = settings.chipIn ?? ""
  return (
    <SettingRow
      className="is-stacked"
      label="How to chip in"
      description="A few plain words on how friends can help pay for hosting, like “Send me a few dollars a month on Venmo, @sam.” Everyone in the circle sees it under Usage. Leave it empty to say nothing."
      htmlFor="circle-chip-in"
    >
      <div className="w-full space-y-2">
        <Textarea id="circle-chip-in" value={text} maxLength={CHIP_IN_MAX} rows={3} onChange={(event) => setText(event.target.value)} />
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            className="min-h-11"
            disabled={busy || text.trim() === saved}
            onClick={() => void save({ chipIn: text.trim() || null }, text.trim() ? "Saved. Everyone sees it under Usage." : "Taken down.")}
          >
            {text.trim() || !saved ? "Save note" : "Take it down"}
          </Button>
          <span className="text-xs tabular-nums text-muted-foreground" aria-live="off">
            {text.length} of {CHIP_IN_MAX}
          </span>
        </div>
      </div>
    </SettingRow>
  )
}

export default function CircleSection() {
  const { data: settings } = useCloudQuery(() => getCommunity().getSiteSettings(), [], { collections: ["siteSettings"] })
  return (
    <div className="space-y-8">
      <SettingsSection title="The circle">
        <NameForm />
        {settings ? <NoteForm key={settings.announcement?.id ?? "none"} settings={settings} /> : null}
      </SettingsSection>
      {settings ? (
        <SettingsSection title="Hosting costs">
          <ChipInForm key={settings.chipIn ?? ""} settings={settings} />
        </SettingsSection>
      ) : null}
    </div>
  )
}
