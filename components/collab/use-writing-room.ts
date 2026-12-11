"use client"

// The writing room's link to a project's room, when it's written together. join() is asked once,
// while the project opens: it resolves with the room's copy of the project, or with no project when
// the project is written alone (the room isn't used at all then).

import { useCallback, useEffect, useRef, useState } from "react"
import { getCollab } from "@/lib/cloud/client"
import { ProjectStoreError } from "@/lib/cloud/projects"
import { RoomAccessError } from "@/lib/collab/connection"
import type { RoomRole } from "@/lib/collab/protocol"
import { CollabSession, type Peer, type SessionStatus } from "@/lib/collab/session"
import type { AscriviaProject } from "@/lib/project-types"

export interface WritingRoom {
  session: CollabSession
  role: RoomRole
  owner: { id: string; name: string }
}

// Rooms are served by the circle's own server (server/rooms), on the same address as the page.
const roomSocketUrl = (projectId: string, ticket: string) =>
  `${window.location.origin.replace(/^http/, "ws")}/collab/${encodeURIComponent(projectId)}?ticket=${encodeURIComponent(ticket)}`

export function useWritingRoom() {
  const [room, setRoom] = useState<WritingRoom | null>(null)
  const [status, setStatus] = useState<SessionStatus | null>(null)
  const [statusDetail, setStatusDetail] = useState<string | null>(null)
  const [peers, setPeers] = useState<Peer[]>([])
  const [scribe, setScribe] = useState(true)
  const roomRef = useRef<WritingRoom | null>(null)

  const join = useCallback(
    async (projectId: string, saved: { project: AscriviaProject; revision: number }): Promise<{ project: AscriviaProject | null; role: RoomRole }> => {
      const access = await getCollab().openRoom(projectId)
      if (!access.together) return { project: null, role: access.role }

      let firstTicket: string | null = access.ticket
      const session = new CollabSession({
        me: access.me,
        saved,
        local: { theme: saved.project.settings.theme, fontSize: saved.project.settings.fontSize },
        socketUrl: (ticket) => roomSocketUrl(projectId, ticket),
        // Every connection after the first asks again, so access is checked each time.
        getTicket: async () => {
          if (firstTicket) {
            const ticket = firstTicket
            firstTicket = null
            return ticket
          }
          try {
            const next = await getCollab().openRoom(projectId)
            if (next.together) return next.ticket
          } catch (error) {
            if (error instanceof ProjectStoreError && (error.code === "forbidden" || error.code === "not-found")) {
              throw new RoomAccessError(error.message)
            }
            throw error
          }
          throw new RoomAccessError("This project isn't being written together anymore.")
        },
      })
      const current: WritingRoom = { session, role: access.role, owner: access.owner }
      roomRef.current?.session.destroy()
      roomRef.current = current
      const updateScribe = () => setScribe(session.isScribe())
      session.onStatus((next) => {
        setStatus(next)
        setStatusDetail(session.statusDetail)
        updateScribe()
      })
      session.onPeers((next) => {
        setPeers(next)
        updateScribe()
      })
      setRoom(current)
      setStatus(session.status)
      const project = await session.ready()
      updateScribe()
      return { project, role: access.role }
    },
    [],
  )

  useEffect(
    () => () => {
      roomRef.current?.session.destroy()
      roomRef.current = null
    },
    [],
  )

  return { room, status, statusDetail, peers, scribe, join }
}
