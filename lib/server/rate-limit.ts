// A sliding window kept in this server's memory: at most `max` hits per key in `windowMs`. A circle
// runs one server, so this is the whole count, and it starts over when the server restarts.

export function slidingWindow(max: number, windowMs: number) {
  const recent = new Map<string, number[]>()
  // True when this hit is one too many; only hits that are let through are counted.
  return (key: string, now = Date.now()): boolean => {
    const times = (recent.get(key) ?? []).filter((time) => now - time < windowMs)
    if (recent.size > 5000) {
      for (const [other, stamps] of recent) if (!stamps.some((time) => now - time < windowMs)) recent.delete(other)
      // Still too many (a burst of made-up keys): the oldest go, so memory stays bounded.
      for (const other of recent.keys()) {
        if (recent.size <= 5000) break
        recent.delete(other)
      }
    }
    if (times.length >= max) {
      recent.set(key, times)
      return true
    }
    recent.set(key, [...times, now])
    return false
  }
}

// The visitor's address as server.ts passed it on (it sets X-Real-IP itself, from what the proxy in
// front said), for rate limits only. Never stored.
export const visitorAddress = (request: Request) => request.headers.get("x-real-ip") || "unknown"
