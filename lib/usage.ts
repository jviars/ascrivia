// What GET /api/usage tells Settings → Usage (lib/server/usage-report.ts builds it). Plain data, so the
// server and the screen share the shapes. Nothing in it is secret: the Railway sign-in itself never
// leaves the server.

import type { HostingOverview, RailwayPages, RoughEstimate } from "./hosting"

export type UsagePlatform = "railway" | "compose" | "server"

/** The circle's connection to its Railway project, as the owner needs to see it. */
export interface RailwayConnection {
  // connected: working. lost: it worked, and Railway stopped accepting it (the owner connects again).
  state: "not-connected" | "connected" | "lost"
  method: "oauth" | "token" | null
  projectName: string | null
  // Why it isn't connected or was lost, in words for the owner.
  error: string | null
  // Railway turned down the circle's sign-in registration, so only a project token is offered.
  oauthRefused: boolean
}

/** One writer's share of the circle's room. Bytes are what the database keeps for their writing and pictures. */
export interface MemberShare {
  userId: string
  displayName: string
  handle: string
  // Projects not in the trash.
  projects: number
  words: number
  images: number
  imageBytes: number
  // Their projects with every page and history, books and series.
  writingBytes: number
  // Writing and images.
  totalBytes: number
}

/** How much room the circle takes in its database, measured by the app itself. */
export interface StorageReport {
  // The whole database on disk.
  databaseBytes: number
  writingBytes: number
  imageBytes: number
  images: number
  // What writing rooms keep between sessions; null where the server keeps them nowhere but memory.
  roomBytes: number | null
  // Sign-ins, the circle's board and settings, indexes and Postgres's own bookkeeping.
  otherBytes: number
}

export interface UsageReport {
  checkedAt: string
  platform: UsagePlatform
  circle: {
    name: string
    // The owner's note on how friends can chip in, if they wrote one.
    chipIn: string | null
    // People in the circle, for "split between N writers".
    writers: number
    // The owner's name, for "Ask Mara to connect Railway".
    owner: string | null
  }
  // Who's asking: only the owner connects Railway; the owner and co-owners see everyone's share.
  role: "owner" | "admin" | null
  // Null off Railway.
  railway: RailwayConnection | null
  // Railway's numbers, when connected and Railway answered.
  hosting: HostingOverview | null
  // Why there are none just now (Railway didn't answer), in words for the screen. Null otherwise.
  hostingProblem: string | null
  // A rough monthly figure from what the app can measure, for a circle on Railway that hasn't connected it.
  estimate: RoughEstimate | null
  // Railway's own pages, for the things Ascrivia can't do for the owner.
  pages: RailwayPages | null
  // Null when the database couldn't be measured just now.
  storage: StorageReport | null
  // The app's own memory right now.
  app: { memoryBytes: number }
  you: MemberShare
  // Everyone's share, for the owner and co-owners; null for everyone else.
  members: MemberShare[] | null
}
