import type { UserCard } from "./api"
import type { User } from "./types"

// The part of a writer every list shows: never their bio, links, or anything friends-only.
export const toUserCard = (user: User): UserCard => ({
  id: user.id,
  handle: user.handle,
  displayName: user.displayName,
  pronouns: user.pronouns,
  avatarColor: user.avatarColor,
  avatarMediaId: user.avatarMediaId,
  frame: user.profile?.frame ?? null,
})

export const missingUserCard = (id: string): UserCard => ({
  id,
  handle: "former-member",
  displayName: "Former member",
  pronouns: "",
  avatarColor: "#8a8f98",
  avatarMediaId: null,
  frame: null,
})
