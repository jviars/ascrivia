// What GET /api/usage tells Settings → Usage (lib/server/usage-report.ts builds it). Plain data, so the
// server and the screen share the shapes. Nothing in it is secret: the Railway sign-in itself never
// leaves the server.

import type { HostingOverview, RailwayPages, RoughEstimate } from "./hosting"

/** Where the circle keeps images and books (lib/server/files.ts). */
export interface FileStorageView {
  // Where new files go.
  where: "bucket" | "database"
  // Where the bucket's details came from: the server's variables, or the bucket the circle made on Railway.
  source: "environment" | "railway" | null
  bucket: string | null
  // Why there's no bucket yet, in words for the owner.
  problem: string | null
}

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
  // Books they uploaded to read.
  books: number
  bookBytes: number
  // Their projects with every page and history, books and series.
  writingBytes: number
  // Writing, images and uploaded books.
  totalBytes: number
}

/** How much room the circle takes, measured by the app itself: its database, and its bucket when it has one. */
export interface StorageReport {
  // The whole database on disk.
  databaseBytes: number
  writingBytes: number
  // Images and uploaded books, wherever they're kept.
  imageBytes: number
  images: number
  bookBytes: number
  books: number
  // How much of that is in the bucket rather than the database.
  bucketBytes: number
  // Where they're kept; null where that couldn't be read.
  files: FileStorageView | null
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
