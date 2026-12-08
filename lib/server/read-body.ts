// Reading a request's body without trusting its size: a visitor can send any amount, with or without a
// Content-Length, so reading stops at the limit instead of holding the whole body first.

/** The body's bytes, or null once they pass `max` (the rest is never read). */
export async function readBytesUpTo(request: Request, max: number): Promise<Uint8Array | null> {
  if (Number(request.headers.get("content-length") ?? 0) > max) return null
  if (!request.body) return new Uint8Array()
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > max) {
      await reader.cancel().catch(() => undefined)
      return null
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks)
}

/** The body as text, or null once it passes `max` bytes. */
export async function readUpTo(request: Request, max: number): Promise<string | null> {
  const bytes = await readBytesUpTo(request, max)
  return bytes === null ? null : new TextDecoder().decode(bytes)
}

/** The body as a form (an upload), or null once it passes `max` bytes. Throws when it isn't a form. */
export async function readFormUpTo(request: Request, max: number): Promise<FormData | null> {
  const bytes = await readBytesUpTo(request, max)
  if (bytes === null) return null
  return new Response(Uint8Array.from(bytes), { headers: { "content-type": request.headers.get("content-type") ?? "" } }).formData()
}
