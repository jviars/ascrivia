// The year-in-writing card: one picture, sized for sharing (1080 × 1350), drawn as SVG so the page can
// show it and turn it into a PNG to download or share. It uses fonts every device has, since an SVG
// drawn as an image can't load the site's own. Its corner names where it was written: the circle,
// or Ascrivia when there isn't a name to show.

import { MONTH_NAMES, type YearInReview } from "./year-review"

export const CARD_SIZE = { width: 1080, height: 1350 } as const

const PAPER = "#efe4d2"
const INK = "#2b1d14"
const MUTED = "#7a6250"
const ACCENT = "#9c4616"
const SPINE = "#33463a"

const SERIF = "Georgia, 'Iowan Old Style', 'Times New Roman', serif"
const SANS = "-apple-system, 'Segoe UI', Helvetica, Arial, sans-serif"

const escape = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")

const compact = (value: number) => (value >= 1_000_000 ? `${(value / 1_000_000).toFixed(value >= 10_000_000 ? 0 : 1)}M` : value.toLocaleString("en-US"))

export function yearCardSvg(review: YearInReview, writer: { name: string; handle: string } | null, place = "Ascrivia"): string {
  const { width, height } = CARD_SIZE
  const title = writer?.name ? `${writer.name}’s year in writing` : "A year in writing"
  const titleSize = title.length > 30 ? 56 : 68
  const figures: [string, string][] = [
    [review.days.toLocaleString("en-US"), review.days === 1 ? "day of writing" : "days of writing"],
    [review.longestStreak.days.toLocaleString("en-US"), review.longestStreak.days === 1 ? "day, longest run" : "days, longest run"],
    [review.bestMonth ? MONTH_NAMES[review.bestMonth.month] : "—", "best month"],
    [review.keepsakeCount.toLocaleString("en-US"), review.keepsakeCount === 1 ? "keepsake earned" : "keepsakes earned"],
  ]
  const max = Math.max(1, ...review.months)
  const chartLeft = 96
  const chartWidth = width - 192
  const barGap = 14
  const barWidth = (chartWidth - barGap * 11) / 12
  const chartBottom = 1180
  const chartHeight = 120
  const bars = review.months
    .map((words, index) => {
      const barHeight = words > 0 ? Math.max(6, (words / max) * chartHeight) : 3
      const x = chartLeft + index * (barWidth + barGap)
      const best = review.bestMonth?.month === index && words > 0
      return `<rect x="${x.toFixed(1)}" y="${(chartBottom - barHeight).toFixed(1)}" width="${barWidth.toFixed(1)}" height="${barHeight.toFixed(1)}" rx="5" fill="${best ? ACCENT : SPINE}" opacity="${words > 0 ? (best ? 1 : 0.78) : 0.18}"/>
<text x="${(x + barWidth / 2).toFixed(1)}" y="${chartBottom + 34}" text-anchor="middle" font-family="${SANS}" font-size="22" fill="${MUTED}">${MONTH_NAMES[index][0]}</text>`
    })
    .join("\n")

  const grid = figures
    .map(([value, label], index) => {
      const x = 96 + (index % 2) * 452
      const y = 790 + Math.floor(index / 2) * 150
      return `<text x="${x}" y="${y}" font-family="${SERIF}" font-size="66" fill="${INK}">${escape(value)}</text>
<text x="${x}" y="${y + 42}" font-family="${SANS}" font-size="26" fill="${MUTED}">${escape(label)}</text>`
    })
    .join("\n")

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
<rect width="${width}" height="${height}" fill="${PAPER}"/>
<rect x="0" y="0" width="28" height="${height}" fill="${SPINE}"/>
<rect x="28" y="0" width="6" height="${height}" fill="${ACCENT}" opacity="0.85"/>
<text x="96" y="150" font-family="${SANS}" font-size="26" font-weight="600" letter-spacing="6" fill="${ACCENT}">ASCRIVIA · ${review.year}</text>
<text x="96" y="240" font-family="${SERIF}" font-size="${titleSize}" fill="${INK}">${escape(title)}</text>
<text x="96" y="500" font-family="${SERIF}" font-size="${review.words >= 1_000_000 ? 170 : 190}" fill="${INK}">${escape(compact(review.words))}</text>
<text x="100" y="568" font-family="${SANS}" font-size="34" fill="${MUTED}">${review.words === 1 ? "word written" : "words written"}${review.booksPublished > 0 ? ` · ${review.booksPublished} ${review.booksPublished === 1 ? "book" : "books"} published` : ""}</text>
<line x1="96" y1="660" x2="${width - 96}" y2="660" stroke="${INK}" stroke-opacity="0.15" stroke-width="2"/>
${grid}
${bars}
<text x="96" y="${height - 70}" font-family="${SANS}" font-size="24" fill="${MUTED}">${writer?.handle ? `@${escape(writer.handle)} · ` : ""}Written in Ascrivia</text>
<text x="${width - 96}" y="${height - 70}" text-anchor="end" font-family="${SANS}" font-size="24" font-weight="600" fill="${INK}">${escape(place)}</text>
</svg>`
}

export const svgDataUrl = (svg: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`

// The card as a PNG, drawn in the browser.
export const yearCardPng = (svg: string): Promise<Blob> =>
  new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => {
      const canvas = document.createElement("canvas")
      canvas.width = CARD_SIZE.width
      canvas.height = CARD_SIZE.height
      const context = canvas.getContext("2d")
      if (!context) {
        reject(new Error("This browser can't draw the card."))
        return
      }
      context.drawImage(image, 0, 0)
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("This browser can't save the card."))), "image/png")
    }
    image.onerror = () => reject(new Error("The card couldn't be drawn."))
    image.src = svgDataUrl(svg)
  })
