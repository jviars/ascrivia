"use client"

import { AscriviaLogo } from "@/components/ascrivia-logo"
import { getAuth } from "@/lib/cloud/client"

// What shows while Ascrivia works out where someone belongs: the logo and a calm line, or, when the
// circle's server can't be reached, or this sign-in isn't part of the circle, what went wrong, a way to
// try again and a way to sign out.
export function OpeningScreen({ message = "Opening Ascrivia…", error = null }: { message?: string; error?: string | null }) {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-3 bg-background p-6 text-center">
      <AscriviaLogo className="h-10 w-10 animate-pulse opacity-60" />
      {error ? (
        <>
          <p className="max-w-sm text-sm text-muted-foreground">{error}</p>
          <div className="flex flex-wrap justify-center gap-1">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="min-h-11 rounded-full px-4 text-sm font-semibold underline-offset-2 hover:underline"
            >
              Try again
            </button>
            {getAuth().getSession() ? (
              <button
                type="button"
                onClick={() => void getAuth().signOut().finally(() => window.location.reload())}
                className="min-h-11 rounded-full px-4 text-sm font-semibold underline-offset-2 hover:underline"
              >
                Sign out
              </button>
            ) : null}
          </div>
        </>
      ) : (
        <p className="text-sm text-muted-foreground">{message}</p>
      )}
    </div>
  )
}
