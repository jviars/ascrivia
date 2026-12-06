// Send to Kindle: emailing a book to the Kindle address a writer saved, as an EPUB attachment, through the
// circle's email (Resend). Amazon only takes documents from addresses on the Kindle owner's Approved Personal
// Document E-mail List, so the page that offers this shows the circle's from address and says to add it
// (the registry has the steps).
//
// The book is the EPUB the phone app and the export menu make (lib/server/book-export.ts), typeset from the
// book as last saved, so the page saves before it asks. Only the writer's own books, or ones they can open,
// can be sent: the export checks that, the same as for a download. The Kindle address is the writer's alone
// and stays sealed in the database (lib/server/apps.ts); it is shown back only to them, in part.
//
// No "server-only" here, so the tests can reach it.

import type { CloudDb } from "../cloud/local-db"
import { AppProblem, isAppOn, personalPrefs, type AppsDeps } from "./apps"
import { parseFromAddress, resolveMailer } from "./email-settings"
import { MAX_ATTACHMENT_BYTES, sendMail, type MailMessage, type MailerConfig, type SendResult } from "./mailer"

export interface BookFile {
  bytes: Uint8Array
  fileName: string
  contentType: string
}

export interface KindleDeps extends AppsDeps {
  // Makes the EPUB of a book as it was last saved. Tests give it their own.
  exportEpub?: (db: CloudDb, userId: string, projectId: string) => Promise<BookFile>
  // Sends the email. Tests give it their own.
  send?: (message: MailMessage, config: MailerConfig) => Promise<SendResult>
}

const defaultExport: NonNullable<KindleDeps["exportEpub"]> = async (db, userId, projectId) => {
  // Loaded when a book is sent, not when the server starts: the typesetting code is large.
  const { BookExportError, exportBook } = await import("./book-export")
  try {
    return await exportBook(db, userId, { projectId, format: "epub" })
  } catch (error) {
    if (error instanceof BookExportError) throw new AppProblem(error.message, error.status)
    throw error
  }
}

/** A Kindle address with most of it hidden: "b••••••@kindle.com". It's the writer's own, shown back only to them. */
export function maskKindleAddress(address: string): string {
  const at = address.lastIndexOf("@")
  if (at < 1) return "your Kindle"
  return `${address[0]}${"•".repeat(Math.min(6, Math.max(1, at - 1)))}${address.slice(at)}`
}

/** The book's file name as the email carries it: no path, nothing a file system or mail program dislikes, and ending in .epub. */
export function kindleFileName(fileName: string): string {
  const base = fileName.split(/[\\/]/).pop() ?? ""
  const stem = base
    .replace(/\.epub$/i, "")
    .replace(/[\u0000-\u001f\u007f"*:<>?|]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 100)
    .trim()
  return `${stem || "Book"}.epub`
}

/** The address the circle's email comes from, without a name: the one to put on Amazon's list. */
export const fromAddressOf = (from: string): string => parseFromAddress(from)?.address ?? from.trim()

/** The email that carries a book to a Kindle. */
export function kindleMessage(input: { to: string; title: string; circle: string; from: string; file: BookFile }): MailMessage {
  const name = kindleFileName(input.file.fileName)
  return {
    to: input.to,
    subject: input.title,
    text: [
      `Here is ${input.title}, sent from ${input.circle}.`,
      "",
      "It should appear in your Kindle library in a few minutes, as long as your Kindle is online.",
      `If it doesn’t, check that ${fromAddressOf(input.from)} is on your Approved Personal Document E-mail List in your Amazon account. Amazon drops documents from any other address without saying so.`,
    ].join("\n"),
    fromName: input.circle,
    attachments: [{ filename: name, content: input.file.bytes, contentType: input.file.contentType }],
  }
}

export interface Sent {
  title: string
  // The Kindle address with most of it hidden.
  sentTo: string
}

/** Emails a writer's book to their own Kindle. Throws an AppProblem, with words for the writer, when it can't. */
export async function sendToKindle(deps: KindleDeps, userId: string, projectId: unknown): Promise<Sent> {
  if (typeof projectId !== "string" || !projectId || projectId.length > 200) throw new AppProblem("Ascrivia’s server didn’t understand that request.", 400)
  if (!(await isAppOn(deps, "kindle"))) throw new AppProblem("The circle’s owner hasn’t turned on Send to Kindle.", 409)
  const prefs = await personalPrefs(deps, "kindle", userId)
  if (!prefs?.enabled) throw new AppProblem("Turn on Send to Kindle for yourself first. It’s in Settings, under Apps.", 409)
  const address = prefs.values.address
  if (typeof address !== "string" || !address) throw new AppProblem("Save your Kindle email address first. It’s in Settings, under Apps, Send to Kindle.", 409)
  const mailer = await resolveMailer({ db: deps.db, keyHex: deps.emailKeyHex, env: deps.env })
  if (!mailer) throw new AppProblem("The circle’s email isn’t connected, so a book can’t be sent. Ask the circle’s owner.", 409)

  const file = await (deps.exportEpub ?? defaultExport)(deps.db, userId, projectId)
  if (file.bytes.length > MAX_ATTACHMENT_BYTES) {
    const megabytes = (file.bytes.length / (1024 * 1024)).toFixed(1)
    throw new AppProblem(`This book’s file is ${megabytes} MB, which is more than email can carry. Download the EPUB and send it to your Kindle with Amazon’s own app instead.`, 413)
  }
  const title = kindleFileName(file.fileName).replace(/\.epub$/, "")
  const circle = (await deps.circleName?.()) ?? "Our circle"
  const sent = await (deps.send ?? ((message, config) => sendMail(message, config)))(kindleMessage({ to: address, title, circle, from: mailer.config.from, file }), mailer.config)
  if (!sent.sent) throw new AppProblem(sent.reason ?? "The book wasn’t sent.", 502)
  return { title, sentTo: maskKindleAddress(address) }
}

/** What a writer's page and the Publish page show about Send to Kindle: where it goes and the address to approve at Amazon. */
export async function kindleSetup(deps: AppsDeps, userId: string): Promise<{ state: "ready" | "needs-setup"; sentTo: string | null; from: string | null }> {
  const mailer = await resolveMailer({ db: deps.db, keyHex: deps.emailKeyHex, env: deps.env })
  const prefs = await personalPrefs(deps, "kindle", userId)
  const address = typeof prefs?.values.address === "string" && prefs.values.address ? prefs.values.address : null
  return {
    state: prefs?.enabled && address ? "ready" : "needs-setup",
    sentTo: address ? maskKindleAddress(address) : null,
    from: mailer ? fromAddressOf(mailer.config.from) : null,
  }
}
