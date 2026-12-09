// The browser's side of the circle's critique swaps (lib/server/critique-swaps.ts keeps them;
// app/api/critique-swaps). A writer puts up a piece with what they'd like from a reader; others offer a
// piece of their own in return; the writer picks one, and each can then read and comment on the other's,
// shared the usual way (as "Can comment"). Each says when their notes are done. Errors come back as
// AuthError with the server's words.

import { send } from "./auth/circle-access"
import type { UserCard } from "./community/api"

export const SWAP_ABOUT_MAX = 300
export const SWAP_WANTS_MAX = 600
export const SWAP_NOTE_MAX = 300

export interface SwapPiece {
  projectId: string
  title: string
  words: number
}

export interface SwapOffer {
  id: string
  from: UserCard
  piece: SwapPiece
  note: string
  createdAt: string
}

export type SwapStatus = "open" | "matched" | "done"

export interface CritiqueSwapView {
  id: string
  owner: UserCard
  piece: SwapPiece
  about: string
  wants: string
  status: SwapStatus
  createdAt: string
  // Theirs: the offers waiting on it, while it's open.
  offers: SwapOffer[]
  // Someone else's open swap they've offered on.
  myOffer: SwapOffer | null
  // Once matched: who they're swapping with, both pieces, where to read the other's, and who's done.
  partner: UserCard | null
  partnerPiece: SwapPiece | null
  // Where this writer reads the other's piece, or null.
  readHref: string | null
  role: "owner" | "partner" | "other"
  mineSent: boolean
  theirsSent: boolean
}

export interface CritiqueSwaps {
  open: CritiqueSwapView[]
  mine: CritiqueSwapView[]
}

const post = <T>(body: Record<string, unknown>) => send<T>("/api/critique-swaps", { method: "POST", signedIn: true, body })

export const listCritiqueSwaps = () => send<CritiqueSwaps>("/api/critique-swaps", { method: "GET", signedIn: true })
export const postCritiqueSwap = (swap: { projectId: string; about: string; wants: string }) => post<{ swap: CritiqueSwapView }>({ op: "post", ...swap }).then((reply) => reply.swap)
export const withdrawCritiqueSwap = (id: string) => post<Record<string, never>>({ op: "withdraw", id })
export const offerCritiqueSwap = (id: string, offer: { projectId: string; note: string }) => post<{ swap: CritiqueSwapView }>({ op: "offer", id, ...offer }).then((reply) => reply.swap)
export const withdrawSwapOffer = (id: string) => post<{ swap: CritiqueSwapView }>({ op: "withdraw-offer", id }).then((reply) => reply.swap)
/** Picks an offer: each can then read and comment on the other's piece. */
export const acceptSwapOffer = (id: string, offerId: string) => post<{ swap: CritiqueSwapView }>({ op: "accept", id, offerId }).then((reply) => reply.swap)
export const markSwapNotesSent = (id: string) => post<{ swap: CritiqueSwapView }>({ op: "sent", id }).then((reply) => reply.swap)
