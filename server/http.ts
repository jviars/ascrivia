// Node's requests and responses as the web's Request and Response, for the parts of the server written
// against the standard ones (the sign-in gateway), and back.

import type { IncomingMessage, ServerResponse } from "node:http"
import { Readable } from "node:stream"

export const pathOf = (url: string | undefined): string => {
  try {
    return new URL(url ?? "/", "http://local").pathname
  } catch {
    return "/"
  }
}

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value)

export function toWebRequest(request: IncomingMessage): Request {
  const proto = first(request.headers["x-forwarded-proto"])?.split(",")[0]?.trim() || "http"
  const url = new URL(request.url ?? "/", `${proto === "https" ? "https" : "http"}://${request.headers.host || "localhost"}`)
  const headers = new Headers()
  for (const [name, value] of Object.entries(request.headers)) {
    if (value === undefined) continue
    if (Array.isArray(value)) for (const item of value) headers.append(name, item)
    else headers.set(name, value)
  }
  const method = request.method ?? "GET"
  const hasBody = method !== "GET" && method !== "HEAD"
  return new Request(url, {
    method,
    headers,
    body: hasBody ? (Readable.toWeb(request) as ReadableStream<Uint8Array>) : undefined,
    ...(hasBody ? { duplex: "half" } : {}),
  } as RequestInit)
}

// Until the visitor's connection can take more, or is gone.
const drained = (res: ServerResponse) =>
  new Promise<void>((resolve) => {
    const done = () => {
      res.off("drain", done)
      res.off("close", done)
      resolve()
    }
    res.on("drain", done)
    res.on("close", done)
  })

export async function sendWebResponse(response: Response, res: ServerResponse): Promise<void> {
  const headers: Record<string, string | string[]> = {}
  response.headers.forEach((value, name) => {
    if (name !== "set-cookie") headers[name] = value
  })
  const cookies = response.headers.getSetCookie()
  if (cookies.length > 0) headers["set-cookie"] = cookies
  res.writeHead(response.status, headers)
  if (!response.body) {
    res.end()
    return
  }
  const reader = response.body.getReader()
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (!res.write(value)) await drained(res)
      if (res.destroyed) {
        await reader.cancel().catch(() => {})
        return
      }
    }
    res.end()
  } catch {
    // The service stopped mid-answer.
    res.destroy()
  }
}
