// The circle's sprints and its own pages.
//
// Sprints: anyone in the circle plans a sprint at a time; members say they're going, and hear when it's
// about to start (checked whenever they look at their notifications, so it needs no timer running on
// the server). Writers sprint from the editor, and the words they type count toward the sprint's board.
//
// Pages: a welcome, how the circle gives notes, a list of resources. Anyone in the circle can write and
// edit them, and each keeps its last few dozen versions. The owner and co-owners delete them.

import { createId } from "../cloud/local-db"
import type { CommunityApi, GroupEventDetail, GroupEventStatus, GroupEventView, GroupPageSummary, GroupPageView } from "./api"
import { DAY, isString, MINUTE, now, type ForumKernel, type Viewer } from "./forum-kernel"
import {
  EVENT_DESCRIPTION_MAX,
  EVENT_MAX_DAYS_AHEAD,
  EVENT_MINUTES,
  EVENT_REMIND_BEFORE_MINUTES,
  EVENT_TITLE_MAX,
  eventHref,
  GROUP_PAGE_BODY_MAX,
  GROUP_PAGE_HISTORY,
  GROUP_PAGE_TITLE_MAX,
  HOUSE_USER_ID,
  MAX_GROUP_PAGES,
  pageSlugOf,
} from "./groups"
import { cleanUserText } from "./text"
import type { EventRsvp, GroupEvent, GroupPage } from "./types"

export type EventsApi = Pick<
  CommunityApi,
  | "listGroupEvents"
  | "getGroupEvent"
  | "createGroupEvent"
  | "cancelGroupEvent"
  | "rsvpGroupEvent"
  | "listMyEvents"
  | "listGroupPages"
  | "getGroupPage"
  | "saveGroupPage"
  | "deleteGroupPage"
>

const LONGEST_EVENT_MS = Math.max(...EVENT_MINUTES) * MINUTE
// Sprint results still count if they arrive a little after the sprint ends.
const RESULT_GRACE_MS = 20 * MINUTE

export const eventEndsAt = (event: Pick<GroupEvent, "startsAt" | "minutes">) => new Date(Date.parse(event.startsAt) + event.minutes * MINUTE).toISOString()

export const eventStatus = (event: GroupEvent, at = Date.now()): GroupEventStatus => {
  if (event.cancelledAt) return "cancelled"
  const start = Date.parse(event.startsAt)
  if (at < start) return "upcoming"
  if (at < start + event.minutes * MINUTE) return "live"
  return "ended"
}

export function createEventsService(kernel: ForumKernel) {
  const { db, notify, notifyMany, invalid, forbidden, notFound, loadViewer, requireSignedIn, requireParticipant, requireSite, assertPace, patch, cardsFor, cardIn, byIds, looksAfter } = kernel

  const requireEvent = async (eventId: unknown) => {
    const event = isString(eventId) ? await db.get<GroupEvent>("groupEvents", eventId) : null
    if (!event) throw notFound("That sprint could not be found.")
    return event
  }

  const eventViews = async (events: GroupEvent[], viewer: Viewer): Promise<GroupEventView[]> => {
    if (events.length === 0) return []
    const [hosts, going] = await Promise.all([
      cardsFor(events.map((event) => event.hostId)),
      viewer.id ? byIds<EventRsvp>("eventRsvps", events.map((event) => `${event.id}:${viewer.id}`)) : Promise.resolve([] as EventRsvp[]),
    ])
    const goingTo = new Set(going.map((rsvp) => rsvp.eventId))
    return events.map((event) => ({
      event,
      host: cardIn(hosts, event.hostId),
      status: eventStatus(event),
      endsAt: eventEndsAt(event),
      going: goingTo.has(event.id),
      canManage: Boolean(viewer.id) && (event.hostId === viewer.id || looksAfter(viewer)),
    }))
  }

  const recountGoing = (eventId: string) =>
    patch<GroupEvent & { revision?: number }>("groupEvents", eventId, async (current) => ({ ...current, goingCount: await db.count("eventRsvps", { eventId }) }))

  const api: EventsApi = {
    /* ---------- sprints ---------------------------------------------------- */

    async listGroupEvents(options) {
      const viewer = await requireSignedIn()
      const at = Date.now()
      const rows = options?.past
        ? await db.query<GroupEvent>("groupEvents", { where: { startsAt: { lt: new Date(at).toISOString() } }, orderBy: { field: "startsAt", direction: "desc" }, limit: 30 })
        : await db.query<GroupEvent>("groupEvents", {
            where: { cancelledAt: null, startsAt: { gte: new Date(at - LONGEST_EVENT_MS).toISOString() } },
            orderBy: { field: "startsAt", direction: "asc" },
            limit: 30,
          })
      const shown = rows.filter((event) => (options?.past ? eventStatus(event, at) === "ended" || eventStatus(event, at) === "cancelled" : eventStatus(event, at) !== "ended"))
      return eventViews(shown, viewer)
    },

    async getGroupEvent(eventId) {
      const viewer = await loadViewer()
      if (!viewer.user) return null
      const event = isString(eventId) ? await db.get<GroupEvent>("groupEvents", eventId) : null
      if (!event) return null
      const [view] = await eventViews([event], viewer)
      const rsvps = (await db.query<EventRsvp>("eventRsvps", { where: { eventId: event.id }, orderBy: { field: "createdAt", direction: "asc" }, limit: 300 })).filter(
        (rsvp) => !viewer.blocked.has(rsvp.userId),
      )
      const cards = await cardsFor(rsvps.map((rsvp) => rsvp.userId))
      const detail: GroupEventDetail = {
        ...view,
        participants: rsvps
          .map((rsvp) => ({ user: cardIn(cards, rsvp.userId), words: rsvp.words, finished: Boolean(rsvp.finishedAt) }))
          .sort((left, right) => (right.words ?? -1) - (left.words ?? -1)),
        mine: viewer.id ? rsvps.find((rsvp) => rsvp.userId === viewer.id) ?? null : null,
      }
      return detail
    },

    async createGroupEvent(input) {
      const viewer = await requireParticipant()
      const title = cleanUserText(input?.title, EVENT_TITLE_MAX * 2).replace(/\s+/g, " ").slice(0, EVENT_TITLE_MAX).trim()
      if (title.length < 3) throw invalid("Give the sprint a name of a few words.")
      const start = Date.parse(String(input?.startsAt ?? ""))
      if (!Number.isFinite(start)) throw invalid("Choose when the sprint starts.")
      if (start < Date.now() - MINUTE) throw invalid("Choose a time that hasn't passed.")
      if (start > Date.now() + EVENT_MAX_DAYS_AHEAD * DAY) throw invalid(`Plan sprints up to ${EVENT_MAX_DAYS_AHEAD} days ahead.`)
      const minutes = Number(input?.minutes)
      if (!(EVENT_MINUTES as readonly number[]).includes(minutes)) throw invalid("Choose how long the sprint lasts.")
      await assertPace("groupEvents", "hostId", viewer.id, DAY, 10, "That's a lot of sprints for one day. Plan more tomorrow.")
      const at = now()
      const event: GroupEvent = {
        id: createId("evt"),
        hostId: viewer.id,
        title,
        description: cleanUserText(input?.description, EVENT_DESCRIPTION_MAX),
        startsAt: new Date(start).toISOString(),
        minutes,
        goingCount: 1,
        createdAt: at,
        cancelledAt: null,
      }
      await db.put("groupEvents", event)
      await db.put("eventRsvps", { id: `${event.id}:${viewer.id}`, eventId: event.id, userId: viewer.id, createdAt: at, words: null, finishedAt: null, remindedAt: null } satisfies EventRsvp)
      return event
    },

    async cancelGroupEvent(eventId) {
      const viewer = await requireParticipant()
      const event = await requireEvent(eventId)
      if (event.hostId !== viewer.id && !looksAfter(viewer)) throw forbidden("Only whoever planned it, or the circle's owner, can cancel a sprint.")
      if (event.cancelledAt || eventStatus(event) === "ended") return
      await patch<GroupEvent & { revision?: number }>("groupEvents", event.id, (current) => ({ ...current, cancelledAt: now() }))
      const rsvps = await db.query<EventRsvp>("eventRsvps", { where: { eventId: event.id }, limit: 300 })
      await notifyMany(
        rsvps.map((rsvp) => rsvp.userId).filter((userId) => userId !== viewer.id),
        "event-starting",
        viewer.id,
        event.id,
        `cancelled the sprint “${event.title}”`,
        eventHref(event.id),
      )
    },

    async rsvpGroupEvent(eventId, going) {
      const viewer = await requireParticipant()
      const event = await requireEvent(eventId)
      const id = `${event.id}:${viewer.id}`
      if (going === true) {
        const status = eventStatus(event)
        if (status === "cancelled" || status === "ended") throw invalid("This sprint isn't happening anymore.")
        if (!(await db.get<EventRsvp>("eventRsvps", id))) {
          await db.put("eventRsvps", { id, eventId: event.id, userId: viewer.id, createdAt: now(), words: null, finishedAt: null, remindedAt: null } satisfies EventRsvp)
        }
      } else {
        if (event.hostId === viewer.id) throw invalid("You're hosting this sprint. Cancel it instead.")
        await db.delete("eventRsvps", id)
      }
      await recountGoing(event.id)
    },

    async listMyEvents() {
      const viewer = await requireSignedIn()
      const rsvps = await db.query<EventRsvp>("eventRsvps", { where: { userId: viewer.id }, orderBy: { field: "createdAt", direction: "desc" }, limit: 100 })
      const events = (await byIds<GroupEvent>("groupEvents", rsvps.map((rsvp) => rsvp.eventId))).filter((event) => {
        const status = eventStatus(event)
        return status === "upcoming" || status === "live"
      })
      return (await eventViews(events, viewer)).sort((left, right) => left.event.startsAt.localeCompare(right.event.startsAt))
    },

    /* ---------- pages ----------------------------------------------------------- */

    async listGroupPages() {
      await requireSignedIn()
      // Order is a number, which the database would sort as text, so pages are put in order here.
      const pages = (await db.query<GroupPage>("groupPages", { where: {}, orderBy: { field: "createdAt", direction: "asc" }, limit: MAX_GROUP_PAGES })).sort(
        (left, right) => left.order - right.order,
      )
      return { pages: pages.map((page): GroupPageSummary => ({ slug: page.slug, title: page.title, order: page.order, updatedAt: page.updatedAt })) }
    },

    async getGroupPage(slug) {
      const viewer = await loadViewer()
      if (!viewer.user || !isString(slug)) return null
      const page = await db.get<GroupPage>("groupPages", slug)
      if (!page) return null
      const cards = await cardsFor([page.updatedBy, ...page.history.map((version) => version.updatedBy)])
      const view: GroupPageView = { page, updatedBy: cardIn(cards, page.updatedBy), canDelete: looksAfter(viewer) }
      return view
    },

    async saveGroupPage(input) {
      const viewer = await requireParticipant()
      const title = cleanUserText(input?.title, GROUP_PAGE_TITLE_MAX * 2).replace(/\s+/g, " ").slice(0, GROUP_PAGE_TITLE_MAX).trim()
      if (!title) throw invalid("Give the page a title.")
      const body = cleanUserText(input?.body, GROUP_PAGE_BODY_MAX)
      const at = now()
      if (!input?.slug) {
        const count = await db.count("groupPages", {})
        if (count >= MAX_GROUP_PAGES) throw invalid(`The circle can have up to ${MAX_GROUP_PAGES} pages.`)
        const base = pageSlugOf(title)
        let slug = base
        for (let suffix = 2; await db.get<GroupPage>("groupPages", slug); suffix += 1) slug = `${base.slice(0, 36)}-${suffix}`
        const written: GroupPage = { id: slug, slug, title, body, order: count, createdAt: at, updatedAt: at, updatedBy: viewer.id, revision: 1, history: [] }
        await db.put("groupPages", written)
        return written
      }
      const page = await db.get<GroupPage>("groupPages", input.slug)
      if (!page) throw notFound("That page could not be found.")
      if (typeof input.baseRevision === "number" && input.baseRevision !== page.revision) {
        throw invalid("Someone else changed this page while you were editing. Copy your changes, reload the page, and add them again.")
      }
      if (page.title === title && page.body === body) return page
      const history = [{ title: page.title, body: page.body, updatedAt: page.updatedAt, updatedBy: page.updatedBy }, ...page.history].slice(0, GROUP_PAGE_HISTORY)
      const written: GroupPage = { ...page, title, body, updatedAt: at, updatedBy: viewer.id, history, revision: page.revision + 1 }
      if (!(await db.putIfRevision("groupPages", written, page.revision))) {
        throw invalid("Someone else changed this page while you were editing. Copy your changes, reload the page, and add them again.")
      }
      return written
    },

    async deleteGroupPage(slug) {
      await requireSite("manage", "Only the circle's owner and co-owners delete pages.")
      const page = isString(slug) ? await db.get<GroupPage>("groupPages", slug) : null
      if (!page) return
      await db.delete("groupPages", page.id)
    },
  }

  // Tells writers going to a sprint that it's about to start, once each. Run when they look at their
  // notifications, so no timer is needed on the server.
  const remindEvents = async (userId: string) => {
    const rsvps = await db.query<EventRsvp>("eventRsvps", { where: { userId, remindedAt: null }, limit: 50 })
    if (rsvps.length === 0) return
    const events = new Map((await byIds<GroupEvent>("groupEvents", rsvps.map((rsvp) => rsvp.eventId))).map((event) => [event.id, event]))
    const at = Date.now()
    for (const rsvp of rsvps) {
      const event = events.get(rsvp.eventId)
      if (!event) continue
      const start = Date.parse(event.startsAt)
      const status = eventStatus(event, at)
      if (status === "ended" || status === "cancelled") {
        await db.put("eventRsvps", { ...rsvp, remindedAt: new Date(at).toISOString() } satisfies EventRsvp)
        continue
      }
      if (start - at > EVENT_REMIND_BEFORE_MINUTES * MINUTE) continue
      const minutes = Math.max(0, Math.round((start - at) / MINUTE))
      await notify(
        userId,
        "event-starting",
        HOUSE_USER_ID,
        event.id,
        status === "live"
          ? `reminds you: your sprint “${event.title}” has started`
          : `reminds you: your sprint “${event.title}” starts in ${minutes} ${minutes === 1 ? "minute" : "minutes"}`,
        eventHref(event.id),
      )
      await db.put("eventRsvps", { ...rsvp, remindedAt: new Date(at).toISOString() } satisfies EventRsvp)
    }
  }

  // Words from a sprint run in the editor for one of the circle's sprints. Only sprints that ended
  // during the circle's sprint (or soon after) count.
  const recordEventSprint = async (eventId: string, userId: string, words: number, endedAt: string) => {
    const event = await db.get<GroupEvent>("groupEvents", eventId)
    if (!event || event.cancelledAt) return
    const ended = Date.parse(endedAt)
    const start = Date.parse(event.startsAt)
    if (!(ended >= start && ended <= start + event.minutes * MINUTE + RESULT_GRACE_MS)) return
    const id = `${event.id}:${userId}`
    const rsvp = (await db.get<EventRsvp>("eventRsvps", id)) ?? { id, eventId: event.id, userId, createdAt: now(), words: null, finishedAt: null, remindedAt: now() }
    await db.put("eventRsvps", { ...rsvp, words: (rsvp.words ?? 0) + Math.max(0, Math.round(words)), finishedAt: endedAt } satisfies EventRsvp)
    await recountGoing(event.id)
  }

  return { api, remindEvents, recordEventSprint }
}
