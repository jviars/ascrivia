// How the browser calls Ascrivia's server for real accounts: POST /api/cloud with
// { service, method, args }, answered with { ok, value } or { ok: false, error }, plus the
// collections the call changed so open pages reload. Only the methods listed here can be called.

import { SERIES_METHODS } from "./series"
import { AuthError } from "../auth/types"
import { COLLAB_METHODS, type CollabService } from "../collab/service"
import { CommunityError, type CommunityApi, type CommunityErrorCode } from "../community/api"
import type { User } from "../community/types"
import type { CloudCollection } from "./local-db"
import { ProjectStoreError, type ProjectStore, type ProjectStoreErrorCode } from "./projects"

// Things only real accounts need from the server.
export interface AccountService {
  // The writer's profile, created on first sign-in from the name and handle given at sign-up.
  ensureProfile(): Promise<User>
  // Whether a handle is free, checked before sign-up so nobody confirms an email for a taken one.
  handleAvailable(handle: string): Promise<{ available: boolean; problem: string | null }>
}

export const PROJECT_METHODS = [
  "list",
  "get",
  "create",
  "importProject",
  "save",
  "saveChanges",
  "rename",
  "trash",
  "restore",
  "deleteForever",
  "setCover",
  "listSnapshots",
  "getSnapshot",
  "addSnapshots",
  "exportSnapshots",
  ...SERIES_METHODS,
] as const

// Images travel as files through /api/media instead.
export const MEDIA_METHODS = ["saveImage", "getImage"] as const

export const COMMUNITY_METHODS = [
  "getMe",
  "updateMe",
  "deleteMyAccount",
  "getProfile",
  "block",
  "unblock",
  "listBlocked",
  "getCircle",
  "listCircleMembers",
  "setCircleName",
  "createInvite",
  "listInvites",
  "revokeInvite",
  "getInvite",
  "listThreads",
  "listPinnedThreads",
  "getThread",
  "listComments",
  "getCommentBranch",
  "getThreadActivity",
  "markThreadRead",
  "followThread",
  "suggestMentions",
  "createThread",
  "editThread",
  "deleteThread",
  "createComment",
  "editComment",
  "deleteComment",
  "moderateThread",
  "moderateComment",
  "getMyAccess",
  "getSiteInfo",
  "getSiteSettings",
  "updateSiteSettings",
  "listSiteTeam",
  "setSiteRole",
  "getAdminOverview",
  "adminFindWriters",
  "adminListWriters",
  "listSuspended",
  "suspendWriter",
  "unsuspendWriter",
  "takeDownBook",
  "adminDeleteAccount",
  "makeResetLink",
  "listFeedback",
  "setFeedbackStatus",
  "listGroupEvents",
  "getGroupEvent",
  "createGroupEvent",
  "cancelGroupEvent",
  "rsvpGroupEvent",
  "listMyEvents",
  "listGroupPages",
  "getGroupPage",
  "saveGroupPage",
  "deleteGroupPage",
  "getShareSettings",
  "saveShare",
  "listSharedWithMe",
  "listMyShares",
  "openShare",
  "addReaderComment",
  "listProjectComments",
  "setCommentResolved",
  "getPublishedForProject",
  "cancelAccountDeletion",
  "publish",
  "unpublish",
  "listLibrary",
  "setFollow",
  "listFollowedBooks",
  "getBookReport",
  "recordBookReading",
  "getWork",
  "toggleWorkHeart",
  "addWorkNote",
  "deleteWorkNote",
  "getMyStats",
  "getYearInReview",
  "listAwards",
  "syncBadges",
  "listActivity",
  "toggleCheer",
  "recordSprint",
  "setDraftComplete",
  "getCurrentlyWriting",
  "listNotifications",
  "markNotificationsRead",
  "addReaderReaction",
  "recordReadingProgress",
  "getReadingReport",
  "listSubmissions",
  "saveSubmission",
  "deleteSubmission",
  "listChallenges",
  "getChallenge",
  "createChallenge",
  "deleteChallenge",
  "joinChallenge",
  "leaveChallenge",
  "syncChallengeProgress",
] as const

export const ACCOUNT_METHODS = ["ensureProfile", "handleAvailable"] as const

// Compile-time checks that every service method is listed exactly where it belongs.
type Exactly<Listed, Wanted> = [Exclude<Wanted, Listed>, Exclude<Listed, Wanted>] extends [never, never] ? true : never
const _projectsListed: Exactly<(typeof PROJECT_METHODS)[number], keyof ProjectStore> = true
const _communityListed: Exactly<(typeof COMMUNITY_METHODS)[number] | (typeof MEDIA_METHODS)[number], keyof CommunityApi> = true
const _accountListed: Exactly<(typeof ACCOUNT_METHODS)[number], keyof AccountService> = true
const _collabListed: Exactly<(typeof COLLAB_METHODS)[number], keyof CollabService> = true
void [_projectsListed, _communityListed, _accountListed, _collabListed]

export type CloudService = "projects" | "community" | "account" | "collab"

export const SERVICE_METHODS: Record<CloudService, readonly string[]> = {
  projects: PROJECT_METHODS,
  community: COMMUNITY_METHODS,
  account: ACCOUNT_METHODS,
  collab: COLLAB_METHODS,
}

export interface CloudCall {
  service: CloudService
  method: string
  args: unknown[]
}

export interface WireError {
  kind: "CommunityError" | "ProjectStoreError" | "AuthError" | "Error"
  code: string
  message: string
}

export type CloudResponse =
  | { ok: true; value: unknown; changed: CloudCollection[] }
  | { ok: false; error: WireError; changed: CloudCollection[] }

export const SERVER_TROUBLE = "Something went wrong on Ascrivia's server. Try again in a moment."

export const toWireError = (error: unknown): WireError => {
  if (error instanceof CommunityError) return { kind: "CommunityError", code: error.code, message: error.message }
  if (error instanceof ProjectStoreError) return { kind: "ProjectStoreError", code: error.code, message: error.message }
  if (error instanceof AuthError) return { kind: "AuthError", code: "auth", message: error.message }
  return { kind: "Error", code: "server", message: SERVER_TROUBLE }
}

// The same error classes the services throw on the server, so screens can tell them apart.
export const fromWireError = (error: WireError): Error => {
  if (error.kind === "CommunityError") return new CommunityError(error.code as CommunityErrorCode, error.message)
  if (error.kind === "ProjectStoreError") return new ProjectStoreError(error.code as ProjectStoreErrorCode, error.message)
  if (error.kind === "AuthError") return new AuthError(error.message)
  return new Error(error.message || SERVER_TROUBLE)
}
