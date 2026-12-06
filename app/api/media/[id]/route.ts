// One stored image. Image ids are long and random, and only reach people allowed to see the
// profile or book that uses them, so the id is the permission. An <img> can't send a sign-in, so this
// is the one read from the circle that doesn't ask for one.

import { createLocalCommunityApi } from "@/lib/community/local-api"
import { getServerDb } from "@/lib/server/db"

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!/^img_[a-z0-9]+$/i.test(id)) return new Response("Not found", { status: 404 })
  try {
    const community = createLocalCommunityApi(getServerDb(), () => null)
    const blob = await community.getImage(id)
    if (!blob) return new Response("Not found", { status: 404 })
    return new Response(blob, {
      headers: {
        "content-type": blob.type || "application/octet-stream",
        // An id always points at the same bytes. Private, so friends-only images stay out of shared caches.
        "cache-control": "private, max-age=31536000, immutable",
        "x-content-type-options": "nosniff",
      },
    })
  } catch (error) {
    console.error("Ascrivia image read failed:", error)
    return new Response("Unavailable", { status: 503 })
  }
}
