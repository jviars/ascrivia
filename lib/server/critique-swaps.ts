// The circle's critique swaps (lib/critique-swaps.ts is the browser's side). A writer puts up one of their
// projects with what they'd like from a reader. Others offer one of theirs in return, which says they'll
// share it if picked. The writer picks one offer: then each project is shared with the other writer as
// "Can comment", on the project's own share (so what it shares, all chapters or the ones the writer
// chose, is what the other reads), and the rest of the offers go. Each says when their notes are sent;
// both done, the swap is done.
//
// No "server-only" here, so the tests can reach it.

import type { CloudDb, CloudRecord } from "../cloud/local-db"
import { createId, QUERY_LIMIT } from "../cloud/local-db"
import type { ProjectRecord } from "../cloud/project-storage"
import { summarizeProject } from "../cloud/projects"
import { loadProjectListing } from "../collab/access"
import { CommunityError } from "../community/api"
import type { Block, Notification, Share, User } from "../community/types"
import { missingUserCard, toUserCard } from "../community/user-card"
import { SWAP_ABOUT_MAX, SWAP_NOTE_MAX, SWAP_WANTS_MAX, type CritiqueSwaps, type CritiqueSwapView, type SwapOffer, type SwapPiece, type SwapStatus } from "../critique-swaps"

export interface CritiqueSwapRecord extends CloudRecord {
  ownerId: string
  projectId: string
  about: string
  wants: string
  status: SwapStatus
  partnerId: string | null
  partnerProjectId: string | null
  ownerSent: boolean
  partnerSent: boolean
  createdAt: string
  matchedAt: string | null
}

// The id is `${swapId}:${fromId}`: one offer per writer on a swap.
export interface CritiqueOfferRecord extends CloudRecord {
  swapId: string
  fromId: string
  projectId: string
  note: string
  createdAt: string
}

export interface CritiqueSwapDeps {
  db: CloudDb
  userId: string
  now?: () => Date
}

export const MAX_OPEN_SWAPS = 5
export const MAX_OFFERS = 50

const invalid = (message: string) => new CommunityError("invalid", message)
const notFound = () => new CommunityError("not-found", "That swap has been taken down.")
const stamp = (deps: CritiqueSwapDeps) => (deps.now ?? (() => new Date()))().toISOString()
const SWAPS_HREF = "/community/swaps"

const text = (value: unknown, max: number, what: string) => {
  const trimmed = typeof value === "string" ? value.trim() : ""
  if (trimmed.length > max) throw invalid(`Keep ${what} to ${max} characters.`)
  return trimmed
}

async function blockedEitherWay(db: CloudDb, a: string, b: string) {
  const [one, other] = await Promise.all([db.get<Block>("blocks", `${a}:${b}`), db.get<Block>("blocks", `${b}:${a}`)])
  return Boolean(one || other)
}

async function blockedIds(db: CloudDb, userId: string) {
  const [mine, theirs] = await Promise.all([db.find<Block>("blocks", { blockerId: userId }), db.find<Block>("blocks", { blockedId: userId })])
  return new Set([...mine.map((block) => block.blockedId), ...theirs.map((block) => block.blockerId)])
}

/** One of their own projects, not in the trash. */
async function ownProject(deps: CritiqueSwapDeps, projectId: unknown) {
  const record = typeof projectId === "string" ? await loadProjectListing(deps.db, projectId) : null
  if (!record || record.ownerId !== deps.userId || record.deletedAt) throw invalid("Pick one of your projects.")
  return record
}

const pieceOf = (record: ProjectRecord | null, projectId: string): SwapPiece => {
  if (!record) return { projectId, title: "A project that's gone", words: 0 }
  const summary = summarizeProject(record)
  return { projectId, title: summary.name, words: summary.wordCount }
}

async function notify(db: CloudDb, userId: string, actorId: string, label: string, link: string, at: string) {
  if (!(await db.get<User>("users", userId)) || (await blockedEitherWay(db, userId, actorId))) return
  await db.put("notifications", { id: createId("ntf"), userId, kind: "critique-swap", actorId, targetId: null, label, link, read: false, createdAt: at } satisfies Notification)
}

/** Adds `userId` to a project's share as "Can comment", making the share if there isn't one. Someone already on it keeps what they can do, a reader moving up to comment. */
async function shareForNotes(db: CloudDb, record: ProjectRecord, userId: string, at: string): Promise<Share> {
  const existing = (await db.find<Share>("shares", { projectId: record.id })).find((share) => share.ownerId === record.ownerId) ?? null
  const grant = existing?.grants.find((each) => each.userId === userId)
  const grants = grant
    ? existing!.grants.map((each) => (each.userId === userId && each.role === "reader" ? { ...each, role: "commenter" as const } : each))
    : [...(existing?.grants ?? []), { userId, role: "commenter" as const, grantedAt: at }]
  const share: Share = existing
    ? { ...existing, grants, updatedAt: at }
    : { id: createId("shr"), ownerId: record.ownerId, projectId: record.id, chapterIds: null, grants, createdAt: at, updatedAt: at }
  await db.put("shares", share)
  return share
}

async function view(deps: CritiqueSwapDeps, swap: CritiqueSwapRecord): Promise<CritiqueSwapView> {
  const role = swap.ownerId === deps.userId ? "owner" : swap.partnerId === deps.userId ? "partner" : "other"
  const offers =
    role === "owner" && swap.status === "open"
      ? await deps.db.query<CritiqueOfferRecord>("critiqueOffers", { where: { swapId: swap.id }, orderBy: { field: "createdAt" }, limit: MAX_OFFERS })
      : role === "other"
        ? await deps.db.find<CritiqueOfferRecord>("critiqueOffers", { swapId: swap.id, fromId: deps.userId })
        : []
  const hidden = role === "owner" ? await blockedIds(deps.db, deps.userId) : new Set<string>()
  const shownOffers = offers.filter((offer) => !hidden.has(offer.fromId))
  const ids = [swap.ownerId, ...(swap.partnerId ? [swap.partnerId] : []), ...shownOffers.map((offer) => offer.fromId)]
  const users = await Promise.all([...new Set(ids)].map((id) => deps.db.get<User>("users", id)))
  const card = (id: string) => {
    const user = users.find((each) => each?.id === id)
    return user ? toUserCard(user) : missingUserCard(id)
  }
  const projects = new Map<string, ProjectRecord | null>()
  const project = async (id: string) => {
    if (!projects.has(id)) projects.set(id, await loadProjectListing(deps.db, id))
    return projects.get(id) ?? null
  }
  const offerViews: SwapOffer[] = await Promise.all(
    shownOffers.map(async (offer) => ({ id: offer.id, from: card(offer.fromId), piece: pieceOf(await project(offer.projectId), offer.projectId), note: offer.note, createdAt: offer.createdAt })),
  )
  // Where this writer reads the other's piece: the share of the project that isn't theirs.
  const otherProjectId = role === "owner" ? swap.partnerProjectId : role === "partner" ? swap.projectId : null
  const otherShare = otherProjectId ? (await deps.db.find<Share>("shares", { projectId: otherProjectId })).find((share) => share.grants.some((grant) => grant.userId === deps.userId)) : null
  return {
    id: swap.id,
    owner: card(swap.ownerId),
    piece: pieceOf(await project(swap.projectId), swap.projectId),
    about: swap.about,
    wants: swap.wants,
    status: swap.status,
    createdAt: swap.createdAt,
    offers: role === "owner" ? offerViews : [],
    myOffer: role === "other" ? (offerViews[0] ?? null) : null,
    partner: swap.partnerId ? card(swap.partnerId) : null,
    partnerPiece: swap.partnerProjectId ? pieceOf(await project(swap.partnerProjectId), swap.partnerProjectId) : null,
    readHref: otherShare ? `/read/${otherShare.id}` : null,
    role,
    mineSent: role === "owner" ? swap.ownerSent : role === "partner" ? swap.partnerSent : false,
    theirsSent: role === "owner" ? swap.partnerSent : role === "partner" ? swap.ownerSent : false,
  }
}

async function requireSwap(deps: CritiqueSwapDeps, id: unknown) {
  const swap = typeof id === "string" && id ? await deps.db.get<CritiqueSwapRecord>("critiqueSwaps", id) : null
  if (!swap) throw notFound()
  return swap
}

/** Open swaps from others (not anyone blocked either way, nor a project gone to the trash), and theirs: ones they put up or are swapping in. */
export async function listCritiqueSwaps(deps: CritiqueSwapDeps): Promise<CritiqueSwaps> {
  const [open, owned, partnered, hidden] = await Promise.all([
    deps.db.query<CritiqueSwapRecord>("critiqueSwaps", { where: { status: "open" }, orderBy: { field: "createdAt", direction: "desc" }, limit: QUERY_LIMIT }),
    deps.db.find<CritiqueSwapRecord>("critiqueSwaps", { ownerId: deps.userId }),
    deps.db.find<CritiqueSwapRecord>("critiqueSwaps", { partnerId: deps.userId }),
    blockedIds(deps.db, deps.userId),
  ])
  const others = []
  for (const swap of open) {
    if (swap.ownerId === deps.userId || hidden.has(swap.ownerId)) continue
    const record = await loadProjectListing(deps.db, swap.projectId)
    if (record && !record.deletedAt) others.push(swap)
  }
  const mine = [...owned, ...partnered].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  return { open: await Promise.all(others.map((swap) => view(deps, swap))), mine: await Promise.all(mine.map((swap) => view(deps, swap))) }
}

export async function postCritiqueSwap(deps: CritiqueSwapDeps, input: Record<string, unknown>): Promise<CritiqueSwapView> {
  const record = await ownProject(deps, input.projectId)
  const about = text(input.about, SWAP_ABOUT_MAX, "what it is")
  const wants = text(input.wants, SWAP_WANTS_MAX, "what you'd like")
  if (!wants) throw invalid("Say what you'd like from a reader.")
  if ((await deps.db.count("critiqueSwaps", { ownerId: deps.userId, status: "open" })) >= MAX_OPEN_SWAPS)
    throw new CommunityError("slow-down", `You can have ${MAX_OPEN_SWAPS} swaps up at once. Take one down or pick an offer first.`)
  const swap: CritiqueSwapRecord = {
    id: createId("swp"),
    ownerId: deps.userId,
    projectId: record.id,
    about,
    wants,
    status: "open",
    partnerId: null,
    partnerProjectId: null,
    ownerSent: false,
    partnerSent: false,
    createdAt: stamp(deps),
    matchedAt: null,
  }
  await deps.db.put("critiqueSwaps", swap)
  return view(deps, swap)
}

/** Takes down a swap that's still open, with its offers. */
export async function withdrawCritiqueSwap(deps: CritiqueSwapDeps, id: unknown): Promise<void> {
  const swap = await requireSwap(deps, id)
  if (swap.ownerId !== deps.userId) throw invalid("Only the one who put it up can take it down.")
  if (swap.status !== "open") throw invalid("You're already swapping. Say when your notes are sent instead.")
  for (const offer of await deps.db.find<CritiqueOfferRecord>("critiqueOffers", { swapId: swap.id })) await deps.db.delete("critiqueOffers", offer.id)
  await deps.db.delete("critiqueSwaps", swap.id)
}

export async function offerCritiqueSwap(deps: CritiqueSwapDeps, input: Record<string, unknown>): Promise<CritiqueSwapView> {
  const swap = await requireSwap(deps, input.id)
  if (swap.ownerId === deps.userId) throw invalid("That's your own swap.")
  if (swap.status !== "open") throw invalid("That swap has found its reader.")
  if (await blockedEitherWay(deps.db, deps.userId, swap.ownerId)) throw notFound()
  const record = await ownProject(deps, input.projectId)
  const note = text(input.note, SWAP_NOTE_MAX, "your note")
  const id = `${swap.id}:${deps.userId}`
  const existing = await deps.db.get<CritiqueOfferRecord>("critiqueOffers", id)
  if (!existing && (await deps.db.count("critiqueOffers", { swapId: swap.id })) >= MAX_OFFERS) throw new CommunityError("slow-down", "That swap has as many offers as it can take.")
  const at = stamp(deps)
  await deps.db.put("critiqueOffers", { id, swapId: swap.id, fromId: deps.userId, projectId: record.id, note, createdAt: existing?.createdAt ?? at } satisfies CritiqueOfferRecord)
  if (!existing) {
    const owned = await loadProjectListing(deps.db, swap.projectId)
    await notify(deps.db, swap.ownerId, deps.userId, `offered to swap notes on “${owned ? summarizeProject(owned).name : "your piece"}”`, SWAPS_HREF, at)
  }
  return view(deps, swap)
}

export async function withdrawSwapOffer(deps: CritiqueSwapDeps, id: unknown): Promise<CritiqueSwapView> {
  const swap = await requireSwap(deps, id)
  await deps.db.delete("critiqueOffers", `${swap.id}:${deps.userId}`)
  return view(deps, swap)
}

/** The one who put the swap up picks an offer: each project is shared with the other writer for notes. */
export async function acceptSwapOffer(deps: CritiqueSwapDeps, input: Record<string, unknown>): Promise<CritiqueSwapView> {
  const swap = await requireSwap(deps, input.id)
  if (swap.ownerId !== deps.userId) throw invalid("Only the one who put it up can pick an offer.")
  if (swap.status !== "open") throw invalid("You've already picked one.")
  const offer = typeof input.offerId === "string" ? await deps.db.get<CritiqueOfferRecord>("critiqueOffers", input.offerId) : null
  if (!offer || offer.swapId !== swap.id) throw invalid("That offer was taken back.")
  const [mine, theirs, partner] = await Promise.all([loadProjectListing(deps.db, swap.projectId), loadProjectListing(deps.db, offer.projectId), deps.db.get<User>("users", offer.fromId)])
  if (!mine || mine.deletedAt || mine.ownerId !== deps.userId) throw invalid("Your project for this swap is gone. Take the swap down and put up another.")
  if (!partner || partner.suspended || partner.deletionScheduledFor || !theirs || theirs.deletedAt || theirs.ownerId !== offer.fromId || (await blockedEitherWay(deps.db, deps.userId, offer.fromId)))
    throw invalid("That offer can't go ahead now. Pick another.")
  const at = stamp(deps)
  await shareForNotes(deps.db, mine, offer.fromId, at)
  await shareForNotes(deps.db, theirs, deps.userId, at)
  for (const other of await deps.db.find<CritiqueOfferRecord>("critiqueOffers", { swapId: swap.id })) await deps.db.delete("critiqueOffers", other.id)
  const matched: CritiqueSwapRecord = { ...swap, status: "matched", partnerId: offer.fromId, partnerProjectId: offer.projectId, matchedAt: at }
  await deps.db.put("critiqueSwaps", matched)
  await notify(deps.db, offer.fromId, deps.userId, `picked your offer: you're swapping notes on “${summarizeProject(mine).name}” and “${summarizeProject(theirs).name}”`, SWAPS_HREF, at)
  return view(deps, matched)
}

/** Says their notes on the other's piece are sent. Both sent, the swap is done. */
export async function markSwapNotesSent(deps: CritiqueSwapDeps, id: unknown): Promise<CritiqueSwapView> {
  const swap = await requireSwap(deps, id)
  const owner = swap.ownerId === deps.userId
  if (!owner && swap.partnerId !== deps.userId) throw notFound()
  if (swap.status === "open") throw invalid("Pick an offer first.")
  const next: CritiqueSwapRecord = { ...swap, ...(owner ? { ownerSent: true } : { partnerSent: true }) }
  if (next.ownerSent && next.partnerSent) next.status = "done"
  await deps.db.put("critiqueSwaps", next)
  const other = owner ? swap.partnerId : swap.ownerId
  const theirProject = owner ? swap.partnerProjectId : swap.projectId
  if (other && theirProject && !(owner ? swap.ownerSent : swap.partnerSent)) {
    const record = await loadProjectListing(deps.db, theirProject)
    await notify(deps.db, other, deps.userId, `finished their notes on “${record ? summarizeProject(record).name : "your piece"}”`, `/write/${theirProject}`, stamp(deps))
  }
  return view(deps, next)
}
