// The services the app uses, all on the circle's server (app/api/cloud), with the writer's sign-in.
// Screens only ever call these functions.

import { createSupabaseAuth, signedOutAuth } from "../auth/supabase-auth"
import type { AuthClient } from "../auth/types"
import type { CollabService } from "../collab/service"
import type { CommunityApi } from "../community/api"
import { BROWSER_AUTH_KEY } from "./config"
import type { ProjectStore } from "./projects"
import { createRemoteServices, type RemoteServices } from "./remote"
import type { AccountService } from "./remote-protocol"

let auth: AuthClient | null = null
let remote: RemoteServices | null = null

export const getAuth = (): AuthClient => {
  if (!auth) {
    // Sign-in is at the page's own address (/auth/v1). A page drawn on the server has no address to
    // reach and nobody signed in, so it gets a client that stays signed out.
    auth = typeof window === "undefined" ? signedOutAuth() : createSupabaseAuth(window.location.origin, BROWSER_AUTH_KEY)
  }
  return auth
}

const getRemote = (): RemoteServices => {
  if (!remote) {
    remote = createRemoteServices({
      getAccessToken: () => getAuth().getAccessToken(),
      onSignedOut: () => void getAuth().signOut(),
    })
  }
  return remote
}

export const getProjectStore = (): ProjectStore => getRemote().projects

export const getCommunity = (): CommunityApi => getRemote().community

// Writing rooms for co-writers.
export const getCollab = (): CollabService => getRemote().collab

// The writer's profile on first sign-in, and handle checks at sign-up.
export const getAccount = (): AccountService => getRemote().account
