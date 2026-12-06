"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { AscriviaWordmark } from "@/components/ascrivia-logo"

interface AsideCopy {
  title: string
  body: string
}

const SIGN_IN: AsideCopy = {
  title: "Pull up a chair.",
  body: "Your desk is just as you left it: the page, your notes, and the friends reading along.",
}

// What the bookcloth panel beside the form says on the pages that have something of their own to say.
const OWN_COPY: { pattern: RegExp; copy: AsideCopy }[] = [
  { pattern: /^\/setup(?:\/|$)/, copy: { title: "Your circle’s desk is almost ready.", body: "Name it, add yourself, and then invite the friends you write with. It takes about a minute." } },
  { pattern: /^\/join(?:\/|$)/, copy: { title: "A seat is saved for you.", body: "Make your account and you’ll land on your desk, with the circle one click away." } },
]

// The panel beside the form on sign-in and the pages around it: the desk is waiting on the other
// side. Give `title` and `body` to say something else; without them it says what its page needs
// (setup, joining) or the usual welcome back.
export function AuthAside({ title, body }: Partial<AsideCopy>) {
  const pathname = usePathname() ?? ""
  const own = OWN_COPY.find((entry) => entry.pattern.test(pathname))?.copy ?? SIGN_IN
  return (
    <aside className="flex flex-[1_1_480px] flex-col justify-between gap-8 bg-spine px-7 py-9 text-spine-foreground sm:px-14 lg:min-h-dvh lg:py-11">
      <Link href="/" aria-label="Ascrivia home" className="self-start text-2xl [&_.brand-lockup]:text-spine-foreground">
        <AscriviaWordmark markClassName="h-8 w-8" />
      </Link>
      <div>
        <p className="font-serif text-[2.6rem] font-medium leading-[1.02] tracking-[-0.02em] lg:text-[3.75rem]">{title ?? own.title}</p>
        <p className="mt-4 max-w-[440px] text-lg text-spine-muted">{body ?? own.body}</p>
      </div>
      <div aria-hidden="true" className="relative hidden h-[300px] lg:block">
        <div className="absolute bottom-0 left-0 h-[280px] w-[300px] -rotate-3 bg-paper px-8 py-7 font-serif text-[15px] leading-[1.75] text-paper-foreground shadow-[0_30px_50px_-24px_rgb(0_0_0/0.6)]">
          <div className="mb-2.5 text-[22px]">Chapter One</div>
          It was the kind of evening that asked for a first sentence, so she gave it one, and then another
          <span className="ml-0.5 inline-block h-[1em] w-[1.5px] translate-y-[0.15em] bg-primary" />
        </div>
        <div className="absolute bottom-[150px] left-[250px] rounded-[14px] bg-spine-active px-4 py-3 text-[13.5px] shadow-[0_20px_30px_-20px_rgb(0_0_0/0.6)]">
          Saved just now · private to you
        </div>
      </div>
    </aside>
  )
}
