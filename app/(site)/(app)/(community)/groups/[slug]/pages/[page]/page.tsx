"use client"

import { use } from "react"
import { BackToCircle, CirclePageReader, PagesNav } from "@/components/community/group-pages"

export default function CirclePageView({ params }: { params: Promise<{ slug: string; page: string }> }) {
  const { page } = use(params)
  return (
    <div className="mx-auto grid max-w-[1040px] gap-6 lg:grid-cols-[minmax(0,1fr)_16rem]">
      <div className="min-w-0 space-y-5">
        <BackToCircle />
        <CirclePageReader key={page} slug={page} />
      </div>
      <aside>
        <PagesNav active={page} />
      </aside>
    </div>
  )
}
