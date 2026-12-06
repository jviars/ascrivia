// Scene-break ornaments, drawn as vector shapes rather than font glyphs, so they look the same in the
// PDF (pdf-lib's drawSvgPath), in the design preview (SVG) and in an EPUB (an SVG file), whatever
// fonts a reader has. Each is drawn in a box ORNAMENT_BOX wide and tall, y pointing down, and scaled.

import type { OrnamentId } from "./book-design"

export const ORNAMENT_BOX = { width: 120, height: 24 } as const

export interface OrnamentShape {
  d: string
  // Filled with ink, or drawn as a line this wide (in box units).
  fill: boolean
  stroke?: number
}

// A dot as four curves (PDF paths have no circles).
const dot = (cx: number, cy: number, r: number) => {
  const k = r * 0.5523
  return `M${cx - r} ${cy} C${cx - r} ${cy - k} ${cx - k} ${cy - r} ${cx} ${cy - r} C${cx + k} ${cy - r} ${cx + r} ${cy - k} ${cx + r} ${cy} C${cx + r} ${cy + k} ${cx + k} ${cy + r} ${cx} ${cy + r} C${cx - k} ${cy + r} ${cx - r} ${cy + k} ${cx - r} ${cy} Z`
}

const diamond = (cx: number, cy: number, r: number) => `M${cx - r} ${cy} L${cx} ${cy - r} L${cx + r} ${cy} L${cx} ${cy + r} Z`

// A six-pointed asterisk as three crossed strokes.
const star = (cx: number, cy: number, r: number) =>
  [0, 60, 120]
    .map((angle) => {
      const rad = (angle * Math.PI) / 180
      const dx = Math.sin(rad) * r
      const dy = Math.cos(rad) * r
      return `M${(cx - dx).toFixed(2)} ${(cy - dy).toFixed(2)} L${(cx + dx).toFixed(2)} ${(cy + dy).toFixed(2)}`
    })
    .join(" ")

export const ORNAMENT_SHAPES: Record<Exclude<OrnamentId, "space">, OrnamentShape[]> = {
  // Two leaves either side of a dot, each ending in a curl.
  fleuron: [
    { d: dot(60, 12, 2.6), fill: true },
    { d: "M55 12 C49 5.5 40 5 31 9.5 C38 10 44 12 55 12 Z M55 12 C49 18.5 40 19 31 14.5 C38 14 44 12 55 12 Z", fill: true },
    { d: "M65 12 C71 5.5 80 5 89 9.5 C82 10 76 12 65 12 Z M65 12 C71 18.5 80 19 89 14.5 C82 14 76 12 65 12 Z", fill: true },
    { d: "M31 12 C24 12 19 9 21 5.5 C22.5 3.5 26 4.5 25 7", fill: false, stroke: 1.1 },
    { d: "M89 12 C96 12 101 15 99 18.5 C97.5 20.5 94 19.5 95 17", fill: false, stroke: 1.1 },
  ],
  asterisks: [
    { d: star(40, 12, 4.2), fill: false, stroke: 1.3 },
    { d: star(60, 12, 4.2), fill: false, stroke: 1.3 },
    { d: star(80, 12, 4.2), fill: false, stroke: 1.3 },
  ],
  // ⁂: two asterisks below, one above.
  dinkus: [
    { d: star(60, 7, 3.6), fill: false, stroke: 1.2 },
    { d: star(53, 17, 3.6), fill: false, stroke: 1.2 },
    { d: star(67, 17, 3.6), fill: false, stroke: 1.2 },
  ],
  diamond: [
    { d: diamond(46, 12, 3), fill: true },
    { d: diamond(60, 12, 4.4), fill: true },
    { d: diamond(74, 12, 3), fill: true },
  ],
  rule: [{ d: "M42 12 L78 12", fill: false, stroke: 1 }],
}

// The ornament as an SVG document, for an EPUB.
export const ornamentSvg = (id: OrnamentId, color = "#222222"): string | null => {
  if (id === "space") return null
  const shapes = ORNAMENT_SHAPES[id]
  const paths = shapes
    .map((shape) =>
      shape.fill
        ? `<path d="${shape.d}" fill="${color}"/>`
        : `<path d="${shape.d}" fill="none" stroke="${color}" stroke-width="${shape.stroke ?? 1}" stroke-linecap="round" stroke-linejoin="round"/>`,
    )
    .join("")
  return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${ORNAMENT_BOX.width} ${ORNAMENT_BOX.height}" width="${ORNAMENT_BOX.width}" height="${ORNAMENT_BOX.height}">${paths}</svg>`
}
