import type { MetadataRoute } from "next"
import { APP_NAME } from "@/lib/brand"

// What a phone or computer needs to add Ascrivia to its Home Screen or dock as an app. An iPhone only allows
// notifications (the phone and browser notifications app) from a site added this way. The colors are Lamplight's
// linen, so the window blends in; the circle's own name is on the page, not here, because this file is the same
// for every circle.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: APP_NAME,
    short_name: APP_NAME,
    description: "A writing and reading app that a circle of friends runs for themselves.",
    id: "/",
    start_url: "/home",
    scope: "/",
    display: "standalone",
    background_color: "#f4efe6",
    theme_color: "#f4efe6",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
  }
}
