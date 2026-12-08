// Uploads an avatar, banner, moodboard image or cover for the signed-in writer. The community
// service checks the type and size.

import type { ImageKind } from "@/lib/community/api"
import { createLocalCommunityApi } from "@/lib/community/local-api"
import { toWireError } from "@/lib/cloud/remote-protocol"
import { getServerDb } from "@/lib/server/db"
import { readFormUpTo } from "@/lib/server/read-body"
import { identify } from "@/lib/server/supabase-admin"

const KINDS = new Set<ImageKind>(["avatar", "banner", "moodboard", "cover"])
const NO_STORE = { "cache-control": "no-store" }

export async function POST(request: Request) {
  const identity = await identify(request.headers.get("authorization")).catch(() => null)
  if (!identity) {
    return Response.json(
      { ok: false, error: { kind: "AuthError", code: "signed-out", message: "Sign in to add images." }, changed: [] },
      { status: 401, headers: NO_STORE },
    )
  }

  let form: FormData | null
  try {
    // An image is at most 3 MB (lib/community/local-api.ts); the form around it adds a little.
    form = await readFormUpTo(request, 4 * 1024 * 1024)
  } catch {
    return Response.json({ ok: false, error: { kind: "Error", code: "invalid", message: "That upload didn't arrive whole." }, changed: [] }, { status: 400, headers: NO_STORE })
  }
  if (!form) {
    return Response.json({ ok: false, error: { kind: "Error", code: "invalid", message: "That image is too large." }, changed: [] }, { status: 413, headers: NO_STORE })
  }
  const file = form.get("file")
  const kind = String(form.get("kind") ?? "") as ImageKind
  if (!(file instanceof Blob) || !KINDS.has(kind)) {
    return Response.json({ ok: false, error: { kind: "Error", code: "invalid", message: "Choose an image to upload." }, changed: [] }, { status: 400, headers: NO_STORE })
  }

  try {
    const db = getServerDb()
    const community = createLocalCommunityApi(db, () => identity.userId)
    const mediaId = await community.saveImage(file, { width: Number(form.get("width")) || 0, height: Number(form.get("height")) || 0 }, kind)
    return Response.json({ ok: true, value: mediaId, changed: Array.from(db.changed) }, { headers: NO_STORE })
  } catch (error) {
    const wire = toWireError(error)
    if (wire.kind === "Error") console.error("Ascrivia image upload failed:", error)
    return Response.json({ ok: false, error: wire, changed: [] }, { headers: NO_STORE })
  }
}
