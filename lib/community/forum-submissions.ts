// The submission tracker on Ascrivia's server: a writer's own queries and submissions (lib/submissions.ts).
// Nobody else ever sees them. Follow-up reminders come from Lucy, made when the writer looks at their
// notifications (no timer runs on the server).

import { createId } from "../cloud/local-db"
import type { ProjectRecord } from "../cloud/project-storage"
import { addDaysTo, followUpLabel, isDayKey, isSubmissionKind, isSubmissionMaterial, isSubmissionStatus, RESPONDED, WAITING } from "../submissions"
import type { CommunityApi, SubmissionInput } from "./api"
import { HOUR, isString, now, type ForumKernel } from "./forum-kernel"
import { HOUSE_USER_ID } from "./groups"
import { cleanUserText } from "./text"
import type { Notification, Submission } from "./types"

export type SubmissionApi = Pick<CommunityApi, "listSubmissions" | "saveSubmission" | "deleteSubmission">

// Generous for a writer, small for a script.
const NEW_PER_HOUR = 60
const MAX_SUBMISSIONS = 3000
const HISTORY_KEPT = 30
// Reminders brought at once, oldest first, so a long-quiet tracker doesn't bury the bell.
const NUDGES_AT_ONCE = 3

const today = () => now().slice(0, 10)

const text = (value: unknown, max: number) => cleanUserText(value, max).replace(/\s+/g, " ").trim()

const httpsLink = (value: unknown): string | null => {
  if (typeof value !== "string" || !value.trim()) return null
  try {
    const url = new URL(value.trim())
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString().slice(0, 500) : null
  } catch {
    return null
  }
}

export function createSubmissionService(kernel: ForumKernel): { api: SubmissionApi; remindSubmissions: (userId: string) => Promise<void> } {
  const { db, invalid, notFound, requireSignedIn, assertPace } = kernel

  const ownSubmission = async (userId: string, id: unknown): Promise<Submission> => {
    const submission = isString(id) ? await db.get<Submission>("submissions", id) : null
    if (!submission || submission.userId !== userId) throw notFound("That submission could not be found.")
    return submission
  }

  // Sends the follow-up reminders that are due.
  const remindSubmissions = async (userId: string) => {
    const day = today()
    const due = await db.query<Submission>("submissions", { where: { userId, nudgeOn: { lte: day } }, orderBy: { field: "nudgeOn" }, limit: NUDGES_AT_ONCE })
    for (const submission of due) {
      await db.put("submissions", { ...submission, nudgeOn: null, nudgedFor: submission.followUpOn } satisfies Submission)
      if (!WAITING.has(submission.status)) continue
      // One id per submission and follow-up day, so two looks at once (the bell is on more than one
      // screen) bring one reminder, not two.
      const id = `ntf_follow-up_${submission.id}_${submission.followUpOn}`
      if (await db.get<Notification>("notifications", id)) continue
      await db.put("notifications", {
        id,
        userId,
        kind: "submission-follow-up",
        actorId: HOUSE_USER_ID,
        targetId: submission.id,
        label: followUpLabel(submission, day),
        link: `/submissions#${submission.id}`,
        read: false,
        createdAt: now(),
      } satisfies Notification)
    }
  }

  const api: SubmissionApi = {
    async listSubmissions() {
      const viewer = await requireSignedIn()
      const mine = await db.find<Submission>("submissions", { userId: viewer.id })
      return mine.sort((left, right) => right.sentOn.localeCompare(left.sentOn) || right.createdAt.localeCompare(left.createdAt))
    },

    async saveSubmission(input: SubmissionInput) {
      const viewer = await requireSignedIn()
      const existing = input?.id ? await ownSubmission(viewer.id, input.id) : null
      if (!existing) {
        await assertPace("submissions", "userId", viewer.id, HOUR, NEW_PER_HOUR, "That's a lot of submissions in an hour. Try again in a little while.")
        if ((await db.count("submissions", { userId: viewer.id })) >= MAX_SUBMISSIONS) throw invalid(`The tracker holds ${MAX_SUBMISSIONS} submissions. Delete some old ones first.`)
      }

      const kind = isSubmissionKind(input?.kind) ? input.kind : null
      if (!kind) throw invalid("Choose where it went: an agent, a magazine, a contest, a press or somewhere else.")
      const recipient = text(input.recipient, 120)
      const outlet = text(input.outlet, 120)
      if (!recipient && !outlet) throw invalid("Say who it went to, or where.")
      const day = today()
      const sentOn = isDayKey(input.sentOn) ? input.sentOn : null
      // Writers' own days run up to a day ahead of the server's.
      if (!sentOn || sentOn > addDaysTo(day, 1)) throw invalid("Choose the day you sent it.")
      const followUpOn = input.followUpOn == null || input.followUpOn === "" ? null : isDayKey(input.followUpOn) ? input.followUpOn : undefined
      if (followUpOn === undefined || (followUpOn && followUpOn < sentOn)) throw invalid("Choose a follow-up day after the day you sent it, or none.")
      const status = input.status === undefined ? (existing?.status ?? "sent") : isSubmissionStatus(input.status) ? input.status : null
      if (!status) throw invalid("Choose what's happened with it.")

      // The manuscript it's for, if it's one of the writer's own.
      let projectId: string | null = null
      let projectName = ""
      if (isString(input.projectId)) {
        const project = (await db.query<ProjectRecord>("projects", { where: { id: input.projectId }, limit: 1, listing: true }))[0] ?? null
        if (project && project.ownerId === viewer.id) {
          projectId = project.id
          projectName = project.project.metadata.name
        }
      }
      const title = text(input.title, 200) || projectName
      if (!title) throw invalid("Name what you sent: the book or the story.")

      const changed = !existing || existing.status !== status
      const history = existing ? [...existing.history] : [{ status: "sent" as const, on: sentOn }]
      if (changed && status !== "sent") history.push({ status, on: day })
      const answeredOn = isDayKey(input.respondedOn) && input.respondedOn >= sentOn && input.respondedOn <= addDaysTo(day, 1) ? input.respondedOn : null
      const respondedOn = RESPONDED.has(status) ? (answeredOn ?? existing?.respondedOn ?? day) : status === "no-response" || status === "sent" ? null : (existing?.respondedOn ?? null)
      const nudgedFor = existing?.nudgedFor ?? null
      const at = now()
      const submission: Submission = {
        id: existing?.id ?? createId("sub"),
        userId: viewer.id,
        projectId,
        title,
        kind,
        recipient,
        outlet,
        link: httpsLink(input.link),
        materials: Array.from(new Set((Array.isArray(input.materials) ? input.materials : []).filter(isSubmissionMaterial))),
        sentOn,
        followUpOn,
        status,
        statusOn: changed ? day : (existing?.statusOn ?? day),
        respondedOn,
        notes: cleanUserText(input.notes, 4000).trim(),
        history: history.slice(-HISTORY_KEPT),
        // A reminder waits for the follow-up day while it's still out there, once for each day chosen.
        nudgeOn: WAITING.has(status) && followUpOn && followUpOn !== nudgedFor ? followUpOn : null,
        nudgedFor,
        createdAt: existing?.createdAt ?? at,
        updatedAt: at,
      }
      await db.put("submissions", submission)
      return submission
    },

    async deleteSubmission(id) {
      const viewer = await requireSignedIn()
      const submission = await ownSubmission(viewer.id, id)
      await db.delete("submissions", submission.id)
    },
  }

  return { api, remindSubmissions }
}
