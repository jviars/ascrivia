// The Email app's page (Settings → Apps), for the circle's owner and co-owners: GET /api/email says whether the circle can
// send email and as whom (the key's last four characters, never the key), PUT saves a Resend API key
// and from address (encrypted, lib/server/email-settings.ts), and DELETE disconnects. The browser is
// only ever told what to show; the key never travels back. This is the Email app's own form
// (components/settings/apps/email-panel.tsx); the same settings are also reachable as the app at
// /api/apps/email (lib/server/apps-service.ts).

import { requireCapability, notReady, readBody, refuse, reply, BAD_REQUEST, STARTING, TOO_MANY } from "@/lib/server/access-routes"
import { markApp } from "@/lib/server/apps"
import { getServerDb } from "@/lib/server/db"
import { checkEmailInput, clearEmailConfig, emailStatus, saveEmailConfig } from "@/lib/server/email-settings"
import { slidingWindow } from "@/lib/server/rate-limit"
import { deriveSecret } from "@/lib/server/stack"

export const dynamic = "force-dynamic"

const perAccount = slidingWindow(20, 60 * 60 * 1000)

const deps = () => ({ db: getServerDb(), keyHex: deriveSecret("email-config"), env: process.env })

export async function GET(request: Request) {
  const waiting = notReady()
  if (waiting) return waiting
  try {
    const who = await requireCapability(request, "manage")
    if (who instanceof Response) return who
    return reply({ ...(await emailStatus(deps())) })
  } catch (error) {
    console.error("Reading the email settings failed:", error)
    return refuse(503, STARTING)
  }
}

export async function PUT(request: Request) {
  const waiting = notReady()
  if (waiting) return waiting
  try {
    const who = await requireCapability(request, "owners")
    if (who instanceof Response) return who
    const body = await readBody(request)
    if (!body) return refuse(400, BAD_REQUEST)
    if (perAccount(`email-settings:${who.userId}`)) return refuse(429, TOO_MANY)
    const checked = checkEmailInput(body)
    if (!checked.ok) return refuse(400, checked.message)
    const { db, keyHex } = deps()
    if (!keyHex) return refuse(503, "The circle's secret (JWT_SECRET) is missing, so the key can't be kept safely.")
    await saveEmailConfig(db, keyHex, checked.config, who.userId)
    // A new key starts clean: whatever its page said was wrong was about the old one.
    await markApp(db, "email", "ok", null)
    return reply({ ...(await emailStatus(deps())) })
  } catch (error) {
    console.error("Saving the email settings failed:", error)
    return refuse(503, STARTING)
  }
}

export async function DELETE(request: Request) {
  const waiting = notReady()
  if (waiting) return waiting
  try {
    const who = await requireCapability(request, "owners")
    if (who instanceof Response) return who
    await clearEmailConfig(getServerDb())
    return reply({ ...(await emailStatus(deps())) })
  } catch (error) {
    console.error("Disconnecting email failed:", error)
    return refuse(503, STARTING)
  }
}
