"use client"

import type { ReactNode } from "react"
import { Check } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import type { SetupStatus } from "@/hooks/use-setup-status"
import { codeHelpFor, type CodeHelp } from "./setup-code"

const Code = ({ children }: { children: ReactNode }) => <code className="rounded bg-secondary px-1.5 py-0.5 text-[13px]">{children}</code>

// Where the code is, for wherever this circle runs.
const HELP: Record<CodeHelp, ReactNode> = {
  "railway-variable": (
    <>
      <p>
        In your Railway project, open the <strong>ascrivia</strong> service, then <strong>Variables</strong>. Find <strong>ASCRIVIA_SETUP_CODE</strong>, press the eye to show it, and copy it here.
      </p>
      <p className="mt-1.5">
        It’s also in the service’s Deploy Logs, in the line that starts “This circle has no owner yet”.
      </p>
    </>
  ),
  "railway-derived": (
    <p>
      In your Railway project, open the <strong>ascrivia</strong> service, then <strong>Deployments</strong>, and choose <strong>View logs</strong>. Look for the line that starts “This circle has no owner yet”. The code is
      in that line, after <Code>code=</Code>.
    </p>
  ),
  compose: (
    <p>
      It was printed when you ran <Code>npm run instance</Code>. Run it again to see it.
    </p>
  ),
  other: (
    <p>
      It’s printed in the server’s output when it starts: look for the line that starts “This circle has no owner yet”. The code is in that line, after <Code>code=</Code>.
    </p>
  ),
}

// The circle's setup code: filled in from a setup link (with a way to change it), or a box to type it in
// with help finding it. The reason is one line, because the box is the first thing a new owner is
// asked for and it should not feel like a test.
export function SetupCodeField({
  value,
  onChange,
  linked,
  onEdit,
  status,
}: {
  value: string
  onChange: (value: string) => void
  // The code came from the link they opened and hasn't been touched.
  linked: boolean
  onEdit: () => void
  status: Pick<SetupStatus, "platform" | "codeSource">
}) {
  if (linked && value) {
    return (
      <div className="flex items-center justify-between gap-3 rounded-xl border border-input bg-secondary/50 px-3.5 py-2">
        <p className="flex items-center gap-2 text-sm">
          Setup code: filled in from your link
          <Check className="h-4 w-4 text-primary" aria-hidden="true" />
        </p>
        <Button type="button" variant="ghost" size="sm" aria-label="Change setup code" onClick={onEdit}>
          Change
        </Button>
      </div>
    )
  }
  return (
    <div className="space-y-1.5">
      <Label htmlFor="setup-code">Setup code</Label>
      <Input
        id="setup-code"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder="XXXX-XXXX-XXXX"
        autoComplete="off"
        autoCapitalize="characters"
        autoCorrect="off"
        spellCheck={false}
        maxLength={64}
        className="font-mono uppercase tracking-wider placeholder:normal-case"
        aria-describedby="setup-code-hint"
        required
      />
      <p id="setup-code-hint" className="text-xs text-muted-foreground">
        This makes sure only the person who put the circle online can become its owner.
      </p>
      <details open className="rounded-xl border border-input bg-secondary/40 px-3.5 py-2.5 text-sm">
        <summary className="cursor-pointer select-none font-semibold marker:text-muted-foreground">Where do I find it?</summary>
        <div className="mt-2 leading-relaxed text-muted-foreground">{HELP[codeHelpFor(status)]}</div>
      </details>
    </div>
  )
}
