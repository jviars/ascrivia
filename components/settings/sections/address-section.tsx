"use client"

// Settings → Web address, for the owner: where the circle lives on the web and how to give it an address of
// your own, like write.yourdomain.com. It's a guide, not a switch: adding the domain happens on Railway
// (the app service → Settings → Networking), and everything here follows from how the app is built.
//
//  - The browser signs in at whatever address the page was opened on (lib/cloud/client.ts uses
//    window.location.origin), the server passes that to the sign-in service, and a sign-in token is
//    checked against the circle's secret, not an address. So sign-in needs no change on a new address.
//  - Browsers keep a sign-in per address, so each person signs in once more on the new one.
//  - Invite links are made from the address you're on when you copy them.
//  - The old Railway address keeps working until it's removed in Railway.
//  - The links the server itself writes into an email (a password reset) use APP_URL, which the deploy sets
//    to the Railway address (lib/site-address.ts). They work from either address; APP_URL can be changed to
//    the new one for those links to show it.

import { useEffect, useState } from "react"
import { ExternalLink } from "lucide-react"
import { Panel } from "@/components/community/community-shell"
import { SettingRow, SettingsSection } from "@/components/settings/settings-primitives"
import { Button } from "@/components/ui/button"
import { getAddressState, type AddressState } from "@/lib/auth/circle-settings"

const hostOf = (address: string | null): string | null => {
  if (!address) return null
  try {
    return new URL(address).host
  } catch {
    return null
  }
}

const RAILWAY_HOME = "https://railway.com/dashboard"

export default function AddressSection() {
  const [state, setState] = useState<AddressState | null | undefined>(undefined)
  const [visiting, setVisiting] = useState<string | null>(null)

  useEffect(() => {
    setVisiting(window.location.host)
    let alive = true
    getAddressState()
      .then((next) => {
        if (alive) setState(next)
      })
      .catch(() => {
        if (alive) setState(null)
      })
    return () => {
      alive = false
    }
  }, [])

  const configuredHost = hostOf(state?.configured ?? null)
  const emailsUseOtherAddress = Boolean(configuredHost && visiting && configuredHost !== visiting)
  const railwayUrl = state?.railway?.settingsUrl ?? null

  return (
    <div className="space-y-8">
      <SettingsSection title="Where the circle is now">
        <SettingRow label="You’re on" description="The address in this browser’s address bar. Invite links you copy from here use it.">
          <span className="break-all font-mono text-sm">{visiting ?? "…"}</span>
        </SettingRow>
        {emailsUseOtherAddress ? (
          <SettingRow
            label="Emailed links name"
            description="Password reset links the circle writes into an email use the address it was set up with. They work from either address."
          >
            <span className="break-all font-mono text-sm">{configuredHost}</span>
          </SettingRow>
        ) : null}
      </SettingsSection>

      <Panel className="space-y-4">
        <h3 className="font-serif text-xl font-medium">Give the circle an address of your own</h3>
        <p className="text-sm text-muted-foreground">
          By default the circle lives at an address Railway made up. If you own a domain, you can use a part of it instead, like write.yourdomain.com. Railway allows this on its Hobby plan
          and above, not on Free. It’s optional, and nothing here changes until you do the steps on Railway.
        </p>
        <ol className="m-0 list-none space-y-4 p-0" aria-label="How to add your own domain">
          {[
            {
              title: "Pick the address",
              text: "Use a domain you own. A part of it, like write.yourdomain.com, is easiest to set up.",
            },
            {
              title: "Add it on Railway",
              text: "On Railway, open the ascrivia service, choose Settings, find Networking, and press Custom Domain. Type the address. Railway then lists the records to add where you manage your domain.",
            },
            {
              title: "Add the records, and wait",
              text: "Add those records with whoever looks after your domain (GoDaddy, Namecheap, Cloudflare…). Railway shows a green tick when it works, usually within a few minutes and at most an hour or so.",
            },
            {
              title: "Open the circle there",
              text: "Go to the new address and sign in. That’s all: share it with everyone.",
            },
          ].map((step, index) => (
            <li key={step.title} className="flex gap-3">
              <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-overlay/10 text-sm font-semibold tabular-nums" aria-hidden="true">
                {index + 1}
              </span>
              <div className="min-w-0 space-y-1">
                <p className="text-sm font-semibold">
                  <span className="sr-only">Step {index + 1}: </span>
                  {step.title}
                </p>
                <p className="text-sm text-muted-foreground">{step.text}</p>
              </div>
            </li>
          ))}
        </ol>
        {state && state.platform !== "railway" ? (
          <p className="text-sm text-muted-foreground">
            This circle isn’t running on Railway. Point your domain at wherever it does run (your own computer or server), then open the circle there.
          </p>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="outline" className="min-h-11" asChild>
              <a href={railwayUrl ?? RAILWAY_HOME} target="_blank" rel="noopener noreferrer">
                {railwayUrl ? "Open Networking on Railway" : "Open Railway"}
                <ExternalLink aria-hidden="true" />
              </a>
            </Button>
            {railwayUrl ? null : <p className="text-xs text-muted-foreground">Choose the ascrivia service from your projects, then Settings.</p>}
          </div>
        )}
      </Panel>

      <SettingsSection title="What stays the same">
        <SettingRow label="The old address keeps working" description="Links you’ve already shared, and bookmarks, still open the circle. It works until you remove it on Railway." />
        <SettingRow
          label="Sign-in needs no change"
          description="Ascrivia signs people in at whatever address they open, so there’s nothing to set up. Each person signs in once more on the new address, because browsers remember sign-ins one address at a time."
        />
        <SettingRow
          label="New invite links use the new address"
          description="Invite links are made from the address you’re on when you copy them, so make fresh ones from the new address."
        />
      </SettingsSection>

      <details className="rounded-2xl border border-border/80 bg-card px-5 py-3 text-sm">
        <summary className="min-h-11 cursor-pointer py-2 font-medium">Optional: have emailed reset links show your address too</summary>
        <div className="space-y-2 pb-2 text-muted-foreground">
          <p>
            The reset links the circle emails use the address it was set up with, {configuredHost ?? "Railway’s"}. They work from either address, so most circles never change this.
          </p>
          <p>
            To change it, open the ascrivia service on Railway, choose Variables, set APP_URL to your new address (starting with https://), and let it redeploy.
          </p>
        </div>
      </details>
    </div>
  )
}
