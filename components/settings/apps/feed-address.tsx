"use client"

// A writer's private address for the Calendar feed or the Shelf feed, on the app's page: the address with a Copy button,
// buttons and plain steps for adding it to the calendar or feed reader they use, and a way to make a new one. It shows
// only for a writer who turned the app on for themselves (the address is made the first time they look, and it is the
// same one every time after, until they replace it). The address is a secret: anyone who has it can see what the feed
// shows, so the page says so and makes replacing it easy.

import { useEffect, useId, useState, type ReactNode } from "react"
import { Copy, ExternalLink } from "lucide-react"
import { Panel } from "@/components/community/community-shell"
import { DateTile, LogoTile } from "@/components/settings/apps/app-icon"
import { Problem } from "@/components/settings/apps/parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useCircleName } from "@/hooks/use-circle"
import type { AppState } from "@/lib/apps/views"
import { getFeedAddress, makeFeedAddress, type FeedAddress, type FeedApp } from "@/lib/auth/writing-apps"
import { notifySuccess } from "@/lib/notify"

function Steps({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className="rounded-xl bg-overlay/[0.04] px-3 py-1">
      <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium">{title}</summary>
      <div className="space-y-2 pb-3 text-sm text-muted-foreground">{children}</div>
    </details>
  )
}

const Step = ({ children }: { children: ReactNode }) => <li>{children}</li>

function Buttons({ links }: { links: { label: string; href: string; logo: ReactNode }[] }) {
  return (
    <div className="flex flex-wrap gap-2">
      {links.map((link) => (
        <Button key={link.label} variant="outline" size="sm" className="min-h-11" asChild>
          <a href={link.href} target="_blank" rel="noopener noreferrer">
            {link.logo}
            {link.label}
            <ExternalLink aria-hidden="true" />
          </a>
        </Button>
      ))}
    </div>
  )
}

/** The calendar apps' steps for adding a private calendar address, and the buttons that start them. */
function CalendarHelp({ url, circle }: { url: string; circle: string }) {
  const webcal = url.replace(/^https?:/, "webcal:")
  return (
    <div className="space-y-3">
      <Buttons
        links={[
          { label: "Add to Google Calendar", href: `https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcal)}`, logo: <LogoTile logo="google-calendar" size="xs" /> },
          { label: "Add to Apple Calendar", href: webcal, logo: <DateTile size="xs" /> },
          { label: "Add to Outlook", href: `https://outlook.live.com/calendar/0/addfromweb?url=${encodeURIComponent(url)}&name=${encodeURIComponent(circle)}`, logo: <LogoTile logo="outlook" size="xs" /> },
        ]}
      />
      <Steps title="Steps for Google Calendar">
        <ol className="m-0 list-decimal space-y-1.5 pl-5">
          <Step>Open Google Calendar on a computer. The phone app can’t add a calendar from an address.</Step>
          <Step>Next to “Other calendars”, press +, then “From URL”.</Step>
          <Step>Paste your address and press “Add calendar”.</Step>
        </ol>
        <p>Google looks for changes about once a day, so a new sprint can take a while to show up. Once it’s added, it’s on your phone too.</p>
      </Steps>
      <Steps title="Steps for Apple Calendar">
        <ol className="m-0 list-decimal space-y-1.5 pl-5">
          <Step>On a Mac: in Calendar, choose File, then “New Calendar Subscription”, paste your address and press Subscribe.</Step>
          <Step>On an iPhone or iPad: open Settings, find Calendar (under Apps on newer iPhones), then Accounts, Add Account, Other, “Add Subscribed Calendar”. Paste your address.</Step>
        </ol>
      </Steps>
      <Steps title="Steps for Outlook">
        <ol className="m-0 list-decimal space-y-1.5 pl-5">
          <Step>Outlook on the web: open Calendar, press “Add calendar”, then “Subscribe from web”. Paste your address, name it and press Import.</Step>
          <Step>Outlook for Windows: File, Account Settings, Account Settings, then the “Internet Calendars” tab and New. Paste your address.</Step>
        </ol>
        <p>Outlook can take several hours to show changes.</p>
      </Steps>
    </div>
  )
}

function ReaderHelp() {
  return (
    <Steps title="Steps for a feed reader">
      <ol className="m-0 list-decimal space-y-1.5 pl-5">
        <Step>In your feed reader (Feedly, Inoreader, NetNewsWire, Reeder and most others), choose “Add feed”, “Subscribe” or +.</Step>
        <Step>Paste your address. New books and chapters then show up as they’re added to the shelf.</Step>
      </ol>
      <p>Use the RSS address only if your reader asks for RSS and won’t take the first one.</p>
    </Steps>
  )
}

function AddressRow({ label, value, onCopy }: { label: string; value: string; onCopy: () => void }) {
  const id = useId()
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <div className="flex gap-2">
        <Input id={id} readOnly value={value} spellCheck={false} className="min-h-11 font-mono text-xs" onFocus={(event) => event.currentTarget.select()} />
        <Button type="button" variant="outline" className="min-h-11 shrink-0" onClick={onCopy}>
          <Copy aria-hidden="true" />
          Copy
        </Button>
      </div>
    </div>
  )
}

export function FeedAddressPanel({ app, state }: { app: FeedApp; state: AppState }) {
  const circle = useCircleName()
  const available = state.on && Boolean(state.mine?.on)
  const [feed, setFeed] = useState<FeedAddress | null | undefined>(undefined)
  const [origin, setOrigin] = useState("")
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  // Counts the writer's "Try again" after a failed look, so the effect below runs again.
  const [attempt, setAttempt] = useState(0)

  // The first look makes the writer's address; every look after finds the same one.
  useEffect(() => {
    if (!available) {
      setFeed(null)
      return
    }
    let alive = true
    setOrigin(window.location.origin)
    getFeedAddress(app)
      .then((reply) => reply.feed ?? makeFeedAddress(app).then((made) => made.feed))
      .then((found) => {
        if (alive) setFeed(found)
      })
      .catch((error: unknown) => {
        if (!alive) return
        setFeed(null)
        setProblem(error instanceof Error ? error.message : "Couldn’t make your address just now. Try again.")
      })
    return () => {
      alive = false
    }
  }, [app, available, attempt])

  if (!available) return null
  if (feed === undefined) return <div className="h-40 animate-pulse rounded-2xl bg-overlay/5" aria-hidden="true" />

  const tryAgain = () => {
    setProblem(null)
    setFeed(undefined)
    setAttempt((count) => count + 1)
  }

  const renew = async () => {
    setBusy(true)
    setProblem(null)
    try {
      setFeed((await makeFeedAddress(app, true)).feed)
      setConfirming(false)
      notifySuccess("Here’s your new address. The old one has stopped working.")
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "Couldn’t make a new address. Try again.")
    } finally {
      setBusy(false)
    }
  }

  const copy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value)
      notifySuccess("Copied.")
    } catch {
      setProblem("Couldn’t copy it. Select the address and copy it yourself.")
    }
  }

  const calendar = app === "calendar"
  const main = feed ? `${origin}${feed.paths[calendar ? "ics" : "atom"]}` : ""
  const second = feed && !calendar ? `${origin}${feed.paths.rss}` : ""
  // Google, Outlook and feed readers online fetch the address themselves, so they can't reach a circle that is only on this computer.
  const reachable = /^https:\/\//.test(origin) && !/^https:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/.test(origin)

  return (
    <Panel className="space-y-5">
      <div>
        <h3 className="font-serif text-xl font-medium">Your private address</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          {calendar
            ? "This address is yours alone. Anyone who has it can see the circle’s sprints and challenges and your own follow-up dates, so keep it to yourself."
            : "This address is yours alone. Anyone who has it can see the titles of new books and chapters on the circle’s shelf, so keep it to yourself."}
        </p>
      </div>
      {problem ? <Problem>{problem}</Problem> : null}
      {!feed ? (
        <Button type="button" variant="outline" className="min-h-11" onClick={tryAgain}>
          Try again
        </Button>
      ) : null}
      {feed ? (
        <>
          <AddressRow label={calendar ? "Calendar address" : "Feed address"} value={main} onCopy={() => void copy(main)} />
          {second ? <AddressRow label="The same feed as RSS" value={second} onCopy={() => void copy(second)} /> : null}
          {!reachable ? (
            <p className="rounded-xl bg-warning/12 px-3 py-2.5 text-sm text-warning-text">
              This circle isn’t on a public https address right now, so services that fetch from the internet (Google Calendar, Outlook, online feed readers) can’t reach it. Apps on your own computer can.
            </p>
          ) : null}
          {calendar ? <CalendarHelp url={main} circle={circle} /> : <ReaderHelp />}
          <div className="space-y-2 border-t border-border pt-4">
            {confirming ? (
              <div className="space-y-2">
                <p className="rounded-xl bg-warning/12 px-3 py-2.5 text-sm text-warning-text">
                  Make a new address? The one you have now stops working in every {calendar ? "calendar" : "reader"} that uses it, and you’ll add the new one.
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" className="min-h-11" disabled={busy} onClick={() => void renew()}>
                    {busy ? "Making…" : "Yes, make a new one"}
                  </Button>
                  <Button type="button" variant="ghost" className="min-h-11" disabled={busy} onClick={() => setConfirming(false)}>
                    Keep this one
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <Button type="button" variant="outline" className="min-h-11" onClick={() => setConfirming(true)}>
                  Make a new address
                </Button>
                <p className="text-xs text-muted-foreground">Do this if it ever gets shared by mistake. Turning the app off for yourself also stops it for good, and turning it on again gives you a new one.</p>
              </div>
            )}
          </div>
        </>
      ) : null}
    </Panel>
  )
}
