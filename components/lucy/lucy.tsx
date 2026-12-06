"use client"

import { useEffect, useMemo, useState } from "react"
import { usePageVisible, usePrefersReducedMotion } from "@/components/appearance/use-environment"
import { WALK_FRAMES, drawLucy, drawLucyItem, type LucyDrawing, type LucyItem, type LucyPose } from "@/lib/lucy/sprite"
import { cn } from "@/lib/utils"

const FRAME_MS = 650
const WALK_FRAME_MS = 120
const BLINK_MS = 160
const SPARKLE_STEPS = [1, 0.6, 0.25, 0.6]

interface LucyProps {
  pose?: LucyPose
  // What she carries in "carry" and "walk". A walk with null carries nothing.
  item?: LucyItem | null
  // Walking poses face left as drawn; "right" mirrors her.
  facing?: "left" | "right"
  // Screen pixels per sprite pixel. Whole numbers keep her crisp.
  scale?: number
  // Blinks, steps, a bobbing "Zz" and twinkling sparkles. Always still for anyone who asks for less motion.
  animate?: boolean
  // Read out when she means something on her own; otherwise she's decoration beside text that says it.
  label?: string
  className?: string
}

function Sprite({ drawing, scale, mirrored, label, className, zzLift = 0, sparkle = 1 }: {
  drawing: LucyDrawing
  scale: number
  mirrored?: boolean
  label?: string
  className?: string
  zzLift?: number
  sparkle?: number
}) {
  return (
    <svg
      viewBox={`0 0 ${drawing.width} ${drawing.height}`}
      width={drawing.width * scale}
      height={drawing.height * scale}
      className={cn("block shrink-0 overflow-visible", className)}
      style={{ shapeRendering: "crispEdges", transform: mirrored ? "scaleX(-1)" : undefined }}
      {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}
    >
      {drawing.paths.map((path) => (path.layer === "body" ? <path key={path.key} d={path.d} fill={path.fill} /> : null))}
      <g transform={`translate(0 ${zzLift})`}>
        {drawing.paths.map((path) => (path.layer === "zz" ? <path key={path.key} d={path.d} fill={path.fill} /> : null))}
      </g>
      <g opacity={sparkle}>
        {drawing.paths.map((path) => (path.layer === "sparkle" ? <path key={path.key} d={path.d} fill={path.fill} /> : null))}
      </g>
    </svg>
  )
}

// Lucy, Ascrivia's cat (lib/lucy/sprite.ts).
export function Lucy({ pose = "sit", item, facing = "left", scale = 4, animate = true, label, className }: LucyProps) {
  const reducedMotion = usePrefersReducedMotion()
  const visible = usePageVisible()
  const moving = animate && !reducedMotion && visible
  const [blinking, setBlinking] = useState(false)
  const [frame, setFrame] = useState(0)

  const blinks = pose !== "sleep" && pose !== "happy"
  useEffect(() => {
    if (!moving || !blinks) return
    let wait: number | undefined
    let open: number | undefined
    const schedule = () => {
      wait = window.setTimeout(
        () => {
          setBlinking(true)
          open = window.setTimeout(() => {
            setBlinking(false)
            schedule()
          }, BLINK_MS)
        },
        2400 + Math.random() * 2800,
      )
    }
    schedule()
    return () => {
      window.clearTimeout(wait)
      window.clearTimeout(open)
      setBlinking(false)
    }
  }, [moving, blinks])

  const tickMs = pose === "walk" ? WALK_FRAME_MS : pose === "sleep" || pose === "happy" ? FRAME_MS : 0
  useEffect(() => {
    if (!moving || !tickMs) return
    const timer = window.setInterval(() => setFrame((current) => current + 1), tickMs)
    return () => window.clearInterval(timer)
  }, [moving, tickMs])

  const step = pose === "walk" && moving ? frame % WALK_FRAMES : 0
  const drawing = useMemo(() => drawLucy(pose, { item, blinking, frame: step }), [pose, item, blinking, step])

  return (
    <Sprite
      drawing={drawing}
      scale={scale}
      mirrored={pose === "walk" && facing === "right"}
      label={label}
      className={className}
      zzLift={moving && frame % 2 === 1 ? -1 : 0}
      sparkle={moving ? SPARKLE_STEPS[frame % SPARKLE_STEPS.length] : 1}
    />
  )
}

// Something Lucy brought, set down on the floor.
export function LucyItemSprite({ item, scale = 4, className }: { item: LucyItem; scale?: number; className?: string }) {
  return <Sprite drawing={drawLucyItem(item)} scale={scale} className={className} />
}
