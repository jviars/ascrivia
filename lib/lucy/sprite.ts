// Lucy, Ascrivia's cat: an orange tabby with a pen-nib tag on a bookcloth collar, drawn on a 32 × 32 grid.
// Each pose is rows of letters, one per pixel, turned into one SVG path per color, so she stays crisp at
// any whole-number size. Rows written with "|" are halves (or groups of four) for reading; halves are
// mirrored into the full width so she stays symmetrical.

// "walk" trots to the left with her face turned to the writer, in four frames.
export type LucyPose = "sit" | "happy" | "sleep" | "peek" | "head" | "carry" | "walk"
// What Lucy carries: a letter for notifications, a keepsake medal.
export type LucyItem = "letter" | "keepsake"
export const WALK_FRAMES = 4

export interface LucyPath {
  // The palette letter it was drawn from; unique within a drawing.
  key: string
  fill: string
  d: string
  // The "Zz" over a nap and a delighted cat's sparkles move on their own.
  layer: "body" | "zz" | "sparkle"
}

export interface LucyDrawing {
  width: number
  height: number
  // Where the middle of her face is, in sprite pixels from the left, so poses can line up as she
  // turns. Every standing pose has two rows under her feet (a shadow and a gap).
  anchor: number
  paths: LucyPath[]
}

// o line, f fur, s shade, t stripe, c cream, d cream shade, p nose, b blush, e eye, u pupil, w light,
// g/G collar, y/Y nib tag and medal, h shadow, q paper, l paper line, r/R terracotta, z Zz,
// k/j sparkle.
const COLORS: Record<string, string> = {
  o: "#3A2A20",
  f: "#EDA463",
  s: "#D07F45",
  t: "#BC6532",
  c: "#FDF0DC",
  d: "#EDD3B1",
  p: "#EE9C92",
  b: "#F2958A",
  e: "#2A211B",
  u: "#2A211B",
  w: "#FFFCF6",
  g: "#2F5D52",
  G: "#21453C",
  y: "#E8B04A",
  Y: "#B57E22",
  h: "rgba(60, 40, 20, 0.16)",
  q: "#FFFCF6",
  l: "#DCCDB4",
  r: "#B9482A",
  R: "#8E3520",
  z: "#A08B76",
  k: "#E8B04A",
  j: "#FFF6DF",
}

const LAYERS: Record<string, LucyPath["layer"]> = { z: "zz", k: "sparkle", j: "sparkle" }

const strip = (row: string) => row.replace(/\|/g, "")
const mirror = (rows: string[]) =>
  rows.map((row) => {
    const half = strip(row)
    return half + half.split("").reverse().join("")
  })
const full = (rows: string[]) => rows.map(strip)

// Rows 0–17.
const HEAD = mirror([
  "....|....|....|....",
  "....|....|....|....",
  "....|...o|o...|....",
  "....|..of|fo..|....",
  "....|.ofp|pfo.|....",
  "....|offp|ppfo|oooo",
  "...o|ffff|ffff|tfft",
  "...o|ffff|ffff|ffft",
  "...o|ffff|ffff|ffff",
  "...o|ttff|feef|ffff",
  "...o|ffff|ewue|ffff",
  "...o|ttff|eeue|ffff",
  "...o|ffff|feef|cccp",
  "...o|ffbb|bffc|coco",
  "...o|ffff|ffcc|ccoc",
  "...o|ffff|fccc|cccc",
  "....|osss|sscc|cccc",
  "....|.ooo|oooo|oooo",
])

// Rows 18–31.
const BODY = mirror([
  "....|...o|Gggg|gggg",
  "....|...o|sfff|ccyy",
  "....|..os|ffff|cccY",
  "....|..os|fttf|cccc",
  "....|..os|ffff|fccc",
  "....|..os|fttf|fccc",
  "....|..os|ffff|ffcc",
  "....|..os|ffff|ffff",
  "....|..os|foff|fffo",
  "....|..os|socc|ccco",
  "....|..os|socd|cdco",
  "....|...o|oooo|oooo",
  "....|.hhh|hhhh|hhhh",
  "....|....|....|....",
])

// Rows 21–30, curling up beside her.
const TAIL = full([
  "....|....|....|....|....|....|....|oo..",
  "....|....|....|....|....|....|...o|cco.",
  "....|....|....|....|....|....|...o|ffo.",
  "....|....|....|....|....|....|...o|tto.",
  "....|....|....|....|....|....|...o|ffo.",
  "....|....|....|....|....|....|...o|tto.",
  "....|....|....|....|....|....|..of|ffo.",
  "....|....|....|....|....|....|..ff|fso.",
  "....|....|....|....|....|....|.ooo|oo..",
  "....|....|....|....|....|....|...h|hh..",
])

// Eyes, rows 9–12 of the head.
const BLINK = mirror(["....|....|ffff|....", "....|....|ffff|....", "....|....|uuuu|....", "....|....|ffff|...."])
const HAPPY = mirror(["....|....|ffff|....", "....|....|fuuf|....", "....|....|uffu|....", "....|....|ffff|...."])
const SLEEPY = mirror(["....|....|ffff|....", "....|....|ffff|....", "....|....|uffu|....", "....|....|fuuf|...."])

// A 40-wide nap: her body as a loaf (rows 15–26) on an open book (rows 26–33).
const LOAF = mirror([
  "....|.ooo|oooo|oooo|oooo",
  "....|offf|ffff|ffff|ffff",
  "...o|sfff|ffff|ffff|ffff",
  "...o|stff|ffff|ffff|ffff",
  "...o|sfff|ffff|ffff|ffff",
  "...o|stff|ffff|ffff|ffff",
  "...o|sfff|ffff|ffff|ffff",
  "...o|sfff|fffo|cccc|offf",
  "...o|sfff|fffo|cdcd|offf",
  "...o|sfff|ffff|oooo|ffff",
  "....|osff|ffff|ffff|ffff",
  "....|.ooo|oooo|oooo|oooo",
])
const BOOK = mirror([
  ".ooo|oooo|oooo|oooo|oo..",
  ".oqq|qqqq|qqqq|qqqq|qooo",
  ".oqq|qqqq|qqqq|qqqq|qqqo",
  ".oll|llll|llll|llll|lllo",
  ".oqq|qqqq|qqqq|qqqq|qqqo",
  "orrr|rrrr|rrrr|rrrr|rrrr",
  ".ooo|oooo|oooo|oooo|oooo",
  "...h|hhhh|hhhh|hhhh|hhhh",
])

// Paws over the top of a page, for peeking.
const PAWS = mirror(["....|..oo|oo..|....", "....|.occ|cco.|....", "....|.ocd|cdo.|....", "....|..oo|oo..|...."])

// What she carries in her mouth, rows 13–19.
const ITEMS: Record<LucyItem, string[]> = {
  letter: full([
    "....|....|...o|oooo|oooo|o...|....|....",
    "....|....|...o|lqqq|qqql|o...|....|....",
    "....|....|...o|qlqq|qqlq|o...|....|....",
    "....|....|...o|qqlr|rlqq|o...|....|....",
    "....|....|...o|qqqr|rqqq|o...|....|....",
    "....|....|...o|qqqq|qqqq|o...|....|....",
    "....|....|...o|oooo|oooo|o...|....|....",
  ]),
  keepsake: full([
    "....|....|....|...r|r...|....|....|....",
    "....|....|....|...r|r...|....|....|....",
    "....|....|....|..oo|oo..|....|....|....",
    "....|....|....|.oyj|yyo.|....|....|....",
    "....|....|....|.oyy|yyo.|....|....|....",
    "....|....|....|.oyy|yYo.|....|....|....",
    "....|....|....|..oo|oo..|....|....|....",
  ]),
}

// Walking, 40 wide. Her body from the side (rows 11–21 here, drawn a row lower), the tail held up
// (rows 3–13), and legs: near ones in fur, far ones in shade.
const WALK_BODY = full([
  "....|....|....|....|....|...o|oooo|oooo|....|....",
  "....|....|....|....|....|.oof|ftff|tfff|oo..|....",
  "....|....|....|....|....|offf|ftff|tfft|ffo.|....",
  "....|....|....|....|...o|ffff|ffff|tfft|ffo.|....",
  "....|....|....|....|..of|ffff|ffff|ffff|ffo.|....",
  "....|...o|Gggg|gggg|ggff|fftf|fftf|fftf|ffo.|....",
  "....|...o|cccy|yyyc|cfff|fftf|fftf|fftf|ffo.|....",
  "....|...o|cccc|YYcc|ffff|ffff|ffff|ffff|ffo.|....",
  "....|....|occc|cccf|ffff|ffff|ffff|ffff|fo..|....",
  "....|....|.occ|ccss|ssss|ssss|ssss|ssss|o...|....",
  "....|....|..oo|oooo|oooo|oooo|oooo|oooo|....|....",
])
const WALK_TAIL = full([
  "....|....|....|....|....|....|....|....|...o|o...",
  "....|....|....|....|....|....|....|....|..oc|co..",
  "....|....|....|....|....|....|....|....|..oc|co..",
  "....|....|....|....|....|....|....|....|..of|fo..",
  "....|....|....|....|....|....|....|....|..ot|to..",
  "....|....|....|....|....|....|....|....|..of|fo..",
  "....|....|....|....|....|....|....|....|.off|o...",
  "....|....|....|....|....|....|....|....|.ott|o...",
  "....|....|....|....|....|....|....|....|offo|....",
  "....|....|....|....|....|....|....|....|.ffo|....",
  "....|....|....|....|....|....|....|....|..fo|....",
])
// Legs by their left column, near then far, front then back. In each stride pair one leg reaches
// forward while the other pushes back; between strides one pair lifts and her body bobs up.
const LEGS: { x: number; near: boolean; pair: 0 | 1 }[] = [
  { x: 15, near: false, pair: 1 },
  { x: 28, near: false, pair: 0 },
  { x: 11, near: true, pair: 0 },
  { x: 24, near: true, pair: 1 },
]
const STRIDES: { shift: [number, number]; lifted: 0 | 1 | null; bob: number }[] = [
  { shift: [-1, 1], lifted: null, bob: 0 },
  { shift: [0, 0], lifted: 1, bob: -1 },
  { shift: [1, -1], lifted: null, bob: 0 },
  { shift: [0, 0], lifted: 0, bob: -1 },
]

const SPARKS: [number, number, string][] = [
  [2, 2, "k"], [1, 3, "k"], [2, 3, "j"], [3, 3, "k"], [2, 4, "k"],
  [29, 1, "k"], [28, 2, "k"], [29, 2, "j"], [30, 2, "k"], [29, 3, "k"],
  [30, 9, "k"], [1, 11, "k"],
]
const ZZ: [number, number][] = [
  [30, 3], [31, 3], [32, 3], [31, 4], [30, 5], [31, 5], [32, 5],
  [34, 0], [35, 0], [36, 0], [37, 0], [36, 1], [35, 2], [34, 3], [35, 3], [36, 3], [37, 3],
]

type Grid = string[][]

const blank = (width: number, height: number): Grid => Array.from({ length: height }, () => new Array<string>(width).fill("."))

const paint = (grid: Grid, rows: string[], left: number, top: number) => {
  rows.forEach((row, index) => {
    const line = grid[top + index]
    if (!line) return
    for (let x = 0; x < row.length; x++) {
      const at = left + x
      if (row[x] !== "." && at >= 0 && at < line.length) line[at] = row[x]
    }
  })
}

const dot = (grid: Grid, x: number, y: number, color: string) => {
  if (grid[y] && x >= 0 && x < grid[y].length) grid[y][x] = color
}

const leg = (near: boolean, top: number, feet: number): string[] => {
  const fur = near ? "offo" : "osso"
  const paw = near ? "occo" : "oddo"
  return [...Array.from({ length: feet - top - 1 }, () => fur), paw, "oooo"]
}

// Facing left, carrying `item` (or nothing), at step `frame` of the trot.
function composeWalk(item: LucyItem | null, blinking: boolean, frame: number): Grid {
  const grid = blank(40, 29)
  const stride = STRIDES[((frame % WALK_FRAMES) + WALK_FRAMES) % WALK_FRAMES]
  const lift = 1 + stride.bob
  paint(grid, [".".repeat(8) + "h".repeat(26)], 0, 27)
  paint(grid, WALK_BODY, 0, 11 + lift)
  for (const { x, near, pair } of LEGS) {
    const top = 22 + stride.bob
    const feet = stride.lifted === pair ? 25 : 26
    paint(grid, leg(near, top, feet), x + stride.shift[pair], top)
  }
  paint(grid, WALK_TAIL, 0, 3 + lift)
  paint(grid, HEAD.slice(2), -2, lift)
  if (blinking) paint(grid, BLINK, -2, 7 + lift)
  if (item) paint(grid, ITEMS[item], -2, 11 + lift)
  return grid
}

function compose(pose: LucyPose, item: LucyItem, blinking: boolean): Grid {
  const eyes = pose === "happy" ? HAPPY : blinking ? BLINK : null
  if (pose === "sleep") {
    const grid = blank(40, 34)
    paint(grid, BOOK, 0, 26)
    paint(grid, LOAF, 0, 15)
    paint(grid, HEAD, 4, 4)
    paint(grid, SLEEPY, 4, 13)
    for (const [x, y] of ZZ) dot(grid, x, y, "z")
    return grid
  }
  if (pose === "peek") {
    const grid = blank(32, 17)
    paint(grid, HEAD.slice(2, 16), 0, 0)
    if (eyes) paint(grid, eyes, 0, 7)
    paint(grid, PAWS, 0, 13)
    return grid
  }
  if (pose === "head") {
    const grid = blank(32, 16)
    paint(grid, HEAD.slice(2, 18), 0, 0)
    if (eyes) paint(grid, eyes, 0, 7)
    return grid
  }
  const grid = blank(32, 32)
  paint(grid, HEAD, 0, 0)
  paint(grid, BODY, 0, 18)
  paint(grid, TAIL, 0, 21)
  if (eyes) paint(grid, eyes, 0, 9)
  if (pose === "happy") for (const [x, y, color] of SPARKS) dot(grid, x, y, color)
  if (pose === "carry") paint(grid, ITEMS[item], 0, 13)
  return grid
}

// Runs of one color along each row become rectangles in that color's path.
function trace(grid: Grid, anchor: number): LucyDrawing {
  const height = grid.length
  const width = grid[0]?.length ?? 0
  const byColor = new Map<string, string>()
  for (let y = 0; y < height; y++) {
    let x = 0
    while (x < width) {
      const color = grid[y][x]
      if (color === ".") {
        x++
        continue
      }
      let run = 1
      while (x + run < width && grid[y][x + run] === color) run++
      byColor.set(color, `${byColor.get(color) ?? ""}M${x} ${y}h${run}v1h-${run}z`)
      x += run
    }
  }
  const paths: LucyPath[] = []
  for (const [color, d] of byColor) paths.push({ key: color, fill: COLORS[color] ?? COLORS.o, d, layer: LAYERS[color] ?? "body" })
  return { width, height, anchor, paths }
}

const drawings = new Map<string, LucyDrawing>()

const remember = (key: string, draw: () => LucyDrawing): LucyDrawing => {
  let drawing = drawings.get(key)
  if (!drawing) {
    drawing = draw()
    drawings.set(key, drawing)
  }
  return drawing
}

// `item` is what she carries in "carry" and "walk"; a walk with item null carries nothing.
export function drawLucy(
  pose: LucyPose,
  options: { item?: LucyItem | null; blinking?: boolean; frame?: number } = {},
): LucyDrawing {
  const blinking = Boolean(options.blinking) && pose !== "sleep" && pose !== "happy"
  if (pose === "walk") {
    const item = options.item === undefined ? null : options.item
    const frame = (((options.frame ?? 0) % WALK_FRAMES) + WALK_FRAMES) % WALK_FRAMES
    return remember(`walk:${item ?? ""}:${frame}:${blinking ? 1 : 0}`, () => trace(composeWalk(item, blinking, frame), 14))
  }
  const item = options.item ?? "letter"
  return remember(`${pose}:${pose === "carry" ? item : ""}:${blinking ? 1 : 0}`, () =>
    trace(compose(pose, item, blinking), pose === "sleep" ? 20 : 16),
  )
}

// What she brought, set down on the floor: the item alone, with a shadow under it.
export function drawLucyItem(item: LucyItem): LucyDrawing {
  return remember(`item:${item}`, () => {
    const rows = ITEMS[item]
    const filled = rows.flatMap((row) => row.split("").flatMap((color, x) => (color === "." ? [] : [x])))
    const left = Math.min(...filled)
    const right = Math.max(...filled)
    const grid = blank(right - left + 1, rows.length + 1)
    paint(grid, rows, -left, 0)
    paint(grid, ["h".repeat(right - left + 1)], 0, rows.length)
    return trace(grid, (right - left + 1) / 2)
  })
}
