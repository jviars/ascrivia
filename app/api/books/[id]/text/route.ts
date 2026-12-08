// An EPUB on the signed-in writer's shelf, as the e-reader opens it. Only theirs.

import { bookPart } from "../part"

export const dynamic = "force-dynamic"

export const GET = (request: Request, context: { params: Promise<{ id: string }> }) => bookPart(request, context, "text")
