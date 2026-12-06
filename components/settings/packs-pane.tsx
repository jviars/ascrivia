"use client"

import Link from "next/link"
import { ShieldCheck } from "lucide-react"
import { StationerIcon } from "@/components/app-spine"
import { PackSwatch } from "@/components/stationer/covers"
import { useApplyPack } from "@/components/stationer/use-items"
import { SettingsSection } from "@/components/settings/settings-primitives"
import { Button } from "@/components/ui/button"
import { STATIONER_PACKS, canUseAll, describeContents, type StationerPack } from "@/lib/appearance/stationer"

function PackRow({ pack }: { pack: StationerPack }) {
  const applyPack = useApplyPack()
  return (
    <div className="settings-row" data-pack-row={pack.id}>
      <div className="flex min-w-0 items-center gap-3">
        <PackSwatch pack={pack} />
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{pack.name}</p>
          <p className="mt-0.5 truncate text-xs text-muted-foreground">{describeContents(pack)}</p>
        </div>
      </div>
      <div className="flex items-center gap-1">
        {canUseAll(pack) ? (
          <Button type="button" size="sm" variant="outline" onClick={() => applyPack(pack)}>
            Use all
          </Button>
        ) : null}
        <Button type="button" size="sm" variant="ghost" asChild>
          <Link href={`/stationer/${pack.id}`}>Open</Link>
        </Button>
      </div>
    </div>
  )
}

export function PacksPane() {
  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center gap-4 rounded-2xl bg-spine px-4 py-3.5 text-spine-foreground">
        <StationerIcon className="h-7 w-7 shrink-0" />
        <div className="min-w-0 flex-[1_1_220px]">
          <p className="text-sm font-semibold">Every pack is in the Stationer</p>
          <p className="text-[13px] text-spine-muted">Themes, companions, typing sounds and profile looks, made by the Ascrivia studio.</p>
        </div>
        <Button type="button" size="sm" variant="secondary" asChild>
          <Link href="/stationer">Open the Stationer</Link>
        </Button>
      </div>

      <SettingsSection title="Packs" description="Use each piece on its own from Appearance, Atmosphere and Companion, and profile looks from Edit profile, or put a whole pack on at once.">
        {STATIONER_PACKS.map((pack) => (
          <PackRow key={pack.id} pack={pack} />
        ))}
      </SettingsSection>

      <p className="flex items-start gap-1.5 px-1 text-xs leading-relaxed text-muted-foreground">
        <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        Packs hold only colors, images, fonts and sounds. None can run code, read your writing or connect to the internet.
      </p>
    </div>
  )
}
