// A book on the signed-in writer's shelf, the file as they uploaded it: a PDF to show, or either to keep.
// Only theirs.

import { bookPart } from "../part"

export const dynamic = "force-dynamic"

export const GET = (request: Request, context: { params: Promise<{ id: string }> }) => bookPart(request, context, "file")
