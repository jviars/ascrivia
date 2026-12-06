// Problems writers report from the account menu, and errors the app ran into in their browsers, read
// by the circle's owner and co-owners under Settings → Inbox. Writers never call these: app/api/feedback
// and app/api/problems write the records.

import type { CloudWhere } from "../cloud/local-db"
import type { CommunityApi, FeedbackView, Page } from "./api"
import { isString, now, type ForumKernel } from "./forum-kernel"
import type { Feedback, FeedbackInboxKind } from "./types"

export type FeedbackApi = Pick<CommunityApi, "listFeedback" | "setFeedbackStatus">

const PAGE_SIZE = 25
const KINDS = new Set<FeedbackInboxKind>(["problem", "error"])

export function createFeedbackService(kernel: ForumKernel): FeedbackApi {
  const { db, invalid, requireSite, patch, cardsFor } = kernel
  const requireTeam = () => requireSite("manage", "Only the circle's owner and co-owners read problem reports.")

  return {
    async listFeedback(options) {
      await requireTeam()
      if (!KINDS.has(options?.kind)) throw invalid("Choose problems or errors.")
      const where: CloudWhere = { kind: options.kind, status: options.status === "done" ? "done" : "open" }
      if (isString(options.cursor)) where.sortKey = { lt: options.cursor }
      const rows = await db.query<Feedback>("feedback", { where, orderBy: { field: "sortKey", direction: "desc" }, limit: PAGE_SIZE + 1 })
      const page = rows.slice(0, PAGE_SIZE)
      const cards = await cardsFor(page.map((feedback) => feedback.userId).filter((id): id is string => Boolean(id)))
      const last = page[page.length - 1]
      return {
        items: page.map((feedback) => ({ feedback, writer: feedback.userId ? (cards.get(feedback.userId) ?? null) : null })),
        next: rows.length > PAGE_SIZE && last ? last.sortKey : null,
      } satisfies Page<FeedbackView>
    },

    async setFeedbackStatus(feedbackId, status) {
      const viewer = await requireTeam()
      if (status !== "open" && status !== "done") throw invalid("Mark it done or open.")
      if (!isString(feedbackId)) throw invalid("That couldn't be found.")
      await patch<Feedback>("feedback", feedbackId, (current) =>
        status === "done" ? { ...current, status, doneBy: viewer.id, doneAt: now() } : { ...current, status, doneBy: null, doneAt: null },
      )
    },
  }
}
