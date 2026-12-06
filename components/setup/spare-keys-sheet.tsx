"use client"

import { useState } from "react"
import { Download, Printer } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Label } from "@/components/ui/label"
import { KEY_FILE_NAME, keyFileText } from "@/lib/spare-key-file"

const escapeHtml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")

// Prints just the keys, from a hidden frame, so the rest of the page stays out of it.
function printKeys(keys: string[], circleName: string, email: string) {
  const frame = document.createElement("iframe")
  Object.assign(frame.style, { position: "fixed", width: "0", height: "0", border: "0" })
  document.body.appendChild(frame)
  const doc = frame.contentDocument
  const view = frame.contentWindow
  if (!doc || !view) {
    frame.remove()
    return
  }
  doc.open()
  doc.write(`<!doctype html><html><head><meta charset="utf-8"><title>Ascrivia spare keys</title>
<style>body{font-family:Georgia,"Times New Roman",serif;color:#111;padding:40px;max-width:560px}
h1{font-size:24px;margin:0 0 4px}p{line-height:1.5}ol{columns:2;font:600 20px/2.1 ui-monospace,Menlo,Consolas,monospace;padding-left:28px}.muted{color:#555;font-size:13px}</style></head>
<body><h1>Ascrivia spare keys</h1><div class="muted">${escapeHtml(circleName)} · ${escapeHtml(email)} · ${escapeHtml(window.location.origin)} · made ${escapeHtml(new Date().toLocaleDateString())}</div>
<ol>${keys.map((key) => `<li>${escapeHtml(key)}</li>`).join("")}</ol>
<p>Forgot your password? On the sign-in page, choose <b>Forgot your password?</b>, then <b>Use a spare key</b>, and type your email and one of these keys. Each key works once.</p>
<p class="muted">Keep this somewhere safe. Anyone who has a key and knows your email can get into your account.</p></body></html>`)
  doc.close()
  view.focus()
  view.print()
  window.setTimeout(() => frame.remove(), 60_000)
}

function downloadKeys(keys: string[], circleName: string, email: string) {
  const text = keyFileText({ circleName, email, address: window.location.origin, made: new Date(), keys })
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }))
  const link = Object.assign(document.createElement("a"), { href: url, download: KEY_FILE_NAME })
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/**
 * The owner's spare keys, shown once: when they set the circle up, and when they make a new set. The
 * way to keep them is the file (or paper). Continuing waits until they have downloaded or printed the
 * keys, or said they saved them another way.
 */
export function SpareKeysSheet({
  keys,
  circleName,
  email,
  doneLabel,
  busy = false,
  onDone,
}: {
  keys: string[]
  circleName: string
  email: string
  doneLabel: string
  busy?: boolean
  onDone: () => void
}) {
  const [kept, setKept] = useState(false)
  const [saved, setSaved] = useState(false)
  const ready = kept || saved
  return (
    <div className="space-y-5">
      <p className="leading-relaxed text-muted-foreground">
        If you forget your password and your circle can’t send email, a spare key is the only way back in. Each key works once, and this is the only time you’ll see them.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          className="min-h-11"
          onClick={() => {
            downloadKeys(keys, circleName, email)
            setKept(true)
          }}
        >
          <Download />
          Download the keys
        </Button>
        <Button
          variant="outline"
          className="min-h-11"
          onClick={() => {
            printKeys(keys, circleName, email)
            setKept(true)
          }}
        >
          <Printer />
          Print the keys
        </Button>
      </div>
      <details className="text-sm">
        <summary className="min-h-11 cursor-pointer py-2 text-muted-foreground">Rather copy them by hand? Show the keys</summary>
        <ol aria-label="Spare keys" className="m-0 grid list-inside list-decimal gap-x-4 whitespace-nowrap rounded-xl bg-secondary px-4 py-3 font-mono text-[15px] font-semibold leading-8 sm:grid-cols-2">
          {keys.map((key) => (
            <li key={key}>{key}</li>
          ))}
        </ol>
      </details>
      <p className="text-xs leading-relaxed text-muted-foreground">
        Keep the file somewhere you won’t lose it, like your phone’s Files app or a drive you use. Anyone who has a key and knows your email can get into your account, so don’t share them.
      </p>
      <div className="flex items-start gap-2.5">
        <Checkbox id="spare-keys-saved" checked={saved} onCheckedChange={(checked) => setSaved(checked === true)} className="mt-0.5" />
        <Label htmlFor="spare-keys-saved" className="text-sm font-normal leading-snug">
          I’ve saved them somewhere safe
        </Label>
      </div>
      <Button size="lg" className="w-full" disabled={!ready || busy} onClick={onDone}>
        {busy ? "Signing you in…" : doneLabel}
      </Button>
    </div>
  )
}
