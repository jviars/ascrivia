"use client"

import { useMediaUrl } from "@/hooks/use-media-url"
import { readableOn } from "@/lib/community/profile"
import { cn } from "@/lib/utils"

// A book cover: the writer's uploaded image (or a classic's, from imageUrl), or a typeset cover in
// their chosen color.
export function WorkCover({
  title,
  authorName,
  coverColor,
  coverMediaId,
  imageUrl,
  imageSrcSet,
  imageSizes,
  priority = false,
  className,
}: {
  title: string
  authorName: string
  coverColor: string
  coverMediaId: string | null
  // A picture that isn't in Ascrivia's media, with its sizes for srcset: a classic's cover (lib/classics).
  imageUrl?: string | null
  imageSrcSet?: string
  imageSizes?: string
  // The cover at the top of its own page, fetched straight away rather than when scrolled to.
  priority?: boolean
  className?: string
}) {
  const mediaUrl = useMediaUrl(coverMediaId)
  const url = imageUrl ?? mediaUrl
  const ink = readableOn(coverColor)
  return (
    <div
      className={cn(
        "relative aspect-[2/3] w-full overflow-hidden rounded-[2px_8px_8px_2px] shadow-[0_2px_0_rgb(60_40_20/0.06),0_20px_30px_-20px_rgb(40_25_10/0.6)]",
        className,
      )}
      style={{ backgroundColor: coverColor, color: ink, containerType: "inline-size" }}
      aria-hidden="true"
    >
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element -- the writer's own uploaded cover, or a classic's
        <img
          src={url}
          srcSet={imageSrcSet}
          sizes={imageSizes}
          alt=""
          loading={priority ? "eager" : "lazy"}
          fetchPriority={priority ? "high" : undefined}
          decoding="async"
          className="h-full w-full object-cover"
        />
      ) : (
        <div className="flex h-full flex-col justify-between py-[11%] pl-[13%] pr-[9%]">
          <p className="line-clamp-6 font-serif text-[clamp(0.9rem,12cqw,1.9rem)] font-medium leading-[1.05] [overflow-wrap:anywhere]">{title}</p>
          <p className="truncate font-serif text-[clamp(0.6rem,6.5cqw,0.85rem)] italic opacity-85">{authorName}</p>
        </div>
      )}
      <div className="pointer-events-none absolute inset-y-0 left-0 w-[5px] bg-black/20" />
    </div>
  )
}
