"use client"

// What Ascrivia is, where a circle's writing lives, the apps it uses, the terms whoever set up the circle agreed to, and
// the license, open to anyone with the circle's address, signed in or not. The AGPL asks the app to show
// its license and where its source is; the version is the one this circle's server is running.

import type { ReactNode } from "react"
import Link from "next/link"
import { ExternalLink } from "lucide-react"
import { useSession } from "@/components/account/session-provider"
import { AppsInUse } from "@/components/settings/apps/in-use"
import { useServerVersion } from "@/hooks/use-server-version"
import { LICENSE_URL, SOURCE_URL, TERMS_VERSION, termsParagraphs } from "@/lib/terms"

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="scroll-mt-8 space-y-3">
      <h2 id={`${id}-title`} className="font-serif text-[1.6rem] font-medium leading-tight">
        {title}
      </h2>
      {children}
    </section>
  )
}

function OutLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-semibold underline underline-offset-2">
      {children}
      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
    </a>
  )
}

export default function AboutPage() {
  const { status } = useSession()
  const version = useServerVersion()
  const signedIn = status === "signed-in"

  return (
    <div className="space-y-10 pb-6">
      <header>
        <h1 className="font-serif text-[2.1rem] font-medium leading-tight">About Ascrivia</h1>
        <p className="mt-1 text-muted-foreground">A writing and reading app that a circle of friends runs for themselves.</p>
      </header>

      <Section id="what-it-is" title="What it is">
        <p className="text-[15px] leading-relaxed">
          Ascrivia is a place to write books and share them with the people you write with: a binder for your manuscript, goals and sprints,
          friends reading along, and a shelf for what you finish.
        </p>
        <p className="text-[15px] leading-relaxed">
          This circle is its own copy of Ascrivia. Someone in it set it up on their own accounts and invited everyone else. It belongs to them
          and the people in it, not to Ascrivia’s maker.
        </p>
      </Section>

      <Section id="where-your-writing-lives" title="Where your writing lives">
        <ul className="m-0 list-disc space-y-2 pl-5 text-[15px] leading-relaxed marker:text-muted-foreground">
          <li>Everything written here, with its notes, images and messages, is kept in this circle’s own database, on the Railway account of whoever set it up. They look after it, including its backups.</li>
          <li>Nothing goes to Ascrivia’s maker. Joshua Viars never hosts, sees or backs up anything in this circle.</li>
          <li>There are no analytics and no ads.</li>
          <li>No AI writes or changes anyone’s words, and no writing is given to an AI service.</li>
          <li>Your writing stays yours. Download a backup of any project from Your Projects whenever you like.</li>
        </ul>
      </Section>

      <Section id="apps" title="Apps this circle uses">
        <p className="text-sm text-muted-foreground">
          Everything is off until the circle’s owner turns it on. These are the apps that are on now, and what each one sends, and where.
        </p>
        <AppsInUse />
      </Section>

      <Section id="terms" title="The Ascrivia Terms">
        <p className="text-sm text-muted-foreground">
          Version {TERMS_VERSION}. Whoever set up this circle agreed to these when they did: they run it on their own accounts, and they’re
          responsible for its writing and its members.
        </p>
        <div className="space-y-3 rounded-2xl bg-card p-4 text-[13.5px] leading-relaxed shadow-[0_0_0_1px_hsl(var(--border))]">
          {termsParagraphs().map((paragraph) => (
            <p key={paragraph}>{paragraph}</p>
          ))}
        </div>
      </Section>

      <Section id="license" title="License">
        <p className="text-[15px] leading-relaxed">
          Ascrivia is free and open-source software under the GNU Affero General Public License, version 3, with a few additional terms in its
          notice: it comes with no warranty, its makers aren’t responsible for your data or for what’s done with it, and a changed copy can’t
          call itself Ascrivia.
        </p>
        <p className="text-[15px] leading-relaxed">
          You may read, change and share its code. Anyone who runs a changed copy for other people must offer them its source code.
        </p>
        <p className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
          <OutLink href={SOURCE_URL}>Source code</OutLink>
          <OutLink href={LICENSE_URL}>The license (AGPL-3.0)</OutLink>
        </p>
        <p className="text-sm text-muted-foreground">Copyright (C) 2026 Joshua Viars.</p>
      </Section>

      <div className="space-y-3 border-t border-border pt-5 text-sm">
        <p className="text-muted-foreground" aria-live="polite">
          {version ? <>This circle runs Ascrivia {version}.</> : "Checking which version this circle runs…"}
        </p>
        <Link href={signedIn ? "/home" : "/login"} className="font-semibold underline-offset-2 hover:underline">
          {signedIn ? "Back to your desk" : "Back to sign in"}
        </Link>
      </div>
    </div>
  )
}
