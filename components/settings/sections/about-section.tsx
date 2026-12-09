"use client"

// Settings → About: which version this circle runs, where its writing lives, the apps that are on, the terms and the license
// (the AGPL asks the app to show the license and where its source is), and the ways to report a problem
// or ask for something. The fuller text of each is on /about, which anyone with the circle's address can open.

import { useState, type ReactNode } from "react"
import Link from "next/link"
import { ExternalLink } from "lucide-react"
import { AscriviaWordmark } from "@/components/ascrivia-logo"
import { AppsInUse } from "@/components/settings/apps/in-use"
import { SettingRow, SettingsSection } from "@/components/settings/settings-primitives"
import { WhatsNew } from "@/components/settings/whats-new"
import { FeedbackDialog } from "@/components/support/feedback-dialog"
import { Button } from "@/components/ui/button"
import { useServerVersion } from "@/hooks/use-server-version"
import { FEATURE_REQUEST_URL } from "@/lib/support/feedback"
import { LICENSE_URL, SOURCE_URL, TERMS_VERSION, termsParagraphs } from "@/lib/terms"

function OutLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Button variant="outline" className="min-h-11" asChild>
      <a href={href} target="_blank" rel="noopener noreferrer">
        {children}
        <ExternalLink aria-hidden="true" />
      </a>
    </Button>
  )
}

export default function AboutSection() {
  const version = useServerVersion()
  const [reporting, setReporting] = useState(false)

  return (
    <div className="space-y-8">
      <div className="flex flex-col items-center gap-2 pt-1 text-center">
        <AscriviaWordmark markClassName="h-9 w-9" className="text-2xl" />
        <p className="text-sm text-muted-foreground" aria-live="polite">
          {version ? `This circle runs Ascrivia ${version}.` : "Checking which version this circle runs…"}
        </p>
      </div>

      <WhatsNew />

      <SettingsSection title="Getting started">
        <SettingRow label="The Getting started list" description="The short list on your desk that helps you find your way around. If you hid it, or you’d like another look, bring it back here.">
          <Button variant="outline" className="min-h-11" asChild>
            <Link href="/home?guide=1">Show it on my desk</Link>
          </Button>
        </SettingRow>
      </SettingsSection>

      <SettingsSection title="Where your writing lives">
        <SettingRow
          label="In this circle’s own database"
          description="On the Railway account of whoever set the circle up. Nothing goes to Ascrivia’s maker. No AI writes or changes anyone’s words, and no writing is given to an AI service."
        >
          <Button variant="outline" className="min-h-11" asChild>
            <Link href="/about#where-your-writing-lives">Read more</Link>
          </Button>
        </SettingRow>
      </SettingsSection>

      <SettingsSection title="Apps this circle uses" description="Everything is off until the owner turns it on. These are on now, and what each sends, and where.">
        <div className="space-y-3 px-4 py-3">
          <AppsInUse />
          <Button variant="outline" className="min-h-11" asChild>
            <Link href="/settings?tab=apps">See all apps</Link>
          </Button>
        </div>
      </SettingsSection>

      <SettingsSection title="The Ascrivia Terms" description={`Version ${TERMS_VERSION}. Whoever set up this circle agreed to these: they run it on their own accounts, and they’re responsible for its writing and its members.`}>
        <details className="group px-4 py-3 text-sm">
          <summary className="flex min-h-11 cursor-pointer items-center font-medium">Read the terms</summary>
          <div className="mt-2 space-y-3 text-[13.5px] leading-relaxed text-muted-foreground">
            {termsParagraphs().map((paragraph) => (
              <p key={paragraph}>{paragraph}</p>
            ))}
          </div>
        </details>
      </SettingsSection>

      <SettingsSection title="License" description="Free and open-source software under the GNU Affero General Public License, version 3 (AGPL-3.0).">
        <div className="space-y-3 px-4 py-3 text-sm leading-relaxed">
          <ul className="m-0 list-disc space-y-1.5 pl-5 text-muted-foreground marker:text-muted-foreground">
            <li>You may read, change and share the code. Anyone who runs a changed copy for other people must offer them its source.</li>
            <li>It comes with no warranty, and its makers aren’t responsible for your data or for what’s done with it. That is in the NOTICE file, with the license.</li>
            <li>A changed copy can’t call itself Ascrivia.</li>
          </ul>
          <div className="flex flex-wrap gap-2">
            <OutLink href={SOURCE_URL}>Source code</OutLink>
            <OutLink href={LICENSE_URL}>The license</OutLink>
          </div>
          <p className="text-xs text-muted-foreground">Copyright (C) 2026 Joshua Viars.</p>
        </div>
      </SettingsSection>

      <SettingsSection title="Help">
        <SettingRow label="Report a problem" description="It goes to this circle’s owner and co-owners. Once it’s sent, you can also post it on GitHub, where anyone can read it.">
          <Button variant="outline" className="min-h-11" onClick={() => setReporting(true)}>
            Report a problem…
          </Button>
        </SettingRow>
        <SettingRow label="Ask for a feature" description="This opens Ascrivia’s public page on GitHub, where anyone can read what you write. Leave out anything private.">
          <OutLink href={FEATURE_REQUEST_URL}>Request a feature</OutLink>
        </SettingRow>
      </SettingsSection>
      <FeedbackDialog open={reporting} onOpenChange={setReporting} />
    </div>
  )
}
