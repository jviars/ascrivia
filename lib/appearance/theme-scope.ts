// Where a writer's appearance choices apply.
//
// Like Slack, Discord, Linear, and GitHub, Ascrivia treats a chosen theme as a preference for the
// signed-in app. The pages people see before they're signed in (opening the circle, signing in,
// setting up, joining, choosing a new password and About) wear Ascrivia's own look: light cream,
// whatever the device's light or dark setting and whatever theme the writer picked, so they never
// change from one visit to the next.
//
// The writing room's extras (atmosphere, companion, typing sounds) belong to the editor.
//
// The patterns are plain strings so the boot script in theme-boot.ts can use the same ones.

export const BRAND_PAGE_PATTERN = "^/(?:(?:login|signup|setup|join|invite|reset-password|about)(?:/.*)?)?$"
export const WRITING_ROOM_PATTERN = "^/write(?:/|$)"

const brandPages = new RegExp(BRAND_PAGE_PATTERN)
const writingRoom = new RegExp(WRITING_ROOM_PATTERN)

export const usesBrandLook = (pathname: string): boolean => brandPages.test(pathname)

export const isWritingRoom = (pathname: string): boolean => writingRoom.test(pathname)
