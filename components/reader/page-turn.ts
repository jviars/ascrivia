// A page turning in the readers (components/e-reader.tsx, picture-reader.tsx, pdf-reader.tsx), drawn over
// the page while it turns and taken away after, so the readers themselves only ever show a page.
//
// The page as it was is copied before the reader turns it, and the page it turns to after; the copies are
// laid over the reader. "curl" folds the page over as paper does: its far edge lifts and crosses the page
// along a fold that leans as it goes, showing the back of the sheet, with a shadow on the page beneath.
// "slide" moves one page out as the next comes in. A turn back plays a turn forward backwards, and in a
// book read right to left (manga) everything is drawn mirrored, so it turns the other way. On two pages
// side by side ("spread") the right page turns over the spine and its back is the next left page.

export type TurnStyle = "curl" | "slide"

export interface TurnOptions {
  // The reader: the turning page is drawn over it, under its bars.
  host: HTMLElement
  // The page as it shows now: copied before the turn and after.
  page: () => HTMLElement | null
  style: TurnStyle
  // To the next page; otherwise to the one before.
  forward: boolean
  rtl?: boolean
  spread?: boolean
  // Which corner a curl lifts first: the one the reader's finger is nearer.
  lead?: "top" | "bottom"
  // Turns the page in the reader, and has drawn it by the time it returns (React's flushSync).
  change: () => void
}

export interface PageTurn {
  /** How far it has turned: 0 is the page it was on, 1 the page it's turning to. */
  set(progress: number): void
  /** Turns the rest of the way to 0 or 1. */
  finish(to: 0 | 1, ms?: number): Promise<void>
  /** Takes the turning page away, leaving the reader's own. */
  dispose(): void
  readonly progress: number
  readonly disposed: boolean
}

const easeOut = (t: number) => 1 - (1 - t) ** 3
const easeInOut = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2)

/** A copy of a page that looks the same: a canvas's picture is drawn into its copy, which cloning leaves out. */
function copyOf(element: HTMLElement): HTMLElement {
  const clone = element.cloneNode(true) as HTMLElement
  const from = [element, ...Array.from(element.querySelectorAll("canvas"))].filter((node): node is HTMLCanvasElement => node instanceof HTMLCanvasElement)
  const to = [clone, ...Array.from(clone.querySelectorAll("canvas"))].filter((node): node is HTMLCanvasElement => node instanceof HTMLCanvasElement)
  from.forEach((canvas, index) => {
    try {
      if (canvas.width > 0 && canvas.height > 0) to[index]?.getContext("2d")?.drawImage(canvas, 0, 0)
    } catch {
      // A canvas that can't be read is left blank.
    }
  })
  for (const node of [clone, ...Array.from(clone.querySelectorAll("[id]"))]) node.removeAttribute("id")
  clone.removeAttribute("role")
  clone.removeAttribute("aria-label")
  // Where the page is, its copy fills the turning sheet whatever placed the page.
  Object.assign(clone.style, { position: "absolute", inset: "0px", margin: "0px", width: "100%", height: "100%" })
  return clone
}

const div = (className: string, parent: HTMLElement) => {
  const element = document.createElement("div")
  element.className = className
  parent.appendChild(element)
  return element
}

// The turning page has only its pictures to lose: very long chapters skip the faint words on a sheet's back.
const MAX_BACK_TEXT = 120_000

let active: PageTurn | null = null

/** Starts turning the page; nothing moves until `set` or `finish`. Any turn still going ends where it was going. */
export function startTurn(options: TurnOptions): PageTurn {
  active?.dispose()
  const { host, style, forward } = options
  const before = options.page()
  if (!before) {
    options.change()
    return { set() {}, finish: async () => {}, dispose() {}, progress: 1, disposed: true }
  }
  const hostBox = host.getBoundingClientRect()
  const box = before.getBoundingClientRect()
  const W = Math.max(1, box.width)
  const H = Math.max(1, box.height)
  const spread = Boolean(options.spread)

  const stage = div("reader-turn", host)
  stage.setAttribute("aria-hidden", "true")
  Object.assign(stage.style, { left: `${box.left - hostBox.left}px`, top: `${box.top - hostBox.top}px`, width: `${W}px`, height: `${H}px` })
  if (options.rtl) stage.style.transform = "scaleX(-1)"

  // A page laid over the reader: the wrapper is clipped and moved; inside, the copy (set right again in a
  // mirrored book, or mirrored on purpose for the back of a sheet).
  const sheet = (source: HTMLElement | null, mirror = false, className = "") => {
    const wrap = div(`reader-turn-page ${className}`, stage)
    if (!source) return wrap
    const inner = div("reader-turn-inner", wrap)
    if (Boolean(options.rtl) !== mirror) inner.style.transform = "scaleX(-1)"
    inner.appendChild(source.isConnected ? copyOf(source) : source)
    return wrap
  }

  const was = sheet(before)
  // The back of a curling sheet, when it's the page as it was (copied now, before the reader turns it): a
  // page turned forward, or on a spread the left page turned back. Very long chapters show bare paper.
  const curl = style === "curl"
  const backIsBefore = forward !== spread
  const backBefore = curl && backIsBefore && (spread || (before.textContent?.length ?? 0) <= MAX_BACK_TEXT) ? copyOf(before) : null
  options.change()
  const after = options.page() ?? before

  // In a turn back, the page it turns to is the one that turns over, coming back down.
  const turning = forward ? was : sheet(after)
  if (!forward) stage.insertBefore(was, turning)
  let render: (progress: number) => void

  if (style === "slide") {
    const coming = forward ? sheet(after) : turning
    const going = was
    const sign = forward ? -1 : 1
    going.classList.add("reader-turn-sliding")
    coming.classList.add("reader-turn-sliding")
    render = (progress) => {
      going.style.transform = `translate3d(${sign * progress * W}px, 0, 0)`
      coming.style.transform = `translate3d(${-sign * (1 - progress) * W}px, 0, 0)`
    }
  } else {
    // Beneath the turning page: the reader's own when turning forward, the page it was on when turning back.
    const shadow = div("reader-turn-shadow", stage)
    stage.insertBefore(shadow, turning)
    // The back of the sheet: the next left page on a spread; otherwise the paper, its words faint through it.
    const back = backIsBefore ? backBefore : spread || (after.textContent?.length ?? 0) <= MAX_BACK_TEXT ? after : null
    const flap = sheet(back, spread, spread ? "reader-turn-flap" : "reader-turn-flap reader-turn-back")
    const crease = div("reader-turn-crease", flap)
    // The shadow the lifted sheet's edge casts on the page it lies over.
    const edge = div("reader-turn-edge", stage)
    stage.insertBefore(edge, flap)
    const end = spread ? W / 2 : 0
    const lean = (options.lead === "top" ? -1 : 1) * H * 0.12

    render = (progress) => {
      const c = forward ? progress : 1 - progress
      const fold = W - c * (W - end)
      const tilt = Math.sin(Math.PI * c) * lean
      // The fold runs from (a, 0) at the top to (b, H) at the bottom.
      const a = fold + tilt / 2
      const b = fold - tilt / 2
      const far = 3 * W
      turning.style.clipPath = `polygon(${-far}px 0px, ${a}px 0px, ${b}px ${H}px, ${-far}px ${H}px)`
      flap.style.clipPath = `polygon(${a}px 0px, ${far}px 0px, ${far}px ${H}px, ${b}px ${H}px)`
      // Reflected across the fold.
      const angle = Math.atan2(H, b - a)
      const cos = Math.cos(2 * angle)
      const sin = Math.sin(2 * angle)
      const e = a * (1 - cos)
      const f = -a * sin
      flap.style.transform = `matrix(${cos}, ${sin}, ${sin}, ${-cos}, ${e}, ${f})`
      // Strips along the fold: the crease's light on the sheet's back, the shadow on the page beneath.
      const length = Math.hypot(b - a, H)
      const turn = `rotate(${-Math.atan2(b - a, H)}rad)`
      const lift = Math.sin(Math.PI * c)
      Object.assign(crease.style, { left: `${a}px`, height: `${length}px`, width: `${W * 1.5}px`, transform: turn })
      Object.assign(shadow.style, { left: `${a}px`, height: `${length}px`, width: `${16 + 70 * lift}px`, transform: turn, opacity: String(Math.min(1, lift * 1.6)) })
      // The sheet's far edge, where the fold has put it.
      const x1 = cos * W + e
      const y1 = sin * W + f
      const x2 = cos * W + sin * H + e
      const y2 = sin * W - cos * H + f
      Object.assign(edge.style, {
        left: `${x1}px`,
        top: `${y1}px`,
        height: `${Math.hypot(x2 - x1, y2 - y1)}px`,
        width: `${8 + 26 * lift}px`,
        transform: `rotate(${-Math.atan2(x2 - x1, y2 - y1)}rad) translateX(-100%)`,
        opacity: String(Math.min(1, lift * 2)),
      })
    }
  }

  let progress = 0
  let frame = 0
  let disposed = false
  const turn: PageTurn = {
    get disposed() {
      return disposed
    },
    get progress() {
      return progress
    },
    set(value) {
      if (disposed) return
      progress = Math.min(1, Math.max(0, value))
      render(progress)
    },
    finish(to, ms) {
      if (disposed) return Promise.resolve()
      const from = progress
      const duration = ms ?? (style === "slide" ? 300 : 520) * Math.max(0.35, Math.abs(to - from))
      const started = performance.now()
      // From a standstill (a tap), the curl starts slowly and settles; picked up mid-drag, it carries on.
      const ease = from === 0 || from === 1 ? easeInOut : easeOut
      cancelAnimationFrame(frame)
      return new Promise((resolve) => {
        const step = (now: number) => {
          if (disposed) return resolve()
          const t = Math.min(1, (now - started) / duration)
          turn.set(from + (to - from) * ease(t))
          if (t < 1) frame = requestAnimationFrame(step)
          else resolve()
        }
        frame = requestAnimationFrame(step)
      })
    },
    dispose() {
      if (disposed) return
      disposed = true
      cancelAnimationFrame(frame)
      stage.remove()
      if (active === turn) active = null
    },
  }
  active = turn
  render(0)
  return turn
}

/** Turns the page all the way, as a tap or a key does, then takes the turning page away. */
export async function turnPage(options: TurnOptions): Promise<void> {
  const turn = startTurn(options)
  await turn.finish(1)
  turn.dispose()
}
