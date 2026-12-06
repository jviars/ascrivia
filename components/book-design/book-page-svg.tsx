"use client"

// One typeset book page (lib/book-typeset.ts) drawn as SVG, in the same font the PDF embeds, so the
// design preview shows what the PDF will print. PDF measures y up from the foot of the page; SVG
// measures it down from the top.

import { memo } from "react"
import { ORNAMENT_BOX, ORNAMENT_SHAPES } from "@/lib/book-ornaments"
import { isBoldFace, isItalicFace, type BookPage } from "@/lib/book-typeset"
import type { PdfPageSpec } from "@/lib/pdf-layout"
import { cn } from "@/lib/utils"

// Declared in globals.css from the PDF's own font files.
const FONT = '"Ascrivia PDF Serif", Georgia, serif'
const INK = "#1c1c1c"

export const BookPageSvg = memo(function BookPageSvg({ page, spec, className, label }: { page: BookPage | null; spec: PdfPageSpec; className?: string; label?: string }) {
  const { width, height } = spec
  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={label ?? (page ? `Page ${page.number}` : "No page")}
      className={cn("block h-auto w-full bg-[#fdfbf6] shadow-[0_1px_2px_rgb(40_25_10/0.12),0_12px_28px_-18px_rgb(40_25_10/0.55)]", className)}
    >
      {page?.ops.map((op, index) => {
        if (op.kind === "text") {
          return (
            <text
              key={index}
              x={op.x}
              y={height - op.y}
              fontFamily={FONT}
              fontSize={op.size}
              fontWeight={isBoldFace(op.font) ? 700 : 400}
              fontStyle={isItalicFace(op.font) ? "italic" : "normal"}
              fill={INK}
              xmlSpace="preserve"
            >
              {op.text}
            </text>
          )
        }
        if (op.kind === "rule") {
          return <line key={index} x1={op.x1} x2={op.x2} y1={height - op.y} y2={height - op.y} stroke={INK} strokeWidth={op.thickness} />
        }
        const scale = op.height / ORNAMENT_BOX.height
        const x = op.cx - (ORNAMENT_BOX.width * scale) / 2
        const y = height - op.cy - (ORNAMENT_BOX.height * scale) / 2
        return (
          <g key={index} transform={`translate(${x} ${y}) scale(${scale})`}>
            {ORNAMENT_SHAPES[op.ornament].map((shape, shapeIndex) =>
              shape.fill ? (
                <path key={shapeIndex} d={shape.d} fill={INK} />
              ) : (
                <path key={shapeIndex} d={shape.d} fill="none" stroke={INK} strokeWidth={shape.stroke ?? 1} strokeLinecap="round" strokeLinejoin="round" />
              ),
            )}
          </g>
        )
      })}
    </svg>
  )
})
