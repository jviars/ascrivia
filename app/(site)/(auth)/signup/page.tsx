"use client"

import Link from "next/link"
import { Lock } from "lucide-react"
import { FirstRunGate } from "@/components/setup/first-run-gate"

// There is no sign-up here: people come into a circle through an invite link (/join/<code>). Anyone
// who lands on the old address is told how.
export default function SignUpPage() {
  return (
    <FirstRunGate fallback={null}>
      <div>
        <Lock className="h-9 w-9 text-primary" aria-hidden="true" />
        <h1 className="mt-4 font-serif text-[2.1rem] font-medium leading-tight">This is a private writing circle.</h1>
        <p className="mt-2 text-muted-foreground">Ask someone in it for an invite link.</p>
        <div className="mt-6 border-t border-border pt-5 text-center text-sm">
          Already have an account?{" "}
          <Link href="/login" className="font-semibold underline-offset-2 hover:underline">
            Sign in
          </Link>
        </div>
      </div>
    </FirstRunGate>
  )
}
