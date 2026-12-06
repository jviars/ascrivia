import "server-only"

// Who is asking: the sign-in check every route makes. Access tokens are checked here against
// JWT_SECRET (lib/server/stack.ts), with no call to the sign-in service. The service's admin calls
// (making and closing sign-ins) go through getAuthAdmin in the same file.

import { isMemberMark } from "./circle-access"
import type { Identity } from "./cloud-dispatch"
import { verifyAccessToken } from "./stack"

const text = (value: unknown) => (typeof value === "string" && value.trim() ? value.trim() : null)

// The writer behind an "Authorization: Bearer <access token>" header, or null if the token is
// missing, expired, or not one the circle's sign-in service signed for a signed-in writer. Throws when
// the server has no JWT_SECRET to check with, so routes answer that the server isn't ready rather than
// signing writers out.
export async function identify(authorization: string | null): Promise<Identity | null> {
  const token = authorization?.match(/^Bearer\s+(.+)$/i)?.[1]
  if (!token) return null
  if (!process.env.JWT_SECRET) throw new Error("Ascrivia's server can't check sign-ins: JWT_SECRET is missing.")
  const claims = verifyAccessToken(token.trim())
  if (!claims) return null
  const metadata = claims.user_metadata ?? {}
  return { userId: claims.sub, displayName: text(metadata.display_name), handle: text(metadata.handle), provisioned: isMemberMark(claims.app_metadata) }
}
