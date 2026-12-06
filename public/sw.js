// Ascrivia's service worker. It does one thing: shows the notifications the phone and browser notifications app sends,
// and opens the right page when one is tapped. It keeps no files and no copy of anything, and does nothing at all
// for a writer who never turned notifications on (it is only added when they do).
//
// A message is JSON: { title, body, url, tag }. `url` is a path on this circle's own site.

self.addEventListener("install", () => {
  // A new version takes over at once; there is nothing in it to wait for.
  self.skipWaiting()
})

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim())
})

self.addEventListener("push", (event) => {
  let message = {}
  try {
    message = event.data ? event.data.json() : {}
  } catch {
    message = { body: event.data ? event.data.text() : "" }
  }
  const title = typeof message.title === "string" && message.title ? message.title : "Ascrivia"
  // Every push must show something: iPhones and Safari stop delivering to a site that sends one without.
  event.waitUntil(
    self.registration.showNotification(title, {
      body: typeof message.body === "string" ? message.body : "",
      icon: "/icon-192.png",
      badge: "/icon-192.png",
      tag: typeof message.tag === "string" ? message.tag : undefined,
      data: { url: typeof message.url === "string" ? message.url : "/" },
    }),
  )
})

self.addEventListener("notificationclick", (event) => {
  event.notification.close()
  // Only pages on this circle's own address, whatever the message said.
  let target = self.location.origin + "/"
  try {
    const wanted = new URL(event.notification.data && event.notification.data.url ? event.notification.data.url : "/", self.location.origin)
    if (wanted.origin === self.location.origin) target = wanted.href
  } catch {
    // Left at the home page.
  }
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
      for (const window of windows) {
        if (window.url === target && "focus" in window) return window.focus()
      }
      // An open Ascrivia window is taken there, rather than opening a second one.
      for (const window of windows) {
        if ("navigate" in window && "focus" in window) return window.navigate(target).then((moved) => (moved || window).focus())
      }
      return self.clients.openWindow(target)
    }),
  )
})
