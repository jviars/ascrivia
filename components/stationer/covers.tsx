// Cover art for Stationer packs, drawn as flat SVG so it's crisp at any size and costs nothing to load.
// A pack without its own cover gets one from its palette.

import type { ReactNode } from "react"
import type { StationerPack } from "@/lib/appearance/stationer"
import { cn } from "@/lib/utils"

const Frame = ({ children, background }: { children: ReactNode; background: string }) => (
  <svg viewBox="0 0 300 176" width="100%" height="100%" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">
    <rect width="300" height="176" fill={background} />
    {children}
  </svg>
)

const Greenhouse = () => (
  <Frame background="#dfe6d6">
    <path d="M66 176V92a84 64 0 0 1 168 0v84" fill="#eef2e8" stroke="#4f6b45" strokeWidth="2" />
    <path d="M150 28v148M108 37v139M192 37v139M66 116h168M66 146h168" fill="none" stroke="#4f6b45" strokeWidth="1.4" opacity="0.5" />
    <path d="M150 152v-40" stroke="#4f7a3a" strokeWidth="3" />
    <path d="M150 128c-15-1-24-10-26-24 15 0 24 9 26 24z" fill="#6f9a52" />
    <path d="M150 116c13-1 22-10 24-24-15 0-23 9-24 24z" fill="#86ad66" />
    <path d="M132 150h36l-5 24h-26z" fill="#b5653a" />
  </Frame>
)

const NightTrain = () => (
  <Frame background="#1b1f33">
    <circle cx="248" cy="40" r="14" fill="#f2e3b3" />
    {[
      [30, 22, 1.4],
      [88, 44, 1.2],
      [140, 18, 1.5],
      [196, 58, 1.1],
      [60, 72, 1],
    ].map(([cx, cy, r]) => (
      <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r={r} fill="#e6ebf5" />
    ))}
    <path d="M0 120c40-22 80-10 120 4s90-14 180 0v56H0z" fill="#151827" />
    <rect x="18" y="108" width="264" height="38" rx="7" fill="#2a3150" />
    {[30, 56, 82, 108, 160, 186, 212, 238].map((x, index) => (
      <rect key={x} x={x} y="118" width="16" height="14" rx="2" fill={index === 2 || index === 5 ? "#3a4266" : "#f2c14e"} />
    ))}
    <rect x="146" y="114" width="4" height="32" fill="#1b1f33" />
    <rect y="150" width="300" height="3" fill="#3a4266" />
  </Frame>
)

// A black cat on a pumpkin under a fall sky, with leaves coming down.
const MapleHollow = () => (
  <Frame background="#ecd3ad">
    <rect width="300" height="176" fill="#f0c58c" opacity="0.45" />
    <circle cx="58" cy="44" r="20" fill="#f7e2b8" />
    <path d="M0 134c50-16 98-12 150-2s104 8 150-6v50H0z" fill="#c98a4b" opacity="0.55" />
    {[
      [118, 28, 18, "#c4401f"],
      [214, 22, -24, "#e8a93a"],
      [252, 70, 40, "#e07a2e"],
      [88, 96, -12, "#a8441c"],
      [168, 54, 70, "#d4602a"],
    ].map(([x, y, turn, fill]) => (
      <path
        key={`${x}-${y}`}
        transform={`translate(${x} ${y}) rotate(${turn})`}
        d="M0-9l2.5 4.5 4.5-2-1.5 5 4 1.5-4.5 2.5 1 3.5-4-1.5-2 4.5-2-4.5-4 1.5 1-3.5-4.5-2.5 4-1.5-1.5-5 4.5 2z"
        fill={String(fill)}
      />
    ))}
    <ellipse cx="196" cy="152" rx="34" ry="19" fill="#d9772b" />
    <path d="M178 136c-4 10-4 22 0 32M196 133v38M214 136c4 10 4 22 0 32" stroke="#a9521b" strokeWidth="3" fill="none" />
    <path d="M196 132c-14 0-20-12-18-26 1-9 6-15 6-15l-2-14 9 9c3-1 7-1 10 0l9-9-2 14s5 6 6 15c2 14-4 26-18 26z" fill="#1e1b25" />
    <path d="M211 128c14 2 22-6 20-20" stroke="#1e1b25" strokeWidth="5" strokeLinecap="round" fill="none" />
    <circle cx="190" cy="104" r="2.6" fill="#f2b53a" />
    <circle cx="203" cy="104" r="2.6" fill="#f2b53a" />
  </Frame>
)

const Hearth = () => (
  <Frame background="#efe4d2">
    <rect x="66" y="36" width="168" height="12" rx="2" fill="#9c4616" />
    <rect x="80" y="48" width="140" height="128" fill="#d9c3a5" />
    <path d="M102 176v-62a48 42 0 0 1 96 0v62z" fill="#2b1d14" />
    <path d="M150 170c-22 0-30-15-24-32 4 8 10 10 12 4-4-15 4-27 15-35-2 13 8 19 10 29 2-6 6-8 8-13 7 15 3 47-21 47z" fill="#e8893a" />
    <path d="M150 170c-11 0-15-8-11-17 2 4 6 4 6 0 0-8 4-13 8-17 0 9 6 13 6 21s-4 13-9 13z" fill="#f2c14e" />
    <rect x="120" y="166" width="60" height="7" rx="3.5" fill="#6b4226" />
  </Frame>
)

// Rain, snow and a summer night under one moon.
const WeatherNight = () => (
  <Frame background="#2a3440">
    <circle cx="246" cy="40" r="17" fill="#f2e3b3" />
    <circle cx="254" cy="34" r="15" fill="#2a3440" />
    <path
      d="M24 20l-6 18M56 50l-6 18M90 16l-6 18M30 84l-6 18M70 104l-6 18M104 64l-6 18M18 132l-6 18M84 140l-6 18"
      stroke="#8fa3b5"
      strokeWidth="2"
      strokeLinecap="round"
    />
    {[
      [136, 30, 2.6],
      [168, 56, 2],
      [150, 92, 3],
      [186, 110, 2.2],
      [132, 128, 2],
      [176, 20, 1.8],
    ].map(([cx, cy, r]) => (
      <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r={r} fill="#ffffff" />
    ))}
    {[
      [222, 118],
      [258, 96],
      [238, 142],
      [278, 132],
    ].map(([cx, cy]) => (
      <g key={`${cx}-${cy}`}>
        <circle cx={cx} cy={cy} r="7" fill="#e9e27a" opacity="0.22" />
        <circle cx={cx} cy={cy} r="2.4" fill="#e9e27a" />
      </g>
    ))}
    <rect y="156" width="300" height="20" fill="#222b35" />
  </Frame>
)

// Five sheets fanned out, one per house theme, Lamplight on top.
const HouseThemes = () => {
  const sheets = [
    { angle: -26, paper: "#f6f7f8", ink: "#020817", accent: "#0f172a" },
    { angle: -13, paper: "#121a30", ink: "#e6ebf5", accent: "#8fb3ff" },
    { angle: 26, paper: "#f9f5ee", ink: "#2e2620", accent: "#7c4a2d" },
    { angle: 13, paper: "#f5f9f5", ink: "#17251c", accent: "#2f6b47" },
  ]
  return (
    <Frame background="#e9e2d4">
      {sheets.map((sheet) => (
        <g key={sheet.angle} transform={`rotate(${sheet.angle} 150 176)`}>
          <rect x="120" y="44" width="60" height="86" rx="5" fill={sheet.paper} stroke="rgba(0,0,0,0.08)" />
          <rect x="128" y="56" width="34" height="4" rx="2" fill={sheet.ink} opacity="0.5" />
          <rect x="128" y="66" width="44" height="3" rx="1.5" fill={sheet.ink} opacity="0.25" />
          <rect x="128" y="73" width="40" height="3" rx="1.5" fill={sheet.ink} opacity="0.25" />
          <circle cx="168" cy="118" r="5" fill={sheet.accent} />
        </g>
      ))}
      <rect x="120" y="40" width="60" height="90" rx="5" fill="#fffcf6" stroke="rgba(0,0,0,0.1)" />
      <rect x="120" y="40" width="10" height="90" rx="5" fill="#1f3b35" />
      <rect x="136" y="54" width="30" height="4" rx="2" fill="#241f1a" opacity="0.55" />
      <rect x="136" y="64" width="36" height="3" rx="1.5" fill="#241f1a" opacity="0.25" />
      <rect x="136" y="71" width="32" height="3" rx="1.5" fill="#241f1a" opacity="0.25" />
      <circle cx="168" cy="118" r="5" fill="#b9482a" />
    </Frame>
  )
}

// A writer's desk on a quiet afternoon: keys, a pencil, and sun coming through the window.
const Study = () => (
  <Frame background="#f3ece0">
    <path d="M188 0h58l-96 176h-58z" fill="#f4d67f" opacity="0.4" />
    <path d="M262 0h20l-96 176h-20z" fill="#f4d67f" opacity="0.3" />
    {[
      [176, 40],
      [160, 78],
      [196, 66],
      [142, 120],
      [214, 30],
    ].map(([cx, cy]) => (
      <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r="1.6" fill="#fff8de" />
    ))}
    {[
      [96, "a"],
      [150, "s"],
      [204, "d"],
    ].map(([cx, letter]) => (
      <g key={letter}>
        <circle cx={cx} cy="62" r="20" fill="#fffcf6" stroke="#2b2926" strokeWidth="3" />
        <text x={cx} y="69" textAnchor="middle" fontFamily="'Courier Prime', 'Courier New', monospace" fontSize="20" fill="#2b2926">
          {letter}
        </text>
      </g>
    ))}
    <g transform="rotate(-12 150 132)">
      <rect x="70" y="124" width="12" height="16" rx="2" fill="#d98c8c" />
      <rect x="82" y="124" width="8" height="16" fill="#b7b0a3" />
      <rect x="90" y="124" width="122" height="16" fill="#e2b33c" />
      <path d="M212 124l24 8-24 8z" fill="#e8d3b0" />
      <path d="M229 129.7l7 2.3-7 2.3z" fill="#2b2926" />
    </g>
  </Frame>
)

const COVERS: Record<string, () => ReactNode> = {
  "maple-hollow": MapleHollow,
  greenhouse: Greenhouse,
  "night-train": NightTrain,
  hearth: Hearth,
  "weather-night": WeatherNight,
  "house-themes": HouseThemes,
  study: Study,
}

// The cover art on its own, without the box around it.
function PackCoverArt({ pack }: { pack: StationerPack }) {
  const Cover = COVERS[pack.id]
  return Cover ? (
    <Cover />
  ) : (
    <Frame background={pack.palette.ground}>
      <circle cx="150" cy="88" r="34" fill={pack.palette.accent} />
    </Frame>
  )
}

export function PackCover({ pack, className }: { pack: StationerPack; className?: string }) {
  return (
    <div className={cn("overflow-hidden", className)} style={{ background: pack.palette.ground }}>
      <PackCoverArt pack={pack} />
    </div>
  )
}

// A small square of the pack's colors, for lists.
export function PackSwatch({ pack, className }: { pack: StationerPack; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn("flex h-9 w-9 shrink-0 items-end justify-end rounded-lg p-1.5", className)}
      style={{ background: pack.palette.ground, boxShadow: `inset 0 0 0 1px ${pack.palette.ink}22` }}
    >
      <span className="h-2.5 w-2.5 rounded-full" style={{ background: pack.palette.accent }} />
    </span>
  )
}
