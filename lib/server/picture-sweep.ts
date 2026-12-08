// Pictures nobody kept. A picture is saved the moment a writer picks it (a cover in the Library or the
// publish dialog, an avatar, a banner, a moodboard image), so one they then cancel stays behind, counted
// against their images and the circle's storage. The housekeeping (app/api/maintenance/tick) looks at each
// picture once it's a week old, and deletes it, bytes and all, if no record in the circle mentions its id.
//
// "Mentions" is read off every record, as text, rather than off a list of fields, so nothing that holds a
// picture can be missed: a profile's avatar, banner and moodboard, a project's or a published book's cover,
// an upload's cover, a group's picture, a picture in a chapter or a snapshot, a book kept for a while after
// it was unpublished, an account waiting to be deleted. Where a field might hold one, it counts.
//
// Each picture is looked at once: `checkedThrough` (in "meta") is the newest upload already looked at.
// shortcut: a picture in use when it was looked at stays even if it's let go later (an avatar replaced);
// sweep those too if writers start running out of room.

import { CLOUD_COLLECTIONS, QUERY_LIMIT, type CloudDb, type CloudRecord } from "../cloud/local-db"
import type { MediaRecord } from "../community/types"

// Long enough that nobody is still in the middle of choosing it, or offline with it unsaved.
export const UNUSED_FOR_MS = 7 * 24 * 60 * 60 * 1000
// Uploads looked at in one run; the rest wait for the next.
const BATCH = 200
const MARK_ID = "picture-sweep"
const PICTURE_ID = /img_[A-Za-z0-9]+/g

interface SweepMark extends CloudRecord {
  checkedThrough: string
}

/** Every picture id mentioned anywhere in the circle's records, read a page at a time. */
export async function picturesMentioned(db: CloudDb): Promise<Set<string>> {
  const found = new Set<string>()
  for (const collection of CLOUD_COLLECTIONS) {
    if (collection === "media") continue
    let after: string | null = null
    for (;;) {
      const page: CloudRecord[] = await db.query<CloudRecord>(collection, {
        where: after === null ? {} : { id: { gt: after } },
        orderBy: { field: "id" },
        limit: QUERY_LIMIT,
      })
      for (const record of page) for (const id of JSON.stringify(record).match(PICTURE_ID) ?? []) found.add(id)
      if (page.length < QUERY_LIMIT) break
      after = page[page.length - 1].id
    }
  }
  return found
}

// A mention that runs on past the id ("img_abc" in "img_abcd") still counts: keeping a picture by mistake
// costs a little room, deleting one by mistake loses it.
const mentions = (found: Set<string>, id: string) => found.has(id) || [...found].some((other) => other.startsWith(id))

/** Deletes the week-old pictures nothing mentions, a batch at a time. Returns what it looked at and deleted. */
export async function sweepUnusedPictures(db: CloudDb, now = new Date()): Promise<{ checked: number; deleted: string[] }> {
  const mark = await db.get<SweepMark>("meta", MARK_ID)
  const olderThan = new Date(now.getTime() - UNUSED_FOR_MS).toISOString()
  // Every upload in order, books too, so the mark moves past them; only pictures are candidates.
  const page = await db.query<MediaRecord>("media", {
    where: { createdAt: mark ? { gt: mark.checkedThrough, lt: olderThan } : { lt: olderThan } },
    orderBy: { field: "createdAt" },
    limit: BATCH,
  })
  if (page.length === 0) return { checked: 0, deleted: [] }
  const pictures = page.filter((media) => media.id.startsWith("img_") && typeof media.mime === "string" && media.mime.startsWith("image/"))
  let unused = pictures
  // Read twice before deleting anything, so a record moving between collections as it's read (a book
  // unpublished just as the sweep passes) can't hide the picture it holds.
  for (let pass = 0; pass < 2 && unused.length > 0; pass += 1) {
    const found = await picturesMentioned(db)
    unused = unused.filter((media) => !mentions(found, media.id))
  }
  for (const media of unused) await db.delete("media", media.id)
  await db.put<SweepMark>("meta", { id: MARK_ID, checkedThrough: page[page.length - 1].createdAt })
  return { checked: pictures.length, deleted: unused.map((media) => media.id) }
}
