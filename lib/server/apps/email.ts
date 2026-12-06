// Email (Resend), on the server. Its settings are the circle's email settings (lib/server/email-settings.ts,
// saved from the app's page through app/api/email, or set on the server with RESEND_API_KEY and EMAIL_FROM),
// so the framework reads and writes them there and this only adds what's its own: the Test button.

import { AppProblem } from "../apps"
import { testMessage } from "../email-settings"
import { sendMail } from "../mailer"
import type { ServerApp } from "./types"

const app: ServerApp = {
  ready: true,
  async test(context) {
    const apiKey = context.config.apiKey
    const from = context.config.from
    if (typeof apiKey !== "string" || typeof from !== "string") throw new AppProblem("Email isn’t connected yet. Paste your Resend API key and address first.", 409)
    const to = await context.emailOf?.(context.userId)
    if (!to) throw new AppProblem("Your account has no email address to send the test to.", 409)
    const sent = await sendMail(testMessage((await context.circleName?.()) ?? "Our circle", to), { apiKey, from })
    if (!sent.sent) throw new AppProblem(sent.reason ?? "The test email wasn’t sent.")
    return `Test sent to ${to}. Check your inbox (and spam) for it.`
  },
}

export default app
