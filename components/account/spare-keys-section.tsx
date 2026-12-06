"use client"

import { useEffect, useState } from "react"
import { SpareKeysSheet } from "@/components/setup/spare-keys-sheet"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useCircleName } from "@/hooks/use-circle"
import { countSpareKeys, makeSpareKeys } from "@/lib/auth/circle-access"
import { notifyFailure } from "@/lib/notify"

// The owner's spare keys, after the ones from setup: how many are left, and a new set when they're
// running low or lost (the old ones stop working). Asks for the current password first.
export function SpareKeysSection({ email }: { email: string | null }) {
  const circleName = useCircleName()
  const [left, setLeft] = useState<number | null>(null)
  const [password, setPassword] = useState("")
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [keys, setKeys] = useState<string[] | null>(null)

  useEffect(() => {
    let alive = true
    countSpareKeys()
      .then((result) => {
        if (alive) setLeft(result.left)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [keys])

  if (keys) {
    return (
      <div className="space-y-3">
        <p className="text-sm font-semibold">Your new spare keys</p>
        <SpareKeysSheet
          keys={keys}
          circleName={circleName}
          email={email ?? ""}
          doneLabel="I’ve saved them"
          onDone={() => {
            setKeys(null)
            setAsking(false)
            setPassword("")
          }}
        />
      </div>
    )
  }

  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground">
        One-time keys for getting back in if you forget your password and the circle can’t send email.
        {left === null ? "" : left === 0 ? " You have none left." : ` You have ${left} left.`} Making new ones stops the old ones working.
      </p>
      {asking ? (
        <div className="space-y-1.5">
          <Label htmlFor="spare-keys-password">Your password</Label>
          <Input id="spare-keys-password" type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} />
          <Button
            size="sm"
            disabled={busy || !password}
            onClick={() => {
              setBusy(true)
              makeSpareKeys(password)
                .then((made) => setKeys(made.keys))
                .catch((error: unknown) => notifyFailure(error))
                .finally(() => setBusy(false))
            }}
          >
            {busy ? "Making…" : "Make new spare keys"}
          </Button>
        </div>
      ) : (
        <Button size="sm" variant="outline" onClick={() => setAsking(true)}>
          Make new spare keys…
        </Button>
      )}
    </div>
  )
}
