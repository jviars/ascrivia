// The project, community and account services in the browser: each method is a call to the circle's
// server (app/api/cloud), which runs them as the signed-in writer.

import { COLLAB_METHODS, type CollabService } from "../collab/service"
import type { CommunityApi } from "../community/api"
import { announceCloudChange } from "./local-db"
import type { ProjectStore } from "./projects"
import {
  ACCOUNT_METHODS,
  COMMUNITY_METHODS,
  fromWireError,
  PROJECT_METHODS,
  type AccountService,
  type CloudResponse,
  type CloudService,
} from "./remote-protocol"

const OFFLINE = "Couldn't reach Ascrivia. Check your connection and try again."

export interface RemoteServices {
  projects: ProjectStore
  community: CommunityApi
  account: AccountService
  collab: CollabService
}

interface RemoteOptions {
  getAccessToken: () => Promise<string | null>
  // The server no longer accepts this sign-in, even after a fresh token.
  onSignedOut: () => void
}

export function createRemoteServices({ getAccessToken, onSignedOut }: RemoteOptions): RemoteServices {
  const authHeaders = async (): Promise<Record<string, string>> => {
    const token = await getAccessToken()
    return token ? { authorization: `Bearer ${token}` } : {}
  }

  const send = async (path: string, init: RequestInit): Promise<CloudResponse> => {
    let response: Response
    try {
      response = await fetch(path, { ...init, headers: { ...(init.headers as Record<string, string>), ...(await authHeaders()) } })
    } catch {
      throw new Error(OFFLINE)
    }
    let payload: CloudResponse
    try {
      payload = (await response.json()) as CloudResponse
    } catch {
      throw new Error(response.status >= 500 ? "Ascrivia's server isn't available right now. Try again in a moment." : OFFLINE)
    }
    if (response.status === 401) onSignedOut()
    if (payload.changed?.length) announceCloudChange(payload.changed)
    if (!payload.ok) throw fromWireError(payload.error)
    return payload
  }

  const call = async (service: CloudService, method: string, args: unknown[]) => {
    const payload = await send("/api/cloud", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ service, method, args }),
    })
    return payload.ok ? payload.value : undefined
  }

  const bind = <T>(service: CloudService, methods: readonly string[]): T =>
    Object.fromEntries(methods.map((method) => [method, (...args: unknown[]) => call(service, method, args)])) as T

  const community: CommunityApi = {
    ...bind<Omit<CommunityApi, "saveImage" | "getImage">>("community", COMMUNITY_METHODS),

    async saveImage(blob, size, kind) {
      const form = new FormData()
      form.set("file", blob)
      form.set("width", String(Math.round(size.width)))
      form.set("height", String(Math.round(size.height)))
      form.set("kind", kind)
      const payload = await send("/api/media", { method: "POST", body: form })
      return payload.ok ? String(payload.value) : ""
    },

    async getImage(mediaId) {
      try {
        const response = await fetch(`/api/media/${encodeURIComponent(mediaId)}`)
        return response.ok ? await response.blob() : null
      } catch {
        return null
      }
    },
  }

  return {
    projects: bind<ProjectStore>("projects", PROJECT_METHODS),
    community,
    account: bind<AccountService>("account", ACCOUNT_METHODS),
    collab: bind<CollabService>("collab", COLLAB_METHODS),
  }
}
