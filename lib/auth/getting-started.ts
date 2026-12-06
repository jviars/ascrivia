// The browser's side of the first-run guide on the desk (app/api/guide). Errors come back as AuthError with
// the server's words.

import type { GuideMark, GuideReply } from "../getting-started"
import { send } from "./circle-access"

/** What the guide shows this writer. */
export const getGuide = () => send<{ guide: GuideReply }>("/api/guide", { method: "GET", signedIn: true })

/** Hides the guide, or brings it back, for this writer on every device. */
export const setGuideHidden = (hidden: boolean) => send<{ hidden: boolean; marks: GuideMark[] }>("/api/guide", { method: "PUT", body: { hidden }, signedIn: true })

/** Records steps this writer did that the circle can't see for itself. */
export const markGuide = (marks: GuideMark[]) => send<{ hidden: boolean; marks: GuideMark[] }>("/api/guide", { method: "PUT", body: { mark: marks }, signedIn: true })

// Marks already sent from this page, so opening the same Settings section again doesn't ask again.
const sent = new Set<string>()

/** Marks steps done without waiting or complaining: a guide that can't be told something just shows it as it was. */
export function markGuideQuietly(marks: GuideMark[]): void {
  const fresh = marks.filter((mark) => !sent.has(mark))
  if (fresh.length === 0) return
  for (const mark of fresh) sent.add(mark)
  markGuide(fresh).catch(() => {
    for (const mark of fresh) sent.delete(mark)
  })
}
