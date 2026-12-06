// Images writers upload: avatars, banners, moodboards, covers and group pictures.

import type { CloudDb } from "../cloud/local-db"
import type { MediaRecord } from "./types"

// Who owns an image, read without its bytes: on the server the record is a row and the bytes are in a
// table of their own (lib/cloud/postgres-db.ts), so checking an owner never reads the picture.
export const mediaOwnerOf = async (db: CloudDb, mediaId: unknown): Promise<string | null> => {
  if (typeof mediaId !== "string" || !mediaId) return null
  const [media] = await db.query<MediaRecord>("media", { where: { id: mediaId }, limit: 1 })
  return media?.ownerId ?? null
}
