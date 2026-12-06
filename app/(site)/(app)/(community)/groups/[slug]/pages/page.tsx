"use client"

import { Suspense } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { BookOpen } from "lucide-react"
import { EmptyNote, Panel } from "@/components/community/community-shell"
import { BackToCircle, PageEditor, PagesNav } from "@/components/community/group-pages"
import { useCircleName } from "@/hooks/use-circle"
import { useCloudQuery } from "@/hooks/use-cloud-query"
import { getCommunity } from "@/lib/cloud/client"
import { groupPageHref } from "@/lib/community/groups"

function Pages() {
  const router = useRouter()
  const params = useSearchParams()
  const circleName = useCircleName()
  const { data: pages, loading } = useCloudQuery(() => getCommunity().listGroupPages(), [], { collections: ["groupPages"] })
  const adding = params.get("new") === "1"
  if (!pages && !loading) return <EmptyNote title="The pages aren’t loading">Check your connection and reload.</EmptyNote>

  return (
    <div className="mx-auto grid max-w-[1040px] gap-6 lg:grid-cols-[minmax(0,1fr)_16rem]">
      <div className="min-w-0 space-y-5">
        <BackToCircle />
        {adding ? (
          <Panel>
            <h1 className="mb-4 font-serif text-2xl font-medium">A new page for {circleName}</h1>
            <PageEditor page={null} onDone={(next) => router.push(groupPageHref(next ?? undefined))} />
          </Panel>
        ) : pages && pages.pages.length > 0 ? (
          <Panel>
            <h1 className="mb-3 font-serif text-2xl font-medium">{circleName}’s pages</h1>
            <ul className="m-0 list-none divide-y divide-border/70 p-0">
              {pages.pages.map((page) => (
                <li key={page.slug}>
                  <Link href={groupPageHref(page.slug)} className="flex min-h-11 items-center justify-between gap-3 py-3 hover:underline">
                    <span className="font-medium">{page.title}</span>
                    <span className="text-xs text-muted-foreground">{new Date(page.updatedAt).toLocaleDateString()}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </Panel>
        ) : pages ? (
          <EmptyNote icon={<BookOpen className="h-6 w-6" />} title="No pages yet">
            <Link href={`${groupPageHref()}?new=1`} className="font-semibold underline-offset-2 hover:underline">
              Add the first one: a welcome, how you give each other notes, a list of resources.
            </Link>
          </EmptyNote>
        ) : null}
      </div>
      <aside className="hidden lg:block">
        <PagesNav active={null} />
      </aside>
    </div>
  )
}

export default function CirclePagesIndex() {
  return (
    <Suspense fallback={null}>
      <Pages />
    </Suspense>
  )
}
